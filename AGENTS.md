# linear-browser-extension agent contract

This repository owns the two LinearBits Chrome MV3 browser extensions under `extensions/`:

- `extensions/creators` (`@linearbits/extension-creators`)
- `extensions/leetcode` (`@linearbits/extension-leetcode`)

Linear Job owns Job Companion and the self-hosted AI Apply worker under `linear-job/browser`. The release workflow packages Job Companion from a pinned Linear Job revision.

## Shared source & cross-repo boundaries

- Run npm from the repository root using the pinned Node version in `.nvmrc` (`24.19.0`).
- `extensions/creators` resolves `@linearbits/recording-tools` from `../linear-bits/packages/recording-tools` (or `.sources/linear-bits/packages/recording-tools` via `npm run prepare:sources`, overridable via `LINEAR_BITS_ROOT` or `LINEARBITS_RECORDING_TOOLS_DIR`). Never copy `@linearbits/recording-tools` source files into this repository.
- `linear-bits/web` consumes `extensions/creators/dist/linearbits-capture-extension.zip` and `extensions/creators/scripts/customize-zip.mjs` via `web/scripts/sync-capture-extension.mjs`. Keep those script and artifact paths stable.
- After committing changes that affect `linear-bits`, update `linear-bits/.github/workspace-revisions.json` (e.g. via `make workspace-sync` in `../linear-bits`).

## Verification

- Run focused workspace tests during iteration (`npm run test:creators`, `npm run test:leetcode`).
- `make arch` (`npm run arch`) checks extension isolation, zero circular imports, doc links, and the shrink-only file-size ratchet (`scripts/check-arch.mjs`).
- Before handoff, run `npm run check && npm run build && npm test` (or `make check`). See [`docs/README.md`](docs/README.md) for the full documentation map.
- Preserve unrelated work and never commit `.env*` files, secrets, or built `dist/` folders.

## Cross-repo engineering standards

Follow the canonical [LinearBits cross-repo standards](https://github.com/LinearBits/.github/blob/main/standards/INDEX.md) (local sibling path: `../.github/standards/INDEX.md`).

- Before any non-trivial change or refactor (>1 file, core/shared code, public contract, DB schema, or dependency), read `LLM-PLAYBOOK.md` and write the pre-refactor Change Contract.
- Follow the matching `languages/*.md` guide, `ARCHITECTURE-AND-EXTENSIBILITY.md`, `LOGGING-ERRORS-AND-OBSERVABILITY.md`, and `CANONICAL-LIBRARIES.md`.
- Repo-specific rules in this file narrow or override org defaults only where explicitly stated. Never add unapproved libraries, bypass extension points, or drive-by rewrite unrelated files.
