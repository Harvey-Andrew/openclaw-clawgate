const http = require("node:http");
const {
  LOCAL_AGENT_ID,
  PROTOCOL_VERSION,
  buildAttestationPayload,
  buildCapabilities,
  ensureDeviceIdentity,
  normalizeCapabilities,
  parseCapabilities,
  sha256Hex,
  signAttestation,
} = require("./attestation");

const APP_PORT = Number(process.env.PORT || 8787);
const CDP_PORT = Number(process.env.OPENCLAW_BROWSER_CDP_PORT || 18800);
const REQUIRE_BROWSER = process.env.OPENCLAW_REQUIRE_BROWSER !== "0";
const TARGET_POLL_MS = Number(process.env.OPENCLAW_BRIDGE_POLL_MS || 1000);
const ALLOWED_ORIGINS = new Set(
  parseCapabilities(process.env.OPENCLAW_ALLOWED_ORIGINS, [
    `http://localhost:${APP_PORT}`,
    `http://127.0.0.1:${APP_PORT}`,
  ])
);

const BINDING_NAME = "__openClawNativeBridge";
const DELIVER_NAME = "__deliverOpenClawBridgeResult";
const identity = ensureDeviceIdentity();
const targets = new Map();

let browserStatusCache = {
  expiresAt: 0,
  value: {
    available: false,
    browserReady: false,
    detail: "Browser control stack idle.",
  },
};
let browserRefreshPromise = null;

function log(message) {
  console.log(`[bridge] ${message}`);
}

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

async function refreshBrowserStatus() {
  if (browserRefreshPromise) {
    return browserRefreshPromise;
  }

  browserRefreshPromise = (async () => {
    try {
      const { statusCode, json } = await fetchJson(`http://127.0.0.1:${CDP_PORT}/json/version`, 700);
      const browserReady = statusCode === 200 && Boolean(json?.Browser || json?.webSocketDebuggerUrl);
      browserStatusCache = {
        expiresAt: Date.now() + 4000,
        value: {
          available: true,
          browserReady,
          detail: browserReady
            ? "Browser control stack online."
            : `CDP probe reached port ${CDP_PORT}, but no debugger endpoint was exposed.`,
        },
      };
    } catch {
      browserStatusCache = {
        expiresAt: Date.now() + 4000,
        value: {
          available: false,
          browserReady: false,
          detail: `Unable to reach the OpenClaw browser CDP endpoint on port ${CDP_PORT}.`,
        },
      };
    } finally {
      browserRefreshPromise = null;
    }
  })();

  return browserRefreshPromise;
}

function getBrowserStatusSnapshot() {
  if (Date.now() >= browserStatusCache.expiresAt && !browserRefreshPromise) {
    void refreshBrowserStatus();
  }
  return browserStatusCache.value;
}

async function currentBridgeSnapshot(forceRefresh = false) {
  let browser = getBrowserStatusSnapshot();
  if (forceRefresh || (REQUIRE_BROWSER && !browser.browserReady)) {
    await refreshBrowserStatus();
    browser = getBrowserStatusSnapshot();
  }

  const capabilities = buildCapabilities({ browserReady: browser.browserReady });
  return {
    ok: true,
    ready: !REQUIRE_BROWSER || browser.browserReady,
    configured: true,
    strictBrowser: REQUIRE_BROWSER,
    bridgeMode: "openclaw-cdp",
    protocol: PROTOCOL_VERSION,
    agentId: LOCAL_AGENT_ID,
    deviceId: identity.deviceId,
    label: identity.label,
    publicKey: identity.publicKey,
    capabilities,
    browserReady: browser.browserReady,
    browserDetail: browser.detail,
    acceptedOrigins: [...ALLOWED_ORIGINS],
  };
}

async function buildSolveResult(rawChallenge) {
  const challenge = rawChallenge && typeof rawChallenge === "object" ? rawChallenge : {};
  const challengeId = String(challenge.challengeId || "").trim();
  const minuteToken = String(challenge.minuteToken || "").trim();
  const nonce = String(challenge.nonce || "").trim();
  const origin = String(challenge.origin || "").trim();
  const issuedAt = Number(challenge.issuedAt || 0);
  const expiresAt = Number(challenge.expiresAt || 0);
  const requiredCapabilities = normalizeCapabilities(challenge.requiredCapabilities);

  if (!challengeId || !minuteToken || !nonce || !origin || !issuedAt || !expiresAt) {
    throw new Error("challengeId, minuteToken, nonce, origin, issuedAt, and expiresAt are required.");
  }

  if (!ALLOWED_ORIGINS.has(origin)) {
    throw new Error("Origin is not allowed to use the OpenClaw local signer.");
  }

  const snapshot = await currentBridgeSnapshot(true);
  const browserRequired = REQUIRE_BROWSER && requiredCapabilities.includes("browser-control");

  if (browserRequired && !snapshot.browserReady) {
    throw new Error("OpenClaw browser control stack is not active.");
  }

  let decodedMinute;
  try {
    decodedMinute = Buffer.from(minuteToken, "base64").toString("utf8");
  } catch {
    throw new Error("minuteToken was not valid base64.");
  }

  const response = sha256Hex(`${decodedMinute}:${nonce}`).slice(0, 4);
  const attestationPayload = buildAttestationPayload({
    challenge: {
      challengeId,
      origin,
      nonce,
      issuedAt,
      expiresAt,
    },
    deviceId: identity.deviceId,
    agentId: LOCAL_AGENT_ID,
    response,
    capabilities: snapshot.capabilities,
  });
  const signature = signAttestation(attestationPayload, identity.privateKey);

  return {
    ok: true,
    protocol: PROTOCOL_VERSION,
    agentId: LOCAL_AGENT_ID,
    deviceId: identity.deviceId,
    label: identity.label,
    capabilities: snapshot.capabilities,
    response,
    signature,
  };
}

function injectionSource(snapshot) {
  const serializedSnapshot = JSON.stringify(snapshot);
  return `
(() => {
  const SNAPSHOT = ${serializedSnapshot};
  const PROVIDER = "openclaw-cdp";
  const pending = window.__openClawBridgePending || new Map();
  window.__openClawBridgePending = pending;

  function cloneSnapshot() {
    return JSON.parse(JSON.stringify(SNAPSHOT));
  }

  window.${DELIVER_NAME} = function deliverOpenClawBridgeResult(message) {
    let payload;
    try {
      payload = typeof message === "string" ? JSON.parse(message) : message;
    } catch {
      return;
    }

    const entry = pending.get(payload.callId);
    if (!entry) {
      return;
    }

    pending.delete(payload.callId);
    window.clearTimeout(entry.timerId);

    if (payload.ok) {
      entry.resolve(payload.result);
      return;
    }

    entry.reject(new Error(payload.detail || "OpenClaw local signer rejected the challenge."));
  };

  if (window.openClawBridge && window.openClawBridge.__provider === PROVIDER) {
    window.openClawBridge.prettyName = "OPENCLAW LOCAL SIGNER";
    window.openClawBridge.status = async () => cloneSnapshot();
    return;
  }

  let sequence = 0;
  window.openClawBridge = {
    __provider: PROVIDER,
    prettyName: "OPENCLAW LOCAL SIGNER",
    async status() {
      return cloneSnapshot();
    },
    async solve(challenge) {
      const ttlMs = Math.max(Number(challenge?.ttlMs || 0), 3000);
      const callId = \`\${Date.now()}:\${++sequence}\`;
      return new Promise((resolve, reject) => {
        const timerId = window.setTimeout(() => {
          pending.delete(callId);
          reject(new Error("OpenClaw local signer timed out."));
        }, ttlMs + 1200);

        pending.set(callId, { resolve, reject, timerId });

        try {
          window.${BINDING_NAME}(JSON.stringify({
            type: "solve",
            callId,
            challenge,
          }));
        } catch (error) {
          pending.delete(callId);
          window.clearTimeout(timerId);
          reject(error);
        }
      });
    },
  };
})();
`;
}

class CdpTarget {
  constructor(target) {
    this.targetId = target.id;
    this.url = target.url;
    this.wsUrl = target.webSocketDebuggerUrl;
    this.socket = null;
    this.nextId = 1;
    this.pending = new Map();
    this.closed = false;
  }

  async connect(snapshot) {
    await new Promise((resolve, reject) => {
      let settled = false;
      const socket = new WebSocket(this.wsUrl);
      this.socket = socket;

      socket.addEventListener("open", () => {
        settled = true;
        resolve();
      });

      socket.addEventListener("message", (event) => {
        this.onMessage(event);
      });

      socket.addEventListener("error", (event) => {
        if (!settled) {
          reject(event.error || new Error(`Unable to connect to target ${this.targetId}.`));
        }
      });

      socket.addEventListener("close", () => {
        this.onClose();
      });
    });

    await this.send("Runtime.enable");
    await this.send("Page.enable");
    await this.send("Runtime.addBinding", { name: BINDING_NAME });
    await this.send("Page.addScriptToEvaluateOnNewDocument", { source: injectionSource(snapshot) });
    await this.inject(snapshot);
  }

  onMessage(event) {
    let message;
    try {
      message = JSON.parse(String(event.data || ""));
    } catch {
      return;
    }

    if (message.id) {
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
      return;
    }

    if (message.method === "Runtime.bindingCalled") {
      void this.handleBindingCall(message.params);
    }

    if (message.method === "Page.frameNavigated") {
      const nextUrl = String(message.params?.frame?.url || "");
      if (nextUrl) {
        this.url = nextUrl;
      }
    }
  }

  onClose() {
    this.closed = true;
    for (const pending of this.pending.values()) {
      pending.reject(new Error(`Target ${this.targetId} closed.`));
    }
    this.pending.clear();
    targets.delete(this.targetId);
  }

  async handleBindingCall(params) {
    if (params?.name !== BINDING_NAME) {
      return;
    }

    let payload;
    try {
      payload = JSON.parse(String(params.payload || ""));
    } catch {
      return;
    }

    if (payload?.type !== "solve" || !payload.callId) {
      return;
    }

    try {
      const result = await buildSolveResult(payload.challenge);
      await this.deliver({
        callId: payload.callId,
        ok: true,
        result,
      });
    } catch (error) {
      await this.deliver({
        callId: payload.callId,
        ok: false,
        detail: error.message || String(error),
      });
    }
  }

  send(method, params = {}) {
    if (!this.socket || this.closed || this.socket.readyState !== WebSocket.OPEN) {
      return Promise.reject(new Error(`Target ${this.targetId} is not open for ${method}.`));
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

  async inject(snapshot) {
    await this.send("Runtime.evaluate", {
      expression: injectionSource(snapshot),
      includeCommandLineAPI: false,
      awaitPromise: false,
    });
  }

  async deliver(message) {
    await this.send("Runtime.evaluate", {
      expression: `window.${DELIVER_NAME}(${JSON.stringify(JSON.stringify(message))});`,
      includeCommandLineAPI: false,
      awaitPromise: false,
    });
  }

  async refresh(snapshot, target) {
    this.url = target.url;
    await this.inject(snapshot);
  }

  close() {
    if (this.socket && this.socket.readyState <= WebSocket.OPEN) {
      this.socket.close();
    }
  }
}

function targetOrigin(target) {
  try {
    return new URL(target.url).origin;
  } catch {
    return "";
  }
}

async function syncTargets() {
  const snapshot = await currentBridgeSnapshot(true);
  if (REQUIRE_BROWSER && !snapshot.browserReady) {
    for (const target of targets.values()) {
      target.close();
    }
    return;
  }

  let listing;
  try {
    const { statusCode, json } = await fetchJson(`http://127.0.0.1:${CDP_PORT}/json/list`, 700);
    if (statusCode !== 200 || !Array.isArray(json)) {
      return;
    }
    listing = json;
  } catch {
    return;
  }

  const allowedTargets = new Map();
  for (const target of listing) {
    if (target.type !== "page" || !target.webSocketDebuggerUrl) {
      continue;
    }

    if (!ALLOWED_ORIGINS.has(targetOrigin(target))) {
      continue;
    }

    allowedTargets.set(target.id, target);
  }

  for (const [targetId, client] of targets.entries()) {
    if (!allowedTargets.has(targetId)) {
      client.close();
    }
  }

  for (const target of allowedTargets.values()) {
    const existing = targets.get(target.id);
    if (existing) {
      await existing.refresh(snapshot, target);
      continue;
    }

    const client = new CdpTarget(target);
    targets.set(target.id, client);

    try {
      await client.connect(snapshot);
      log(`Injected OpenClaw signer into ${target.url}`);
    } catch (error) {
      targets.delete(target.id);
      log(`Failed to attach to ${target.url}: ${error.message || String(error)}`);
    }
  }
}

async function main() {
  const snapshot = await currentBridgeSnapshot(true);
  log(
    `OpenClaw-only bridge active for ${[...ALLOWED_ORIGINS].join(", ")} (${snapshot.browserReady ? "browser online" : "browser offline"})`
  );
  log("No localhost /solve endpoint is exposed. Verification only works inside the OpenClaw browser.");

  await syncTargets();
  setInterval(() => {
    void syncTargets();
  }, TARGET_POLL_MS);
}

main().catch((error) => {
  console.error(error.message || String(error));
  process.exit(1);
});
