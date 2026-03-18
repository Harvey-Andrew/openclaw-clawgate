"use strict";

const http = require("node:http");
const { setTimeout: delay } = require("node:timers/promises");
const { ensureDeviceIdentity } = require("../attestation");
const {
  approveRegistrationRequest,
  loadPendingQueue,
  loadRegistry,
  persistPendingQueue,
  persistRegistry,
} = require("../registration-store");

const VERIFIER_BASE = process.env.OPENCLAW_VERIFIER_URL || "http://127.0.0.1:8787";
const CDP_PORT = Number(process.env.OPENCLAW_BROWSER_CDP_PORT || 18800);

function fetchJson(url, timeoutMs) {
  return new Promise((resolve, reject) => {
    const request = http.get(url, { timeout: timeoutMs }, (response) => {
      const chunks = [];
      response.on("data", (chunk) => chunks.push(chunk));
      response.on("end", () => {
        try {
          const body = Buffer.concat(chunks).toString("utf8");
          resolve({
            statusCode: response.statusCode || 0,
            json: JSON.parse(body || "{}"),
          });
        } catch (error) {
          reject(error);
        }
      });
    });

    request.on("timeout", () => request.destroy(new Error("Request timed out.")));
    request.on("error", reject);
  });
}

async function expectJson(url, options, failureDetail) {
  const response = await fetch(url, {
    ...options,
    headers: {
      "Content-Type": "application/json",
      ...(options?.headers || {}),
    },
  });
  const text = await response.text();

  let body;
  try {
    body = text ? JSON.parse(text) : {};
  } catch {
    throw new Error(`${failureDetail}: non-JSON response (${response.status})`);
  }

  if (!response.ok || body.ok === false) {
    const detail = body.detail || body.message || `${response.status} ${response.statusText}`;
    throw new Error(`${failureDetail}: ${detail}`);
  }

  return body;
}

function approvePendingDevice(deviceId) {
  const registry = loadRegistry();
  const pendingQueue = loadPendingQueue();
  const approved = approveRegistrationRequest(registry, pendingQueue, deviceId);

  if (!approved) {
    return false;
  }

  persistRegistry(registry);
  persistPendingQueue(pendingQueue);
  return true;
}

async function ensureDeviceRegistered(identity) {
  const registryStatus = await expectJson(
    `${VERIFIER_BASE}/api/claw/registry?deviceId=${encodeURIComponent(identity.deviceId)}`,
    { cache: "no-store" },
    "Failed to query verifier registry"
  );

  if (registryStatus.registered) {
    return;
  }

  const registration = await expectJson(
    `${VERIFIER_BASE}/api/claw/register`,
    {
      method: "POST",
      body: JSON.stringify({
        deviceId: identity.deviceId,
        publicKey: identity.publicKey,
        agentId: identity.agentId,
        label: identity.label,
      }),
    },
    "Failed to register local device"
  );

  if (registration.registered) {
    return;
  }

  if (!registration.pendingApproval) {
    throw new Error("Verifier neither registered nor queued the local device.");
  }

  if (!approvePendingDevice(identity.deviceId)) {
    throw new Error(`Local approval failed for pending device ${identity.deviceId}.`);
  }
}

class CdpSession {
  constructor(wsUrl) {
    this.wsUrl = wsUrl;
    this.socket = null;
    this.nextId = 1;
    this.pending = new Map();
  }

  async connect() {
    await new Promise((resolve, reject) => {
      const socket = new WebSocket(this.wsUrl);
      this.socket = socket;

      socket.addEventListener("open", resolve, { once: true });
      socket.addEventListener(
        "error",
        (event) => reject(event.error || new Error(`Unable to connect to ${this.wsUrl}`)),
        { once: true }
      );
      socket.addEventListener("message", (event) => this.onMessage(event));
      socket.addEventListener("close", () => {
        for (const pending of this.pending.values()) {
          pending.reject(new Error("CDP socket closed."));
        }
        this.pending.clear();
      });
    });

    await this.send("Runtime.enable");
    await this.send("Page.enable");
  }

  onMessage(event) {
    let message;
    try {
      message = JSON.parse(String(event.data || ""));
    } catch {
      return;
    }

    if (!message.id) {
      return;
    }

    const pending = this.pending.get(message.id);
    if (!pending) {
      return;
    }

    this.pending.delete(message.id);
    clearTimeout(pending.timerId);

    if (message.error) {
      pending.reject(new Error(message.error.message || `CDP command failed: ${pending.method}`));
      return;
    }

    pending.resolve(message.result || {});
  }

  send(method, params = {}) {
    if (!this.socket || this.socket.readyState !== WebSocket.OPEN) {
      return Promise.reject(new Error(`CDP socket is not open for ${method}.`));
    }

    const id = this.nextId++;
    return new Promise((resolve, reject) => {
      const timerId = setTimeout(() => {
        this.pending.delete(id);
        reject(new Error(`Timed out waiting for ${method}.`));
      }, 5000);

      this.pending.set(id, { resolve, reject, timerId, method });
      this.socket.send(JSON.stringify({ id, method, params }));
    });
  }

  async evaluate(expression) {
    const result = await this.send("Runtime.evaluate", {
      expression,
      awaitPromise: true,
      returnByValue: true,
    });
    return result.result?.value;
  }

  close() {
    this.socket?.close();
  }
}

async function openVerifierTab() {
  return new Promise((resolve, reject) => {
    const request = http.request(
      `http://127.0.0.1:${CDP_PORT}/json/new?${encodeURIComponent(`${VERIFIER_BASE}/`)}`,
      {
        method: "PUT",
        timeout: 3000,
      },
      (response) => {
        const chunks = [];
        response.on("data", (chunk) => chunks.push(chunk));
        response.on("end", () => {
          try {
            const body = Buffer.concat(chunks).toString("utf8");
            resolve(JSON.parse(body || "{}"));
          } catch (error) {
            reject(error);
          }
        });
      }
    );

    request.on("timeout", () => request.destroy(new Error("Request timed out.")));
    request.on("error", reject);
    request.end();
  });
}

async function waitForCondition(session, expression, timeoutMs, failureMessage) {
  const deadline = Date.now() + timeoutMs;

  while (Date.now() < deadline) {
    if (await session.evaluate(expression)) {
      return;
    }
    await delay(300);
  }

  throw new Error(failureMessage);
}

async function main() {
  const identity = ensureDeviceIdentity();
  console.log(`Verifier: ${VERIFIER_BASE}`);
  console.log(`Device:   ${identity.deviceId}`);

  await ensureDeviceRegistered(identity);

  try {
    await fetchJson(`http://127.0.0.1:${CDP_PORT}/json/version`, 1000);
  } catch {
    throw new Error("OpenClaw browser is not running. Start it with `openclaw browser start`.");
  }

  const target = await openVerifierTab();
  if (!target?.webSocketDebuggerUrl) {
    throw new Error("Failed to open a verifier tab in the OpenClaw browser.");
  }

  const session = new CdpSession(target.webSocketDebuggerUrl);
  await session.connect();

  try {
    await waitForCondition(
      session,
      "document.readyState === 'complete'",
      5000,
      "Verifier page did not finish loading."
    );

    await waitForCondition(
      session,
      "Boolean(window.openClawBridge && typeof window.openClawBridge.solve === 'function')",
      10000,
      "OpenClaw signer was not injected. Make sure `npm run bridge` is running."
    );

    await session.evaluate("document.getElementById('initButton')?.click(); true;");

    await waitForCondition(
      session,
      "document.body.innerText.includes('[ ACCESS GRANTED ]')",
      10000,
      "Verification did not reach the success state."
    );

    const headline = await session.evaluate("document.getElementById('resultHeadline')?.textContent || ''");
    console.log("[ ACCESS GRANTED ]");
    if (headline) {
      console.log(headline);
    }
  } finally {
    session.close();
  }
}

main().catch((error) => {
  console.error(error.message || String(error));
  process.exit(1);
});
