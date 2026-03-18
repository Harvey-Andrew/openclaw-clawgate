const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");
const {
  createHash,
  createHmac,
  createPrivateKey,
  createPublicKey,
  generateKeyPairSync,
  sign: cryptoSign,
  verify: cryptoVerify,
} = require("node:crypto");

const PROTOCOL_VERSION = "openclaw-verify/v1";
const DEMO_AGENT_ID = "OPENCLAW-DEMO";
const LOCAL_AGENT_ID = "OPENCLAW-VERIFY";
const DEFAULT_BRIDGE_STATE_DIR = path.join(os.homedir(), ".openclaw", "verify-bridge");
const DEFAULT_IDENTITY_PATH = path.join(DEFAULT_BRIDGE_STATE_DIR, "device-ed25519.json");
const DEFAULT_REQUIRED_CAPABILITIES = ["local-signing", "semantic-challenge", "browser-control"];

function sha256Hex(value) {
  return createHash("sha256").update(value).digest("hex");
}

function normalizePublicKeyPem(publicKeyPem) {
  const text = String(publicKeyPem || "").replace(/\r\n/g, "\n").trim();
  return text ? `${text}\n` : "";
}

function normalizeCapabilities(capabilities) {
  const values = Array.isArray(capabilities) ? capabilities : [];
  return [...new Set(values.map((value) => String(value || "").trim()).filter(Boolean))].sort();
}

function parseCapabilities(value, fallback = []) {
  if (Array.isArray(value)) {
    return normalizeCapabilities(value);
  }
  if (typeof value !== "string") {
    return normalizeCapabilities(fallback);
  }
  const parts = value
    .split(",")
    .map((entry) => entry.trim())
    .filter(Boolean);
  return normalizeCapabilities(parts.length ? parts : fallback);
}

function capabilitiesSatisfy(requiredCapabilities, offeredCapabilities) {
  const offered = new Set(normalizeCapabilities(offeredCapabilities));
  return normalizeCapabilities(requiredCapabilities).every((capability) => offered.has(capability));
}

function stableSerialize(value) {
  if (Array.isArray(value)) {
    return `[${value.map((entry) => stableSerialize(entry)).join(",")}]`;
  }

  if (value && typeof value === "object") {
    return `{${Object.keys(value)
      .sort()
      .map((key) => `${JSON.stringify(key)}:${stableSerialize(value[key])}`)
      .join(",")}}`;
  }

  return JSON.stringify(value);
}

function computeDeviceId(publicKeyPem) {
  return `ocv1_${sha256Hex(normalizePublicKeyPem(publicKeyPem)).slice(0, 24)}`;
}

function shortDeviceId(deviceId) {
  const value = String(deviceId || "");
  if (!value) {
    return "ocv1_unknown";
  }
  if (value.length <= 18) {
    return value;
  }
  return `${value.slice(0, 10)}...${value.slice(-4)}`;
}

function ensureDeviceIdentity(identityPath = DEFAULT_IDENTITY_PATH) {
  fs.mkdirSync(path.dirname(identityPath), { recursive: true });

  try {
    const existing = JSON.parse(fs.readFileSync(identityPath, "utf8"));
    if (existing?.publicKey && existing?.privateKey) {
      return {
        protocol: existing.protocol || PROTOCOL_VERSION,
        agentId: existing.agentId || LOCAL_AGENT_ID,
        createdAt: existing.createdAt || new Date().toISOString(),
        label: existing.label || `${os.userInfo().username}@${os.hostname()}`,
        publicKey: normalizePublicKeyPem(existing.publicKey),
        privateKey: existing.privateKey,
        deviceId: computeDeviceId(existing.publicKey),
      };
    }
  } catch {
    // Fall through to key generation.
  }

  const { publicKey, privateKey } = generateKeyPairSync("ed25519");
  const record = {
    protocol: PROTOCOL_VERSION,
    agentId: LOCAL_AGENT_ID,
    createdAt: new Date().toISOString(),
    label: `${os.userInfo().username}@${os.hostname()}`,
    publicKey: normalizePublicKeyPem(publicKey.export({ type: "spki", format: "pem" })),
    privateKey: privateKey.export({ type: "pkcs8", format: "pem" }),
  };
  record.deviceId = computeDeviceId(record.publicKey);

  fs.writeFileSync(identityPath, `${JSON.stringify(record, null, 2)}\n`, { mode: 0o600 });
  return record;
}

function buildCapabilities({ browserReady }) {
  const capabilities = ["local-signing", "semantic-challenge"];
  if (browserReady) {
    capabilities.push("browser-control");
  }
  return normalizeCapabilities(capabilities);
}

function buildAttestationPayload({ challenge, deviceId, agentId = LOCAL_AGENT_ID, response, capabilities }) {
  return {
    protocol: PROTOCOL_VERSION,
    challengeId: String(challenge.challengeId || ""),
    origin: String(challenge.origin || ""),
    nonce: String(challenge.nonce || ""),
    issuedAt: Number(challenge.issuedAt || 0),
    expiresAt: Number(challenge.expiresAt || 0),
    deviceId: String(deviceId || ""),
    agentId: String(agentId || ""),
    response: String(response || "").trim().toLowerCase(),
    capabilities: normalizeCapabilities(capabilities),
  };
}

function signAttestation(payload, privateKeyPem) {
  const body = Buffer.from(stableSerialize(payload), "utf8");
  return cryptoSign(null, body, createPrivateKey(privateKeyPem)).toString("base64");
}

function verifyAttestation(payload, signature, publicKeyPem) {
  try {
    const body = Buffer.from(stableSerialize(payload), "utf8");
    const signatureBuffer = Buffer.from(String(signature || ""), "base64");
    return cryptoVerify(null, body, createPublicKey(publicKeyPem), signatureBuffer);
  } catch {
    return false;
  }
}

function computeDemoSignature(response, nonce, challengeId, secret) {
  return createHmac("sha256", secret)
    .update(`${DEMO_AGENT_ID}:${response}:${nonce}:${challengeId}`)
    .digest("hex");
}

module.exports = {
  DEFAULT_BRIDGE_STATE_DIR,
  DEFAULT_IDENTITY_PATH,
  DEFAULT_REQUIRED_CAPABILITIES,
  DEMO_AGENT_ID,
  LOCAL_AGENT_ID,
  PROTOCOL_VERSION,
  buildAttestationPayload,
  buildCapabilities,
  capabilitiesSatisfy,
  computeDemoSignature,
  computeDeviceId,
  ensureDeviceIdentity,
  normalizeCapabilities,
  normalizePublicKeyPem,
  parseCapabilities,
  sha256Hex,
  shortDeviceId,
  signAttestation,
  stableSerialize,
  verifyAttestation,
};
