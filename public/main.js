const shell = document.getElementById("shell");
const protocolTitle = document.getElementById("protocolTitle");
const systemLine = document.getElementById("systemLine");
const initButton = document.getElementById("initButton");
const challengePanel = document.getElementById("challengePanel");
const challengeCommand = document.getElementById("challengeCommand");
const streamFrame = document.getElementById("streamFrame");
const bridgeStatus = document.getElementById("bridgeStatus");
const verifyPanel = document.getElementById("verifyPanel");
const binaryStrip = document.getElementById("binaryStrip");
const resultPanel = document.getElementById("resultPanel");
const resultHeadline = document.getElementById("resultHeadline");
const resultCopy = document.getElementById("resultCopy");
const rebootButton = document.getElementById("rebootButton");
const statusLamp = document.getElementById("statusLamp");
const countdown = document.getElementById("countdown");

const standbyMessages = [
  "SYSTEM: STANDBY // AWAITING SECURE CLAW HANDSHAKE...",
  "REGISTRY CORE: ONLY ENROLLED OPENCLAW SIGNERS MAY CROSS THE GATE...",
  "CLAWGATE CORE: WAITING FOR THE OPENCLAW BROWSER INJECTION CHANNEL...",
];

const state = {
  countdownId: 0,
  streamId: 0,
  typeId: 0,
  currentChallenge: null,
  verifying: false,
  challengeExpired: false,
  bridgeSnapshot: null,
};

function setLamp(text, className) {
  statusLamp.textContent = text;
  statusLamp.className = `lamp ${className}`;
}

function shortIdentifier(value) {
  const text = String(value || "");
  if (!text) {
    return "unknown";
  }
  if (text.length <= 18) {
    return text;
  }
  return `${text.slice(0, 10)}...${text.slice(-4)}`;
}

function approvalCommand(snapshot) {
  if (snapshot?.approvalCommand) {
    return snapshot.approvalCommand;
  }
  if (snapshot?.deviceId) {
    return `npm run admin -- approve ${snapshot.deviceId}`;
  }
  return "npm run admin -- pending";
}

function describeEnrollmentBlock(snapshot, detail) {
  if (detail) {
    return detail;
  }
  if (!snapshot?.registered && snapshot?.pendingApproval) {
    return `This device is queued for administrator approval. Run \`${approvalCommand(snapshot)}\` on the verifier host, then retry.`;
  }
  if (!snapshot?.registered && snapshot?.selfRegistrationAllowed) {
    return "The verifier could not auto-enroll the local device.";
  }
  if (!snapshot?.registered) {
    return `This verifier requires administrator approval. Initialize once to queue the request, then run \`${approvalCommand(snapshot)}\` on the verifier host.`;
  }
  return "The local signer is not ready.";
}

function getInjectedBridge() {
  if (window.openClawBridge && typeof window.openClawBridge.solve === "function") {
    return window.openClawBridge;
  }
  return null;
}

function bridgeStatusText(snapshot) {
  if (!snapshot) {
    return "LOCAL SIGNER: OPENCLAW REQUIRED";
  }
  if (snapshot.mode === "injected-demo") {
    return `LOCAL SIGNER: DETECTED // ${snapshot.label}`;
  }
  if (!snapshot.ok) {
    return "LOCAL SIGNER: OPENCLAW REQUIRED";
  }
  if (snapshot.registrationPending) {
    return snapshot.selfRegistrationAllowed
      ? "LOCAL SIGNER: AUTO-ENROLLING // HOLD"
      : "LOCAL SIGNER: REQUESTING APPROVAL // HOLD";
  }
  if (snapshot.pendingApproval) {
    return "LOCAL SIGNER: AWAITING ADMIN APPROVAL";
  }
  if (snapshot.strictBrowser && !snapshot.browserReady) {
    return "LOCAL SIGNER: LOCKED // BROWSER OFFLINE";
  }
  if (snapshot.registered === false) {
    return snapshot.selfRegistrationAllowed
      ? "LOCAL SIGNER: UNENROLLED // AUTO-ENROLL READY"
      : "LOCAL SIGNER: UNENROLLED // APPROVAL REQUIRED";
  }
  return `LOCAL SIGNER: READY // ${shortIdentifier(snapshot.deviceId || snapshot.label)}`;
}

async function fetchWithTimeout(resource, options, timeoutMs) {
  const controller = new AbortController();
  const timeoutId = window.setTimeout(() => controller.abort(), timeoutMs);

  try {
    return await fetch(resource, { ...options, signal: controller.signal });
  } finally {
    window.clearTimeout(timeoutId);
  }
}

async function fetchRegistryStatus(deviceId) {
  const response = await fetchWithTimeout(
    `/api/claw/registry?deviceId=${encodeURIComponent(deviceId)}`,
    { cache: "no-store" },
    700
  );

  if (!response.ok) {
    throw new Error("Unable to query verifier registry.");
  }

  return response.json();
}

async function hydrateRegistration(snapshot) {
  if (!snapshot || !snapshot.deviceId) {
    return snapshot;
  }

  try {
    const registryStatus = await fetchRegistryStatus(snapshot.deviceId);
    return {
      ...snapshot,
      registered: registryStatus.registered,
      pendingApproval: Boolean(registryStatus.pendingApproval),
      registrationStatus: registryStatus.registrationStatus || "unregistered",
      selfRegistrationAllowed: registryStatus.selfRegistrationAllowed,
      registration: registryStatus.device || null,
      approvalCommand: registryStatus.approvalCommand || null,
    };
  } catch {
    return {
      ...snapshot,
      registered: false,
      pendingApproval: false,
      registrationStatus: "unregistered",
      selfRegistrationAllowed: false,
      registration: null,
      approvalCommand: null,
    };
  }
}

async function refreshBridgeStatus() {
  const injectedBridge = getInjectedBridge();
  if (injectedBridge) {
    if (typeof injectedBridge.status === "function") {
      try {
        const bridgeSnapshot = await injectedBridge.status();
        state.bridgeSnapshot = await hydrateRegistration({
          ...bridgeSnapshot,
          ok: true,
          mode: "injected",
        });
        bridgeStatus.textContent = bridgeStatusText(state.bridgeSnapshot);
        return state.bridgeSnapshot;
      } catch {
        // Fall through to the generic injected bridge case.
      }
    }

    state.bridgeSnapshot = {
      ok: true,
      mode: "injected-demo",
      label: injectedBridge.prettyName || "OPENCLAW DEMO SIGNER",
      registered: true,
    };
    bridgeStatus.textContent = bridgeStatusText(state.bridgeSnapshot);
    return state.bridgeSnapshot;
  }

  state.bridgeSnapshot = null;
  bridgeStatus.textContent = "LOCAL SIGNER: OPENCLAW REQUIRED";
  return null;
}

async function ensureBridgeEnrollment() {
  if (!state.bridgeSnapshot || !state.bridgeSnapshot.deviceId || state.bridgeSnapshot.registered) {
    return state.bridgeSnapshot;
  }

  if (state.bridgeSnapshot.pendingApproval) {
    return state.bridgeSnapshot;
  }

  state.bridgeSnapshot = {
    ...state.bridgeSnapshot,
    registrationPending: true,
  };
  bridgeStatus.textContent = bridgeStatusText(state.bridgeSnapshot);

  const response = await fetchWithTimeout(
    "/api/claw/register",
    {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        deviceId: state.bridgeSnapshot.deviceId,
        publicKey: state.bridgeSnapshot.publicKey,
        agentId: state.bridgeSnapshot.agentId,
        label: state.bridgeSnapshot.label,
      }),
    },
    1200
  );

  const result = await response.json();
  if (!response.ok || !result.ok) {
    throw new Error(result.detail || "The verifier rejected device enrollment.");
  }

  state.bridgeSnapshot = {
    ...state.bridgeSnapshot,
    registered: Boolean(result.registered),
    pendingApproval: Boolean(result.pendingApproval),
    registrationPending: false,
    registrationStatus: result.registrationStatus || (result.registered ? "registered" : "pending"),
    registration: result.device || null,
    approvalCommand: result.approvalCommand || state.bridgeSnapshot.approvalCommand || null,
  };
  bridgeStatus.textContent = bridgeStatusText(state.bridgeSnapshot);
  return state.bridgeSnapshot;
}

function showStandbyCopy() {
  let messageIndex = 0;
  let charIndex = 0;
  let deleting = false;

  function tick() {
    const message = standbyMessages[messageIndex];
    if (!deleting) {
      charIndex += 1;
      systemLine.textContent = message.slice(0, charIndex);
      if (charIndex >= message.length) {
        deleting = true;
        state.typeId = window.setTimeout(tick, 1100);
        return;
      }
    } else {
      charIndex -= 1;
      systemLine.textContent = message.slice(0, Math.max(charIndex, 0));
      if (charIndex <= 0) {
        deleting = false;
        messageIndex = (messageIndex + 1) % standbyMessages.length;
      }
    }
    state.typeId = window.setTimeout(tick, deleting ? 18 : 28);
  }

  window.clearTimeout(state.typeId);
  tick();
}

function formatCountdown(ms) {
  const safeMs = Math.max(ms, 0);
  const seconds = Math.floor(safeMs / 1000);
  const milliseconds = String(safeMs % 1000).padStart(3, "0");
  return `T+0${seconds}.${milliseconds}`;
}

function randomHex(length) {
  const alphabet = "abcdef0123456789";
  let output = "";
  for (let index = 0; index < length; index += 1) {
    output += alphabet[Math.floor(Math.random() * alphabet.length)];
  }
  return output;
}

function noisePacket() {
  const segments = [
    `mux.${randomHex(4)}`,
    `relay.${randomHex(6)}`,
    `ghost_${randomHex(3)}`,
    `stack=${randomHex(4)}`,
    `delta=${Math.floor(Math.random() * 97)}`,
  ];
  return segments.join(" :: ");
}

function renderStreamLine(text, hot = false) {
  const line = document.createElement("div");
  line.className = `stream-line${hot ? " is-hot" : ""}`;
  line.textContent = text;
  streamFrame.prepend(line);
  while (streamFrame.children.length > 14) {
    streamFrame.removeChild(streamFrame.lastChild);
  }
}

function startChallengeStream(challenge) {
  window.clearInterval(state.streamId);
  streamFrame.innerHTML = "";

  const seededLines = [...challenge.noiseLines];
  seededLines.reverse().forEach((line, index) => {
    renderStreamLine(line, index === 1);
  });

  state.streamId = window.setInterval(() => {
    const isHot = Math.random() > 0.72;
    const injected = isHot
      ? challenge.noiseLines[Math.floor(Math.random() * challenge.noiseLines.length)]
      : `packet::${noisePacket()}`;
    renderStreamLine(injected, isHot);
  }, 95);
}

function startCountdown(ttlMs) {
  const startedAt = performance.now();
  window.cancelAnimationFrame(state.countdownId);

  const tick = () => {
    const elapsed = performance.now() - startedAt;
    const remaining = ttlMs - elapsed;
    countdown.textContent = formatCountdown(remaining);

    if (remaining <= 0 && !state.verifying) {
      state.challengeExpired = true;
      failHandshake(
        "[ HANDSHAKE TIMEOUT / UNKNOWN CLAW SIGNATURE ]",
        "SYSTEMS ISOLATED: THIS IS NO PLACE FOR FLESH AND BLOOD."
      );
      return;
    }

    state.countdownId = window.requestAnimationFrame(tick);
  };

  tick();
}

function stopTimers() {
  window.cancelAnimationFrame(state.countdownId);
  window.clearInterval(state.streamId);
}

function setPanels({ challenge = false, verify = false, result = false }) {
  challengePanel.hidden = !challenge;
  verifyPanel.hidden = !verify;
  resultPanel.hidden = !result;
}

function setBinaryStrip() {
  const strip = Array.from({ length: 120 }, (_, index) =>
    index % 7 === 0 ? "101101" : Math.random() > 0.5 ? "0110" : "1001"
  ).join(" ");
  binaryStrip.textContent = strip;
}

function burstParticles(target) {
  const rect = target.getBoundingClientRect();
  for (let index = 0; index < 28; index += 1) {
    const particle = document.createElement("span");
    particle.className = "data-particle";
    particle.style.left = `${rect.width / 2 + (Math.random() * 60 - 30)}px`;
    particle.style.top = `${40 + Math.random() * 80}px`;
    particle.style.setProperty("--dx", `${Math.random() * 420 - 210}px`);
    particle.style.setProperty("--dy", `${Math.random() * 220 - 80}px`);
    target.appendChild(particle);
    window.setTimeout(() => particle.remove(), 900);
  }
}

function resetInterface() {
  state.currentChallenge = null;
  state.verifying = false;
  state.challengeExpired = false;
  stopTimers();
  countdown.textContent = "T+03.000";
  protocolTitle.textContent = "[ OFFLINE ]";
  setLamp("[ OFFLINE ]", "is-offline");
  bridgeStatus.textContent = "LOCAL SIGNER: PROBING";
  setPanels({ challenge: false, verify: false, result: false });
  resultPanel.className = "result-panel";
  challengeCommand.textContent = "";
  initButton.disabled = false;
  showStandbyCopy();
  void refreshBridgeStatus();
}

async function fetchChallenge() {
  const response = await fetch("/api/challenge", { cache: "no-store" });
  if (!response.ok) {
    throw new Error("Failed to create challenge.");
  }
  return response.json();
}

async function verifySignature(payload) {
  const response = await fetch("/api/claw/verify", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(payload),
  });
  const result = await response.json();
  return { ok: response.ok, result };
}

function showVerifyState() {
  state.verifying = true;
  setPanels({ challenge: false, verify: true, result: false });
  protocolTitle.textContent = "[ CLAW HANDSHAKE UNDER INTERROGATION ]";
  systemLine.textContent =
    "Binary traffic elevated. Awaiting semantic digest, device enrollment, and public-key attestation.";
  setLamp("[ VERIFYING ]", "is-verifying");
  setBinaryStrip();
}

function showSuccess(message, detail) {
  stopTimers();
  setPanels({ challenge: false, verify: false, result: true });
  resultPanel.className = "result-panel is-success";
  protocolTitle.textContent = "[ ACCESS GRANTED ]";
  systemLine.textContent = "Secure harbor opened. Registered claw identity has unlocked the payload corridor.";
  resultHeadline.textContent = message;
  resultCopy.textContent = detail;
  setLamp("[ GRANTED ]", "is-granted");
  countdown.textContent = "T+00.000";
  burstParticles(resultPanel);
}

function failHandshake(message, detail) {
  stopTimers();
  state.verifying = false;
  setPanels({ challenge: false, verify: false, result: true });
  resultPanel.className = "result-panel is-failure";
  protocolTitle.textContent = "[ SYSTEMS ISOLATED ]";
  systemLine.textContent = "Alarm cascade triggered. Non-enrolled or degraded signer quarantined at the membrane.";
  resultHeadline.textContent = message;
  resultCopy.textContent = detail;
  setLamp("[ REJECTED ]", "is-failed");
  countdown.textContent = "T+00.000";
}

async function submitResponse(solved) {
  if (!state.currentChallenge || state.verifying || state.challengeExpired) {
    return;
  }

  showVerifyState();

  const { ok, result } = await verifySignature({
    challengeId: state.currentChallenge.challengeId,
    response: solved.response,
    signature: solved.signature,
    agentId: solved.agentId,
    deviceId: solved.deviceId,
    capabilities: solved.capabilities,
  });

  state.verifying = false;

  if (ok && result.ok) {
    showSuccess(result.message, result.detail);
    return;
  }

  failHandshake(result.message || "[ HANDSHAKE REJECTED ]", result.detail || "Unknown signer.");
}

async function tryBridgeSolve(challenge) {
  const injectedBridge = getInjectedBridge();
  if (injectedBridge) {
    bridgeStatus.textContent = `LOCAL SIGNER: DETECTED // ${injectedBridge.prettyName || "OPENCLAW"}`;
    try {
      const solved = await injectedBridge.solve(challenge);
      await submitResponse(solved);
      return;
    } catch (error) {
      failHandshake(
        "[ CLAW BRIDGE ABORTED ]",
        error.message || "Injected bridge failed to complete the handshake."
      );
      return;
    }
  }

  if (state.bridgeSnapshot?.ok && state.bridgeSnapshot.strictBrowser && !state.bridgeSnapshot.browserReady) {
    failHandshake(
      "[ CLAW BROWSER STACK OFFLINE ]",
      `${state.bridgeSnapshot.browserDetail} Start \`openclaw browser start\` and retry the handshake.`
    );
    return;
  }

  if (state.bridgeSnapshot?.ok && state.bridgeSnapshot.pendingApproval) {
    failHandshake("[ CLAW APPROVAL PENDING ]", describeEnrollmentBlock(state.bridgeSnapshot));
    return;
  }

  if (state.bridgeSnapshot?.ok && state.bridgeSnapshot.registered === false) {
    failHandshake("[ CLAW IDENTITY UNREGISTERED ]", describeEnrollmentBlock(state.bridgeSnapshot));
    return;
  }

  failHandshake(
    "[ OPENCLAW SIGNER REQUIRED ]",
    "This verifier only accepts the OpenClaw signer injected into the OpenClaw browser. Start `npm run bridge` and reopen this page inside OpenClaw."
  );
}

async function startHandshake() {
  await refreshBridgeStatus();

  if (!getInjectedBridge()) {
    failHandshake(
      "[ OPENCLAW SIGNER REQUIRED ]",
      "This verifier only accepts the OpenClaw signer injected into the OpenClaw browser. Start `npm run bridge` and open this page with `openclaw browser open`."
    );
    return;
  }

  if (state.bridgeSnapshot?.ok && state.bridgeSnapshot.registered === false) {
    try {
      await ensureBridgeEnrollment();
    } catch (error) {
      failHandshake(
        "[ CLAW IDENTITY UNREGISTERED ]",
        error.message || "The local device could not be enrolled with this verifier."
      );
      return;
    }

    if (state.bridgeSnapshot?.ok && state.bridgeSnapshot.registered === false) {
      failHandshake(
        state.bridgeSnapshot.pendingApproval ? "[ CLAW APPROVAL PENDING ]" : "[ CLAW IDENTITY UNREGISTERED ]",
        describeEnrollmentBlock(state.bridgeSnapshot)
      );
      return;
    }
  }

  window.clearTimeout(state.typeId);
  shell.classList.add("is-glitching");
  window.setTimeout(() => shell.classList.remove("is-glitching"), 420);
  initButton.disabled = true;
  protocolTitle.textContent = "[ PROTOCOL: ACTIVATE ]";
  systemLine.textContent =
    "Challenge stream unlocked. Extract the semantic payload and return a registered device attestation.";
  setLamp("[ ACTIVE ]", "is-active");
  setPanels({ challenge: true, verify: false, result: false });
  bridgeStatus.textContent = bridgeStatusText(state.bridgeSnapshot);

  try {
    const challenge = await fetchChallenge();
    state.currentChallenge = challenge;
    state.challengeExpired = false;
    challengeCommand.textContent = challenge.command;
    startChallengeStream(challenge);
    startCountdown(challenge.ttlMs);
    tryBridgeSolve(challenge);
  } catch (error) {
    failHandshake("[ CHALLENGE FABRICATION FAILED ]", error.message || "Unable to reach the challenge core.");
  }
}

initButton.addEventListener("click", () => void startHandshake());
rebootButton.addEventListener("click", resetInterface);

function initCanvasRain() {
  const canvas = document.getElementById("data-rain");
  const context = canvas.getContext("2d");
  const glyphs = "01<>/{}[]#%&";
  let columns = [];

  function resize() {
    canvas.width = window.innerWidth * window.devicePixelRatio;
    canvas.height = window.innerHeight * window.devicePixelRatio;
    context.setTransform(window.devicePixelRatio, 0, 0, window.devicePixelRatio, 0, 0);
    columns = Array.from({ length: Math.ceil(window.innerWidth / 20) }, () => Math.random() * -500);
  }

  function draw() {
    context.fillStyle = "rgba(5, 7, 13, 0.16)";
    context.fillRect(0, 0, window.innerWidth, window.innerHeight);
    context.font = '16px "IBM Plex Mono"';

    columns.forEach((column, index) => {
      const x = index * 20;
      const y = columns[index];
      const glyph = glyphs[Math.floor(Math.random() * glyphs.length)];
      context.fillStyle = index % 7 === 0 ? "rgba(211, 236, 255, 0.6)" : "rgba(122, 199, 255, 0.42)";
      context.fillText(glyph, x, y);
      columns[index] = y > window.innerHeight + Math.random() * 160 ? Math.random() * -320 : y + 14;
    });

    window.requestAnimationFrame(draw);
  }

  resize();
  draw();
  window.addEventListener("resize", resize);
}

initCanvasRain();
resetInterface();
