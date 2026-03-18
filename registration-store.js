const fs = require("node:fs");
const path = require("node:path");
const { PROTOCOL_VERSION } = require("./attestation");

const DATA_DIR = path.resolve(__dirname, process.env.OPENCLAW_DATA_DIR || "data");
const REGISTRY_FILE = path.join(DATA_DIR, "registered-claws.json");
const PENDING_FILE = path.join(DATA_DIR, "pending-claws.json");

function ensureDataDir() {
  fs.mkdirSync(DATA_DIR, { recursive: true });
}

function loadDeviceMap(filePath) {
  ensureDataDir();

  try {
    const parsed = JSON.parse(fs.readFileSync(filePath, "utf8"));
    const entries = Array.isArray(parsed?.devices) ? parsed.devices : [];
    return new Map(entries.filter((entry) => entry?.deviceId).map((entry) => [entry.deviceId, entry]));
  } catch {
    return new Map();
  }
}

function persistDeviceMap(filePath, deviceMap) {
  ensureDataDir();
  const devices = [...deviceMap.values()].sort((left, right) => left.deviceId.localeCompare(right.deviceId));
  fs.writeFileSync(
    filePath,
    `${JSON.stringify({ protocol: PROTOCOL_VERSION, devices }, null, 2)}\n`
  );
}

function loadRegistry() {
  return loadDeviceMap(REGISTRY_FILE);
}

function persistRegistry(registry) {
  persistDeviceMap(REGISTRY_FILE, registry);
}

function loadPendingQueue() {
  return loadDeviceMap(PENDING_FILE);
}

function persistPendingQueue(pendingQueue) {
  persistDeviceMap(PENDING_FILE, pendingQueue);
}

function registeredDevicePayload(record) {
  if (!record) {
    return null;
  }

  return {
    deviceId: record.deviceId,
    label: record.label,
    agentId: record.agentId,
    registeredAt: record.registeredAt,
    updatedAt: record.updatedAt,
  };
}

function pendingDevicePayload(record) {
  if (!record) {
    return null;
  }

  return {
    deviceId: record.deviceId,
    label: record.label,
    agentId: record.agentId,
    requestedAt: record.requestedAt,
    updatedAt: record.updatedAt,
  };
}

function queueRegistrationRequest(pendingQueue, { deviceId, label, agentId, publicKey, requestedAt }) {
  const existing = pendingQueue.get(deviceId);
  const now = requestedAt || new Date().toISOString();
  const record = {
    deviceId,
    label,
    agentId,
    publicKey,
    requestedAt: existing?.requestedAt || now,
    updatedAt: now,
  };

  pendingQueue.set(deviceId, record);
  return { record, created: !existing };
}

function registerDevice(
  registry,
  pendingQueue,
  { deviceId, label, agentId, publicKey, registeredAt, updatedAt }
) {
  const existing = registry.get(deviceId);
  const now = updatedAt || new Date().toISOString();
  const record = {
    deviceId,
    label,
    agentId,
    publicKey,
    registeredAt: existing?.registeredAt || registeredAt || now,
    updatedAt: now,
  };

  registry.set(deviceId, record);
  pendingQueue.delete(deviceId);
  return { record, created: !existing };
}

function approveRegistrationRequest(registry, pendingQueue, deviceId, nextLabel) {
  const request = pendingQueue.get(deviceId);
  if (!request) {
    return null;
  }

  const approvedAt = new Date().toISOString();
  const { record, created } = registerDevice(registry, pendingQueue, {
    deviceId: request.deviceId,
    label: String(nextLabel || request.label || request.deviceId).trim(),
    agentId: request.agentId,
    publicKey: request.publicKey,
    registeredAt: approvedAt,
    updatedAt: approvedAt,
  });

  return { request, record, created };
}

function rejectRegistrationRequest(pendingQueue, deviceId) {
  const request = pendingQueue.get(deviceId);
  if (!request) {
    return null;
  }

  pendingQueue.delete(deviceId);
  return request;
}

module.exports = {
  DATA_DIR,
  PENDING_FILE,
  REGISTRY_FILE,
  approveRegistrationRequest,
  loadPendingQueue,
  loadRegistry,
  pendingDevicePayload,
  persistPendingQueue,
  persistRegistry,
  queueRegistrationRequest,
  registerDevice,
  registeredDevicePayload,
  rejectRegistrationRequest,
};
