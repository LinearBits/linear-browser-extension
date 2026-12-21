# Contributing to LinearBits Browser Extensions

A wrong LeetCode room, an unclear message or a job site that reads badly is a good first contribution. Open an issue before a large change so we can agree on the approach.

## Prerequisites

- Node.js `24.19.0` (see [`.nvmrc`](.nvmrc))
- For Creators, the `@linearbits/recording-tools` source: a sibling `../linear-bits` checkout, or the pinned copy that `npm run prepare:sources` downloads

[Development](docs/DEVELOPMENT.md) covers other tools, package loops, debugging and troubleshooting. [Architecture](docs/ARCHITECTURE.md) explains the boundaries that the checks enforce.

## Local workflow

```bash
npm run prepare:sources
npm ci
npm run check
npm run build
npm test
```

While you work, run only the package you changed:

| Package | Command | Guide |
| --- | --- | --- |
| Creators | `npm run typecheck:creators && npm run test:creators` | [Creators](extensions/creators/README.md) |
| Job Companion | `npm run check:job-companion && npm run test:job-companion` | [Job Companion](extensions/job-companion/README.md) |
| LeetCode | `npm run typecheck:leetcode && npm run test:leetcode` | [LeetCode](extensions/leetcode/README.md) |
| AI Apply worker | `npm run test:worker` | [Worker](services/ai-apply-worker/README.md) |

## Before you open a pull request

- Add or update a test for changed behavior.
- Update the guide when you change a command, permission, stored value, environment variable or supported site.
- Explain any new permission. Update the package's permission table and its store submission notes too.
- Keep [API.md](extensions/job-companion/API.md) and [BRIDGE.md](extensions/job-companion/BRIDGE.md) in step with changes to the Jobs contract.
- Use invented names, companies and accounts in tests, issues and screenshots.
- Leave out `.env` files, secrets and built `dist/` folders.

## Contributor agreement

Before your first pull request can merge, you sign the [LinearBits Contributor Assignment Agreement](CLA.md) using the acceptance instructions in the agreement. It assigns the copyright in your contribution to LinearBits and grants you back a license to use your own work. LinearBits can then keep the project open source and also offer it under commercial terms. If you contribute for an employer, make sure you are allowed to sign for it.

If no bot responds, follow the **How to accept** section of [CLA.md](CLA.md) and link to your acceptance comment or arrange a paper signature as described there. Maintainers verify the agreement before merging a contribution.

Mark anything you did not write yourself with its source and license. Do not submit material you do not have the right to contribute.

## Conduct and security

Everyone participating follows the [Code of Conduct](CODE_OF_CONDUCT.md). Report security issues via [SECURITY.md](SECURITY.md).

## Review and merge

Open a focused pull request against `main`. Use a title that will make sense in the commit history. Link the issue, explain the trade-offs and include the checks you ran, their results and any gaps.

- A [code owner](.github/CODEOWNERS) reviews the change. A new change to the diff dismisses stale approvals.
- Resolve review conversations before merging. If an administrator is the only eligible reviewer and wrote the change, they can use the review exception on the pull request and record the reason there.
- Squash the pull request into one commit. GitHub removes the merged branch in this repository. Direct pushes, force pushes and deletion of the default branch are blocked.
- Treat `v*` and `release/*` tags as permanent. Publish a new version to correct a release.

See [Support](SUPPORT.md) for questions, the [code of conduct](CODE_OF_CONDUCT.md) for participation standards and the [security policy](SECURITY.md) for confidential reports.
