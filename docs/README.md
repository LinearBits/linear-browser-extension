# Documentation Index — `linear-browser-extension`

Canonical documentation map for the three Chrome MV3 extensions and the self-hosted AI Apply worker.

## Core Guides

| Concern | Document |
| --- | --- |
| Repository overview & installation | [README.md](../README.md) |
| Agent & cross-repo contract | [AGENTS.md](../AGENTS.md) |
| Contributing guidelines | [CONTRIBUTING.md](../CONTRIBUTING.md) |
| License mapping | [LICENSE-MAP.md](../LICENSE-MAP.md) |
| Security policy | [SECURITY.md](../SECURITY.md) |

## Package & Extension Docs

| Package | Guide |
| --- | --- |
| Creators extension (`@linearbits/extension-creators`) | [extensions/creators/README.md](../extensions/creators/README.md) |
| Job Companion extension (`@linearbits/extension-job-companion`) | [extensions/job-companion/README.md](../extensions/job-companion/README.md) · [API.md](../extensions/job-companion/API.md) |
| LeetCode extension (`@linearbits/extension-leetcode`) | [extensions/leetcode/README.md](../extensions/leetcode/README.md) |
| Self-hosted AI Apply worker (`@linearbits/ai-apply-worker`) | [services/ai-apply-worker/README.md](../services/ai-apply-worker/README.md) |

## Verification Commands

Run `make help` from the repository root for all targets:

- `make arch` — extension isolation, cycle detection, doc links, and file-size ratchet (`scripts/check-arch.mjs`)
- `make check` — architecture gate, Job Companion validation, TypeScript checks, and worker unit tests
- `make test` — full test suite across scripts, all three extensions, and worker
- `make build` / `make package` — build and package extension artifacts

## Visual Assets

- `docs/showcase/` — repository showcase illustrations and screenshots
- `docs/creators-settings.png`, `docs/job-companion.png` — product UI captures
