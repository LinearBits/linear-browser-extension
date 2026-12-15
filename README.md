# LinearBits Browser Extensions (`linear-browser-extension`)

> **License:** [GNU AGPL-3.0-or-later](LICENSE) with [Section 7 attribution terms](NOTICE) — see [ATTRIBUTIONS.md](ATTRIBUTIONS.md)

Standalone repository for the LinearBits Chrome Manifest V3 browser extensions and the self-hosted AI Apply worker that runs Job Companion's runner:

| Path | Package | Description |
| --- | --- | --- |
| `extensions/creators/` | `@linearbits/extension-creators` | LinearBits Creators — off-page drawing controls, screen annotation overlay, and floating Picture-in-Picture teleprompter |
| `extensions/job-companion/` | `@linearbits/extension-job-companion` | Linear Job Companion — job extraction, vault autofill, tracking, and shared AI Apply runner routines |
| `extensions/leetcode/` | `@linearbits/extension-leetcode` | LinearBits Spatial Memory Rooms for LeetCode — pattern-matched room overlays on problem pages |
| `services/ai-apply-worker/` | `@linearbits/ai-apply-worker` | Opt-in, single-account Playwright worker that loads Job Companion's AI Apply runner into a private Chromium profile |

Created by **Ahmed Abdelmaaboud**.

## Sibling checkouts & shared sources

`extensions/creators` compiles the shared screen-annotation overlay (`@linearbits/recording-tools`) from the sibling `../linear-bits-oss/packages/recording-tools` checkout (or `.sources/linear-bits/packages/recording-tools` when built standalone).

```text
linearbits/
├── linear-browser-extension-oss/           This repository
│   ├── extensions/creators/
│   ├── extensions/job-companion/
│   ├── extensions/leetcode/
│   └── services/ai-apply-worker/
└── linear-bits-oss/                 Provides packages/recording-tools/ and consumes Creators + Job Companion
```

To build standalone without a sibling `../linear-bits-oss` checkout:

```bash
npm run prepare:sources
```

`prepare:sources` performs a shallow sparse checkout from the host’s `main` branch into `.sources/linear-bits/`. Fresh and cached installs verify the Git object IDs of `packages/recording-tools` and `extensions/tsconfig.base.json` against `scripts/source-revisions.json`. For private mirrors, set `LINEARBITS_SOURCE_TOKEN` (and optionally `LINEARBITS_SOURCE_REMOTE`), or point directly to a local checkout with `LINEAR_BITS_ROOT` / `LINEARBITS_RECORDING_TOOLS_DIR`.

## Commands

Use Node `24.19.0` (`.nvmrc`).

```bash
npm install               # install workspace dependencies
npm run check             # Job Companion checks + Creators & LeetCode TypeScript checks
npm test                  # unit tests for all three extensions and the AI Apply worker
npm run build             # build Creators, Job Companion, and LeetCode extensions
npm run package           # build store-ready release ZIPs
```

Or per extension:

```bash
npm run build:creators && npm run test:creators
npm run check:job-companion && npm run test:job-companion && npm run build:job-companion
npm run typecheck:leetcode && npm run test:leetcode && npm run build:leetcode
npm run test:worker       # AI Apply worker configuration and account-isolation tests
make test-worker-browser  # installs the worker's Playwright Chromium, then runs its real-browser flow
```

The worker keeps its own `package-lock.json` (`npm ci --prefix services/ai-apply-worker`); it is not an npm workspace because its directory is uploaded to Railway on its own.

## Integration with `linear-bits`

- **Creators download ZIP**: `linear-bits/web` syncs its `/downloads/linearbits-capture-extension.zip` archive from `../linear-browser-extension-oss/extensions/creators` via `npm --prefix web run sync:capture-extension` (and Docker stages `.release-deps/linear-browser-extension`).
- **Self-hosted worker** — The [operator guide](https://github.com/LinearBits/linear-bits-oss/blob/main/docs/DEPLOYMENT.md#self-hosted-ai-apply-worker) covers running the worker with this repository’s Job Companion source. Use the local browser test for a synthetic employer and account.
- **Workspace integration** — Keep this checkout beside the host as `../linear-browser-extension-oss`. Operators can pin the reviewed revision in the host’s `.github/workspace-revisions.json`.

## License & attribution

Copyright © 2026 Ahmed Abdelmaaboud. Linear Bits LLC operates LinearBits. Licensed under [GNU AGPL-3.0-or-later](LICENSE) with [Section 7 attribution and trademark terms](NOTICE). See [ATTRIBUTIONS.md](ATTRIBUTIONS.md) for third-party open-source notices, the [license map](LICENSE-MAP.md), the [trademark policy](TRADEMARKS.md) (rebrand a modified extension before publishing it), [commercial licensing](COMMERCIAL-LICENSE.md), and the [contributor agreement](CLA.md).
