# OpenClaw Clawgate

OpenClaw-only local attestation PoC for device enrollment and verifier-side challenge validation.

OpenClaw Clawgate is an experimental Node.js project that demonstrates a practical "OpenClaw-only" verification path. A page unlocks only when the signer object has been injected into an eligible OpenClaw browser tab. Generic localhost signing endpoints are intentionally not exposed.

It is designed as a public protocol skeleton for:

- local device-attestation experiments
- verifier-side enrollment flows
- origin-bound challenge design
- OpenClaw browser integration demos
- security UX prototypes with a minimal dark-tech interface

## What It Demonstrates

- Persistent `ed25519` device identity owned by the local bridge
- Approval-based enrollment where the verifier stores only public keys
- Challenge payloads bound to `origin + challengeId + nonce + issuedAt + expiresAt`
- Capability-aware attestation checks on the verifier
- OpenClaw browser injection instead of a generic localhost `/solve` API

## Why This Repo Exists

Many browser-gated demos eventually fall back to a plain localhost signing endpoint. That is convenient for development, but it also makes it much easier for generic scripts, non-OpenClaw browsers, and accidental integrations to complete the flow.

Clawgate is intentionally stricter. The bridge injects a signer only into eligible OpenClaw browser tabs, and the frontend expects that injected signer to exist. The goal is not "perfect anti-bot security". The goal is a cleaner OpenClaw-only path for local research and product exploration.

## Status

This repository is intentionally a PoC, not a production trust service.

It is suitable for:

- local development
- protocol exploration
- UI demos
- verifier flow prototyping

It does not yet include:

- revocation and rotation workflows
- audit-grade admin logging
- remote enrollment hardening
- replay-cache and device lease policy
- host-compromise resistance

## Threat Model And Limits

This project aims to raise the bar against generic browsers, remote crawlers, and simple local scripts that expect a reusable localhost API.

It does not claim to prevent:

- a compromised local machine
- theft of local device keys
- malware that can fully control the OpenClaw browser or CDP session
- hardware-backed anti-cloning guarantees

If you need a production security boundary, treat this repository as a starting point, not the finished design.

## Quick Start

```bash
cd openclaw-clawgate
npm install
npm start
openclaw browser start
npm run bridge
openclaw browser open http://127.0.0.1:8787/
```

Useful commands:

- `http://localhost:8787/`: verifier UI that must be opened inside the OpenClaw browser
- `npm run admin -- pending`: list devices waiting for approval
- `npm run admin -- approve <deviceId>`: approve a device
- `npm run verify:success`: maintainer smoke test that opens a verifier tab in the OpenClaw browser and waits for a full success flow
- `npm run check`: syntax-level smoke checks before publishing changes

## Enrollment Flow

Clawgate defaults to administrator approval:

1. The frontend waits for the injected OpenClaw signer inside an OpenClaw browser tab.
2. If the device is unknown, the page submits `/api/claw/register`.
3. The verifier stores the request in the pending queue.
4. An administrator approves the device with `npm run admin -- approve <deviceId>`.
5. The verifier accepts future attestations signed by that registered device key.

For local-only development you can allow direct registration:

```bash
OPENCLAW_ALLOW_SELF_REGISTER=1 npm start
```

## Development Demo

The browser-only demo signer is disabled by default.

To expose the local development demo route:

```bash
OPENCLAW_ENABLE_DEMO=1 npm start
```

Then open `http://localhost:8787/demo.html`.

The demo signer uses a fixed development secret and is not intended for production or shared environments.

## Environment Variables

- `OPENCLAW_ALLOW_SELF_REGISTER=1`: allow direct registration for local development
- `OPENCLAW_ENABLE_DEMO=1`: expose the development demo route
- `OPENCLAW_REQUIRED_CAPABILITIES=local-signing,semantic-challenge,browser-control`: required capabilities for each challenge
- `OPENCLAW_ALLOWED_ORIGINS=https://your-app.example`: restrict which page origins may receive the injected signer
- `OPENCLAW_REQUIRE_BROWSER=0`: relax capability reporting for development
- `OPENCLAW_BRIDGE_POLL_MS=1000`: poll interval for discovering eligible OpenClaw browser tabs
- `OPENCLAW_DATA_DIR=/tmp/openclaw-dev-data`: override the registry and pending-queue directory
- `OPENCLAW_DEMO_SECRET=...`: override the development demo secret when the demo route is enabled

`data/*.json` contains runtime state and should not be committed.

## Repository Layout

- `server.js`: challenge generation, enrollment API, verification API, static asset serving
- `registration-store.js`: registry and pending-queue persistence
- `admin.js`: local administrator CLI
- `openclaw-bridge.js`: OpenClaw-only bridge that injects the signer into eligible OpenClaw browser tabs via CDP
- `attestation.js`: key handling, payload normalization, signing, verification
- `public/index.html`: primary verifier UI
- `public/demo.html`: opt-in local development demo UI
- `public/main.js`: frontend state machine, enrollment UX, and verification flow
- `public/bridge-demo.js`: development-only demo signer
- `public/styles.css`: minimal dark-tech UI styling

## Contributing

See `CONTRIBUTING.md` for development setup, review expectations, and security-sensitive contribution rules.

## Security

- This is a public PoC, not a finished security product.
- Demo assets are disabled by default and should stay off outside local development.
- Device identity files are stored under `~/.openclaw/verify-bridge` by default; treat them as secrets.
- Verification is intentionally coupled to the OpenClaw browser injection path.
- Pending approvals and registry files are runtime state, not source-controlled artifacts.

Additional disclosure guidance lives in `SECURITY.md`.
