# Security Policy

## Supported Versions

This repository is a PoC. No long-term support window is promised for any tagged version unless the maintainers explicitly publish one.

## Reporting a Vulnerability

Do not publish exploit details in a public issue before a fix or mitigation exists.

If you control the upstream repository, use your hosting platform's private vulnerability reporting flow or another private maintainer channel first.

## Scope

Report issues that affect:

- verifier challenge generation and validation
- device enrollment and approval logic
- local bridge origin checks
- attestation payload signing and verification
- accidental exposure of development-only demo paths

Out of scope for this PoC:

- attacks that require a fully compromised local machine
- purely theoretical protocol critiques without a concrete exploit path
- missing enterprise features that are already documented as out of scope in `README.md`
