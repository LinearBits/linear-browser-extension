# linear-browser-extension agent contract

This repository owns the three LinearBits Chrome MV3 browser extensions under `extensions/`:

- `extensions/creators` (`@linearbits/extension-creators`)
- `extensions/job-companion` (`@linearbits/extension-job-companion`)
- `extensions/leetcode` (`@linearbits/extension-leetcode`)

It also owns the self-hosted AI Apply worker, `services/ai-apply-worker` (`@linearbits/ai-apply-worker`).

## Shared source & cross-repo boundaries

- Run npm from the repository root using the pinned Node version in `.nvmrc` (`24.19.0`).
- `extensions/creators` resolves `@linearbits/recording-tools` from `../linear-bits/packages/recording-tools` (or `.sources/linear-bits/packages/recording-tools` via `npm run prepare:sources`, overridable via `LINEAR_BITS_ROOT` or `LINEARBITS_RECORDING_TOOLS_DIR`). Never copy `@linearbits/recording-tools` source files into this repository.
- `linear-bits/web` consumes `extensions/creators/dist/linearbits-capture-extension.zip` and `extensions/creators/scripts/customize-zip.mjs` via `web/scripts/sync-capture-extension.mjs`. Keep those script and artifact paths stable.
- `services/ai-apply-worker` consumes `ai-apply.js`, `ai-apply-page.js`, `fill.js`, and their local `./*.js` imports directly from `extensions/job-companion/` (or from `.release-deps/linear-browser-extension/extensions/job-companion/` in a staged Railway upload). Keep those entrypoints self-contained.
- `services/ai-apply-worker` is not an npm workspace: it keeps its own `package-lock.json` (Playwright) because its directory is uploaded on its own.
- After committing changes that affect `linear-bits`, update `linear-bits/.github/workspace-revisions.json` (e.g. via `make workspace-sync` in `../linear-bits`).

## Verification

- Run focused workspace tests during iteration (`npm run test:creators`, `npm run test:job-companion`, `npm run test:leetcode`, `npm run test:worker`).
- `make arch` (`npm run arch`) checks extension isolation, zero circular imports, doc links, and the shrink-only file-size ratchet (`scripts/check-arch.mjs`).
- `make test-worker-browser` installs the worker's Playwright Chromium and runs its real-browser flow (requires `openssl`).
- Before handoff, run `npm run check && npm run build && npm test` (or `make check`). See [`docs/README.md`](docs/README.md) for the full documentation map.
- Preserve unrelated work and never commit `.env*` files, secrets, or built `dist/` folders.
