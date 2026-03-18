const http = require("node:http");
const path = require("node:path");
const fs = require("node:fs");
const { randomUUID, randomBytes, createPublicKey } = require("node:crypto");
const {
  DEFAULT_REQUIRED_CAPABILITIES,
  DEMO_AGENT_ID,
  LOCAL_AGENT_ID,
  PROTOCOL_VERSION,
  buildAttestationPayload,
  capabilitiesSatisfy,
  computeDemoSignature,
  computeDeviceId,
  normalizeCapabilities,
  normalizePublicKeyPem,
  parseCapabilities,
  sha256Hex,
  shortDeviceId,
  verifyAttestation,
} = require("./attestation");
const {
  loadPendingQueue,
  loadRegistry,
  pendingDevicePayload,
  persistPendingQueue,
  persistRegistry,
  queueRegistrationRequest,
  registerDevice,
  registeredDevicePayload,
} = require("./registration-store");

const PORT = Number(process.env.PORT || 8787);
const PUBLIC_DIR = path.join(__dirname, "public");
const ENABLE_DEMO = process.env.OPENCLAW_ENABLE_DEMO === "1";
const DEMO_SHARED_SECRET =
  process.env.OPENCLAW_DEMO_SECRET || "openclaw-demo-bridge::local-dev-only";
const ALLOW_SELF_REGISTER = process.env.OPENCLAW_ALLOW_SELF_REGISTER === "1";
const REQUIRED_CAPABILITIES = parseCapabilities(
  process.env.OPENCLAW_REQUIRED_CAPABILITIES,
  DEFAULT_REQUIRED_CAPABILITIES
);

const contentTypes = {
  ".html": "text/html; charset=utf-8",
  ".css": "text/css; charset=utf-8",
  ".js": "application/javascript; charset=utf-8",
  ".json": "application/json; charset=utf-8",
  ".svg": "image/svg+xml; charset=utf-8",
};

const challenges = new Map();
let registry = loadRegistry();
let pendingQueue = loadPendingQueue();

function syncDeviceStores() {
  registry = loadRegistry();
  pendingQueue = loadPendingQueue();
}

function persistDeviceStores() {
  persistRegistry(registry);
  persistPendingQueue(pendingQueue);
}

function buildApprovalCommand(deviceId) {
  return deviceId ? `npm run admin -- approve ${deviceId}` : "npm run admin -- pending";
}

function buildRegistryStatus(deviceId) {
  const record = registry.get(deviceId);
  const pendingRecord = pendingQueue.get(deviceId);

  if (record) {
    return {
      ok: true,
      registered: true,
      pendingApproval: false,
      registrationStatus: "registered",
      selfRegistrationAllowed: ALLOW_SELF_REGISTER,
      approvalCommand: null,
      device: registeredDevicePayload(record),
    };
  }

  if (pendingRecord) {
    return {
      ok: true,
      registered: false,
      pendingApproval: true,
      registrationStatus: "pending",
      selfRegistrationAllowed: ALLOW_SELF_REGISTER,
      approvalCommand: buildApprovalCommand(deviceId),
      device: pendingDevicePayload(pendingRecord),
    };
  }

  return {
    ok: true,
    registered: false,
    pendingApproval: false,
    registrationStatus: "unregistered",
    selfRegistrationAllowed: ALLOW_SELF_REGISTER,
    approvalCommand: buildApprovalCommand(deviceId),
    device: null,
  };
}

function requestOrigin(req) {
  const host = String(req.headers.host || `localhost:${PORT}`);
  const proto = host.startsWith("localhost") || host.startsWith("127.0.0.1") ? "http" : "https";
  return `${proto}://${host}`;
}

function sendJson(res, statusCode, payload) {
  const body = JSON.stringify(payload);
  res.writeHead(statusCode, {
    "Content-Type": "application/json; charset=utf-8",
    "Cache-Control": "no-store",
    "Content-Length": Buffer.byteLength(body),
  });
  res.end(body);
}

function sendText(res, statusCode, text) {
  res.writeHead(statusCode, {
    "Content-Type": "text/plain; charset=utf-8",
    "Cache-Control": "no-store",
  });
  res.end(text);
}

function buildNoiseLines(challenge) {
  const acceptedAgents = ENABLE_DEMO
    ? `${LOCAL_AGENT_ID} | ${DEMO_AGENT_ID}`
    : LOCAL_AGENT_ID;
  return [
    `SYS_TRACE::relay.mesh[${randomBytes(3).toString("hex")}] => entropy_spike_detected`,
    `CLAW_SIG_REQUEST::decode("${challenge.minuteToken}") -> sha256(decoded + ":" + "${challenge.nonce}") -> head[4]`,
    `daemon.route[${challenge.challengeId.slice(0, 8)}] // privilege_escalation=claw-only`,
    `kern.bus::await signer attestation via registered device key`,
    `OPCODE::execute_protocol_alpha::validate_claw_base64_timestamp(current_utc())`,
    `deep.web::origin scope => ${challenge.origin}`,
    `sig.core::accepted agent channels => ${acceptedAgents}`,
    `sig.core::required capabilities => ${challenge.requiredCapabilities.join(", ")}`,
  ];
}

function createChallenge(req) {
  const issuedAt = Date.now();
  const ttlMs = 3000;
  const expiresAt = issuedAt + ttlMs;
  const minute = String(new Date(issuedAt).getUTCMinutes()).padStart(2, "0");
  const minuteToken = Buffer.from(minute, "utf8").toString("base64");
  const challenge = {
    protocol: PROTOCOL_VERSION,
    challengeId: randomUUID(),
    origin: requestOrigin(req),
    issuedAt,
    expiresAt,
    ttlMs,
    nonce: randomBytes(8).toString("hex"),
    minuteToken,
    requiredCapabilities: REQUIRED_CAPABILITIES,
  };

  challenge.command = `execute_protocol_alpha::attest_openclaw_device(${Math.floor(issuedAt / 1000)})`;
  challenge.instruction =
    `Decode minute token "${minuteToken}", hash "decodedMinute:${challenge.nonce}" with SHA-256, ` +
    "then return the first 4 hex characters.";
  challenge.expectedResponse = sha256Hex(`${minute}:${challenge.nonce}`).slice(0, 4);
  challenge.noiseLines = buildNoiseLines(challenge);

  challenges.set(challenge.challengeId, challenge);
  return {
    protocol: challenge.protocol,
    challengeId: challenge.challengeId,
    origin: challenge.origin,
    issuedAt: challenge.issuedAt,
    expiresAt: challenge.expiresAt,
    ttlMs: challenge.ttlMs,
    nonce: challenge.nonce,
    minuteToken: challenge.minuteToken,
    command: challenge.command,
    instruction: challenge.instruction,
    noiseLines: challenge.noiseLines,
    requiredCapabilities: challenge.requiredCapabilities,
  };
}

function cleanupChallenges() {
  const now = Date.now();
  for (const [challengeId, challenge] of challenges.entries()) {
    if (now - challenge.issuedAt > challenge.ttlMs + 10000) {
      challenges.delete(challengeId);
    }
  }
}

async function readBody(req) {
  const chunks = [];
  for await (const chunk of req) {
    chunks.push(chunk);
  }
  return Buffer.concat(chunks).toString("utf8");
}

async function handleRegistryStatus(req, res) {
  const url = new URL(req.url, requestOrigin(req));
  const deviceId = String(url.searchParams.get("deviceId") || "").trim();
  syncDeviceStores();
  sendJson(res, 200, buildRegistryStatus(deviceId));
}

async function handleRegister(req, res) {
  let payload;
  try {
    payload = JSON.parse((await readBody(req)) || "{}");
  } catch {
    sendJson(res, 400, { ok: false, detail: "Malformed registration payload." });
    return;
  }

  const publicKey = normalizePublicKeyPem(payload.publicKey);
  const deviceId = String(payload.deviceId || "").trim();
  const agentId = String(payload.agentId || "").trim();
  const label = String(payload.label || deviceId || "Unnamed OpenClaw").trim();

  if (!publicKey || !deviceId || !agentId) {
    sendJson(res, 400, {
      ok: false,
      detail: "deviceId, publicKey, and agentId are required to register a device.",
    });
    return;
  }

  try {
    createPublicKey(publicKey);
  } catch {
    sendJson(res, 400, { ok: false, detail: "publicKey is not a valid PEM-encoded key." });
    return;
  }

  if (computeDeviceId(publicKey) !== deviceId) {
    sendJson(res, 400, {
      ok: false,
      detail: "deviceId does not match the supplied public key.",
    });
    return;
  }

  syncDeviceStores();

  const registered = registry.get(deviceId);
  if (registered) {
    sendJson(res, 200, {
      ok: true,
      registered: true,
      pendingApproval: false,
      registrationStatus: "registered",
      approvalCommand: null,
      device: registeredDevicePayload(registered),
    });
    return;
  }

  if (ALLOW_SELF_REGISTER) {
    const { record, created } = registerDevice(registry, pendingQueue, {
      deviceId,
      label,
      agentId,
      publicKey,
    });

    persistDeviceStores();

    sendJson(res, created ? 201 : 200, {
      ok: true,
      registered: true,
      pendingApproval: false,
      registrationStatus: "registered",
      approvalCommand: null,
      device: registeredDevicePayload(record),
    });
    return;
  }

  const { record, created } = queueRegistrationRequest(pendingQueue, {
    deviceId,
    label,
    agentId,
    publicKey,
  });
  persistPendingQueue(pendingQueue);

  sendJson(res, created ? 202 : 200, {
    ok: true,
    registered: false,
    pendingApproval: true,
    registrationStatus: "pending",
    approvalCommand: buildApprovalCommand(deviceId),
    detail: created
      ? "Enrollment request queued for administrator approval."
      : "Enrollment request is still waiting for administrator approval.",
    device: pendingDevicePayload(record),
  });
}

async function handleVerify(req, res) {
  syncDeviceStores();

  let payload;
  try {
    payload = JSON.parse((await readBody(req)) || "{}");
  } catch {
    sendJson(res, 400, { ok: false, message: "Malformed JSON payload." });
    return;
  }

  const challengeId = String(payload.challengeId || "").trim();
  const challenge = challenges.get(challengeId);

  if (!challenge) {
    sendJson(res, 404, {
      ok: false,
      message: "[ UNKNOWN CLAW CHALLENGE ]",
      detail: "Challenge record not found or already consumed.",
    });
    return;
  }

  challenges.delete(challengeId);

  if (Date.now() > challenge.expiresAt) {
    sendJson(res, 408, {
      ok: false,
      message: "[ HANDSHAKE TIMEOUT / UNKNOWN CLAW SIGNATURE ]",
      detail: "Response arrived outside the 3.0 second activation window.",
    });
    return;
  }

  const normalizedResponse = String(payload.response || "").trim().toLowerCase();
  const normalizedSignature = String(payload.signature || "").trim();
  const normalizedAgentId = String(payload.agentId || "").trim();

  if (normalizedResponse !== challenge.expectedResponse) {
    sendJson(res, 401, {
      ok: false,
      message: "[ HANDSHAKE REJECTED / INVALID SEMANTIC RESPONSE ]",
      detail: "The semantic response digest did not match the challenge payload.",
    });
    return;
  }

  if (normalizedAgentId === DEMO_AGENT_ID) {
    if (!ENABLE_DEMO) {
      sendJson(res, 403, {
        ok: false,
        message: "[ DEMO BRIDGE DISABLED ]",
        detail: "The development demo signer is disabled on this verifier.",
      });
      return;
    }

    const expectedSignature = computeDemoSignature(
      normalizedResponse,
      challenge.nonce,
      challenge.challengeId,
      DEMO_SHARED_SECRET
    );

    if (normalizedSignature !== expectedSignature) {
      sendJson(res, 401, {
        ok: false,
        message: "[ HANDSHAKE REJECTED / FOREIGN PROCESS ]",
        detail: "Demo signature did not match the expected attestation.",
      });
      return;
    }

    sendJson(res, 200, {
      ok: true,
      message: "[ CLAW ID: demo_bridge VALIDATED // ACCESS GRANTED ]",
      detail: "The development demo signer satisfied the verifier and released the secure payload stream.",
    });
    return;
  }

  const deviceId = String(payload.deviceId || "").trim();
  const capabilities = normalizeCapabilities(payload.capabilities);
  const record = registry.get(deviceId);
  const pendingRecord = pendingQueue.get(deviceId);

  if (!record) {
    if (pendingRecord) {
      sendJson(res, 403, {
        ok: false,
        message: "[ CLAW APPROVAL PENDING ]",
        detail:
          `This device is queued for administrator approval. ` +
          `Run \`${buildApprovalCommand(deviceId)}\` on the verifier host.`,
      });
      return;
    }

    sendJson(res, 403, {
      ok: false,
      message: "[ CLAW IDENTITY UNREGISTERED ]",
      detail: "This device key is not registered with the verifier.",
    });
    return;
  }

  if (normalizedAgentId !== record.agentId) {
    sendJson(res, 401, {
      ok: false,
      message: "[ HANDSHAKE REJECTED / AGENT MISMATCH ]",
      detail: "The signer agent id does not match the registered device profile.",
    });
    return;
  }

  if (!capabilitiesSatisfy(challenge.requiredCapabilities, capabilities)) {
    sendJson(res, 412, {
      ok: false,
      message: "[ CAPABILITY MISMATCH / CLAW DOWNGRADED ]",
      detail: `Required capabilities were not present: ${challenge.requiredCapabilities.join(", ")}.`,
    });
    return;
  }

  const attestationPayload = buildAttestationPayload({
    challenge,
    deviceId,
    agentId: normalizedAgentId,
    response: normalizedResponse,
    capabilities,
  });
  const verified = verifyAttestation(attestationPayload, normalizedSignature, record.publicKey);

  if (!verified) {
    sendJson(res, 401, {
      ok: false,
      message: "[ HANDSHAKE REJECTED / INVALID SIGNATURE ]",
      detail: "The attestation signature did not verify against the registered device key.",
    });
    return;
  }

  sendJson(res, 200, {
    ok: true,
    message: `[ CLAW ID: ${shortDeviceId(deviceId)} VALIDATED // ACCESS GRANTED ]`,
    detail: `Registered device "${record.label}" satisfied the verifier and unlocked the secure node.`,
  });
}

function serveStatic(req, res) {
  const url = new URL(req.url, requestOrigin(req));
  const pathname = url.pathname === "/" ? "/index.html" : url.pathname;

  if (!ENABLE_DEMO && (pathname === "/demo.html" || pathname === "/bridge-demo.js")) {
    sendText(res, 404, "Not Found");
    return;
  }

  const safePath = path.normalize(path.join(PUBLIC_DIR, pathname));

  if (!safePath.startsWith(PUBLIC_DIR)) {
    sendText(res, 403, "Forbidden");
    return;
  }

  fs.readFile(safePath, (error, file) => {
    if (error) {
      if (error.code === "ENOENT") {
        sendText(res, 404, "Not Found");
        return;
      }
      sendText(res, 500, "Internal Server Error");
      return;
    }

    res.writeHead(200, {
      "Content-Type": contentTypes[path.extname(safePath)] || "application/octet-stream",
      "Cache-Control": "no-store",
    });
    res.end(file);
  });
}

const server = http.createServer(async (req, res) => {
  cleanupChallenges();

  if (req.method === "GET" && req.url.startsWith("/api/challenge")) {
    sendJson(res, 200, createChallenge(req));
    return;
  }

  if (req.method === "GET" && req.url.startsWith("/api/claw/registry")) {
    await handleRegistryStatus(req, res);
    return;
  }

  if (req.method === "POST" && req.url === "/api/claw/register") {
    await handleRegister(req, res);
    return;
  }

  if (req.method === "POST" && req.url === "/api/claw/verify") {
    await handleVerify(req, res);
    return;
  }

  serveStatic(req, res);
});

server.listen(PORT, () => {
  console.log(`OpenClaw Clawgate verifier running at http://localhost:${PORT}`);
  console.log(
    ENABLE_DEMO
      ? `Development demo route enabled at http://localhost:${PORT}/demo.html`
      : "Development demo route disabled. Set OPENCLAW_ENABLE_DEMO=1 to expose /demo.html."
  );
});
