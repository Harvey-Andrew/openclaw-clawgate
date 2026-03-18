#!/usr/bin/env node

const {
  DATA_DIR,
  approveRegistrationRequest,
  loadPendingQueue,
  loadRegistry,
  persistPendingQueue,
  persistRegistry,
  rejectRegistrationRequest,
} = require("./registration-store");

function printUsage(exitCode = 0) {
  const output = exitCode === 0 ? console.log : console.error;
  output(`OpenClaw registration admin

Usage:
  npm run admin -- pending
  npm run admin -- registered
  npm run admin -- approve <deviceId> [label]
  npm run admin -- reject <deviceId>

Data directory:
  ${DATA_DIR}
`);
  process.exit(exitCode);
}

function printDeviceList(title, deviceMap, dateKey) {
  console.log(`${title}: ${deviceMap.size}`);
  if (deviceMap.size === 0) {
    return;
  }

  for (const record of [...deviceMap.values()].sort((left, right) => left.deviceId.localeCompare(right.deviceId))) {
    console.log(
      `- ${record.deviceId} | ${record.label} | ${record.agentId} | ${dateKey}: ${record[dateKey]}`
    );
  }
}

function main() {
  const [command, ...args] = process.argv.slice(2);
  if (!command || command === "help" || command === "--help" || command === "-h") {
    printUsage(command ? 0 : 1);
  }

  const registry = loadRegistry();
  const pendingQueue = loadPendingQueue();

  if (command === "pending") {
    printDeviceList("Pending requests", pendingQueue, "requestedAt");
    return;
  }

  if (command === "registered") {
    printDeviceList("Registered devices", registry, "registeredAt");
    return;
  }

  if (command === "approve") {
    const deviceId = String(args[0] || "").trim();
    const label = args.slice(1).join(" ").trim();
    if (!deviceId) {
      printUsage(1);
    }

    const result = approveRegistrationRequest(registry, pendingQueue, deviceId, label);
    if (!result) {
      console.error(`No pending request found for ${deviceId}.`);
      process.exit(1);
    }

    persistRegistry(registry);
    persistPendingQueue(pendingQueue);

    console.log(`Approved ${result.record.deviceId}`);
    console.log(`Label: ${result.record.label}`);
    console.log(`Registered at: ${result.record.registeredAt}`);
    return;
  }

  if (command === "reject") {
    const deviceId = String(args[0] || "").trim();
    if (!deviceId) {
      printUsage(1);
    }

    const rejected = rejectRegistrationRequest(pendingQueue, deviceId);
    if (!rejected) {
      console.error(`No pending request found for ${deviceId}.`);
      process.exit(1);
    }

    persistPendingQueue(pendingQueue);

    console.log(`Rejected ${rejected.deviceId}`);
    return;
  }

  printUsage(1);
}

main();
