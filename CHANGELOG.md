# Changelog

All notable changes to this project should be documented in this file.

## [0.1.0] - 2026-03-17

Initial public open-source release of OpenClaw Clawgate.

### Highlights

- published the repository as an experimental OpenClaw-only local attestation PoC
- documented the project as a protocol skeleton rather than a production security product
- shipped an OpenClaw browser injection path instead of a generic localhost `/solve` API
- included approval-based enrollment, verifier-side challenge validation, and a minimal dark-tech UI
- added maintainer smoke-test tooling and open-source repository metadata

### Notes

- this release is intended for local research, demos, and protocol exploration
- development-only demo routes remain opt-in
- runtime registry state and local device identity files are not source-controlled artifacts

### Known Limits

- no host-compromise resistance
- no hardware-backed trust guarantees
- no revocation, rotation, or audit-grade enrollment workflows yet
