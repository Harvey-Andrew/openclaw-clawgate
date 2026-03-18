# Contributing

OpenClaw Clawgate is an experimental repository. Contributions should keep the codebase easy to review, easy to run locally, and explicit about security tradeoffs.

## Development Setup

```bash
npm install
npm start
openclaw browser start
npm run bridge
```

Useful commands:

- `npm run check`: syntax-level smoke checks
- `npm run verify:success`: maintainer smoke test that waits for a successful OpenClaw-only verification flow
- `npm run admin -- pending`: inspect pending enrollment requests
- `npm run admin -- approve <deviceId>`: approve a local device

## Contribution Priorities

Good contributions for this repository usually fall into one of these categories:

- improving verifier or enrollment flow clarity
- strengthening the OpenClaw-only bridge path
- tightening security boundaries without pretending to solve impossible ones
- improving documentation, naming, and developer ergonomics
- refining the UI while keeping the current minimal tech direction

## Rules For Changes

- Keep the project honest about its threat model. Do not market experimental behavior as production-grade security.
- Do not reintroduce a generic localhost signing endpoint as the default path.
- Keep development-only routes and demo helpers opt-in.
- Do not commit runtime registry files, pending approvals, device keys, or other generated local state.
- If a change affects signing, enrollment, challenge shape, or browser injection, update the relevant documentation in `README.md` and `SECURITY.md`.

## Before Opening A Pull Request

- Run `npm run check`
- Test the flow you changed
- Keep diffs focused and reviewable
- Document any new environment variables or operator steps
- Note security assumptions and known limitations in the PR description

## Reporting Security Issues

Do not open a public issue for a suspected vulnerability that could affect downstream users. Follow the guidance in `SECURITY.md`.

## Licensing

By contributing, you agree that your contributions will be licensed under the repository's MIT license.
