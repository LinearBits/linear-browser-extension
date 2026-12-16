# ![LinearBits Browser Extensions](docs/showcase/cover.svg)

**Draw on a page while your recording stays focused on the lesson.** With Creators installed, open the dock, highlight a line and keep the teleprompter in its own window.

[**Download the extensions**](https://github.com/LinearBits/linear-browser-extension/releases/latest) · [Features](#features) · [First contribution](#first-contribution) · [Install in Chrome](#install-a-release)

<a href="https://github.com/LinearBits/linear-browser-extension/releases/latest">
  <picture>
    <source media="(max-width: 600px)" srcset="docs/showcase/narrow.png">
    <img src="docs/showcase/creators.png" alt="Creators settings with recording instructions, window layout and shortcut navigation in a clean Chrome profile" width="100%">
  </picture>
</a>

## Features

- <img src="docs/showcase/pen.svg" width="22" height="22" alt=""> **Creators.** Annotate a website, highlight a detail or read a script while recording the page window.
- <img src="docs/showcase/briefcase.svg" width="22" height="22" alt=""> **Job Companion.** Capture a role, review its source, save it to the pipeline and preview form answers.
- <img src="docs/showcase/map.svg" width="22" height="22" alt=""> **Spatial Memory Rooms.** Open a pattern cue on a supported LeetCode problem without leaving the page.
- <img src="docs/showcase/shield.svg" width="22" height="22" alt=""> **Self-hosted worker.** Run the optional AI Apply worker for one paired account in a dedicated Chromium profile.

<a href="docs/showcase/workflow.svg">
  <picture>
    <source media="(max-width: 600px)" srcset="docs/showcase/steps.svg">
    <img src="docs/showcase/workflow.svg" alt="Open the dock → Mark the page → Read the script" width="100%">
  </picture>
</a>

<details>
<summary><strong>Recording and presentation</strong></summary>

- Use the off-page drawing dock for pen strokes, highlights, arrows, spotlight, zoom and blur. Clear annotations or switch back to page interaction.
- Set a recording layout, review shortcuts and keep a floating Picture-in-Picture teleprompter separate from the captured window.
- Use the [Creators guide](extensions/creators/README.md) for setup and the shared recording-tools source for the overlay.

</details>

<details>
<summary><strong>Job tracking, forms and optional automation</strong></summary>

- Extract supported job listings and hiring posts. Review credibility evidence, save notes and leads, set follow-ups and update pipeline stages.
- Choose a résumé, review vault-backed answers and preview form fills. Pair with Linear Jobs to use account features in the popup or side panel.
- The [companion guide](extensions/job-companion/README.md) covers browser permissions, local edits and opt-in automation. The [worker guide](services/ai-apply-worker/README.md) explains isolation and the synthetic browser test.

</details>

<details>
<summary><strong>Algorithm practice</strong></summary>

- Map a supported problem to its room using the [catalog](extensions/leetcode/src/roomCatalog.js). Read the visual cue and identify the invariant before coding.
- The [drawer](extensions/leetcode/src/roomOverlay.js) manages keyboard focus and the content script follows navigation between problems.

</details>

<details>
<summary><strong>See recording shortcuts</strong></summary>

Creators keeps [keyboard and window settings](extensions/creators/README.md) together so the drawing tools and script can stay outside the recorded window.

![Creators keeps keyboard and window settings together so the drawing tools and script can stay outside the recorded window.](docs/showcase/keys.png)

</details>

## First contribution

Pick one problem in the [room catalog](extensions/leetcode/src/roomCatalog.js) and check that the pattern matches the reasoning you would teach. A correction needs only the slug, expected pattern and explanation. After [installing dependencies](#commands), run the extension’s tests.

```sh
npm run test:leetcode
```

[Contributing](CONTRIBUTING.md) · [Open an issue](https://github.com/LinearBits/linear-browser-extension/issues/new/choose) · [Discussions](https://github.com/LinearBits/linear-browser-extension/discussions) · [Support](SUPPORT.md) · [Code of conduct](CODE_OF_CONDUCT.md) · [Security](SECURITY.md) · [License map](LICENSE-MAP.md)

<details>
<summary><strong>Setup help</strong></summary>

If Chrome cannot load the extension, select the extracted directory containing `manifest.json`. If Job Companion is unpaired, follow its [connection instructions](extensions/job-companion/README.md) before using account features.

</details>

Created by **Ahmed Abdelmaaboud**. [GNU AGPL-3.0-or-later](LICENSE) with [Section 7 attribution terms](NOTICE). See [Attributions](ATTRIBUTIONS.md).

## Packages

| Path | Package | Description |
| --- | --- | --- |
| `extensions/creators/` | `@linearbits/extension-creators` | LinearBits Creators — off-page drawing controls, screen annotation overlay, and floating Picture-in-Picture teleprompter |
| `extensions/job-companion/` | `@linearbits/extension-job-companion` | Linear Job Companion — job extraction, vault autofill, tracking, and shared AI Apply runner routines |
| `extensions/leetcode/` | `@linearbits/extension-leetcode` | LinearBits Spatial Memory Rooms for LeetCode — pattern-matched room overlays on problem pages |
| `services/ai-apply-worker/` | `@linearbits/ai-apply-worker` | Opt-in, single-account Playwright worker that loads Job Companion's AI Apply runner into a private Chromium profile |

## Install a release

[Download the Chrome packages and checksums](https://github.com/LinearBits/linear-browser-extension/releases/tag/release/2026-12-15-oss). Extract the ZIP for the extension you want. In `chrome://extensions`, turn on **Developer mode**, choose **Load unpacked** and select the folder containing `manifest.json`.

| Creators 1.0.5 | Job Companion 0.8.4 |
| --- | --- |
| <img src="docs/creators-settings.png" width="320" alt="Creators recording layout and keyboard shortcut settings"> | <img src="docs/job-companion.png" width="320" alt="Job Companion before pairing or opening a job posting"> |

The screenshots show the packaged extensions in a fresh Chrome profile. Job Companion requires pairing before account features become available.


## Sibling checkouts & shared sources

`extensions/creators` compiles the shared screen-annotation overlay (`@linearbits/recording-tools`) from the sibling `../linear-bits/packages/recording-tools` checkout (or `.sources/linear-bits/packages/recording-tools` when built standalone).

```text
linearbits/
├── linear-browser-extension/           This repository
│   ├── extensions/creators/
│   ├── extensions/job-companion/
│   ├── extensions/leetcode/
│   └── services/ai-apply-worker/
└── linear-bits/                 Provides packages/recording-tools/ and consumes Creators + Job Companion
```

### Standalone build

Use Node `24.19.0` and `tar`. A clean checkout needs no host access or GitHub token.

```bash
npm run prepare:sources
npm ci
npm run check
npm run build
npm test
```

`prepare:sources` downloads the [recording tools source archive](https://github.com/LinearBits/linear-browser-extension/releases/download/release%2F2026-12-15-oss/linearbits-recording-tools-7a1a48818ff4.tar.gz), checks its SHA-256 before extraction, then verifies both source objects against [the release pins](scripts/source-revisions.json). The cache lives in `.sources/linear-bits/`. To build offline with dependencies already available, point `LINEARBITS_SOURCE_ARCHIVE` at the downloaded file.

For development, an adjacent `../linear-bits` checkout takes precedence. You can set `LINEAR_BITS_ROOT` or `LINEARBITS_RECORDING_TOOLS_DIR` to use a local source tree. For a Git mirror, set `LINEARBITS_SOURCE_REMOTE`. The optional `LINEARBITS_SOURCE_TOKEN` applies only to the configured upstream host repository. The Git path checks out the pinned revision.

## Commands

Use Node `24.19.0` (`.nvmrc`).

```bash
npm ci                    # install locked workspace dependencies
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

- **Creators download ZIP**: `linear-bits/web` syncs its `/downloads/linearbits-capture-extension.zip` archive from `../linear-browser-extension/extensions/creators` via `npm --prefix web run sync:capture-extension` (and Docker stages `.release-deps/linear-browser-extension`).
- **Self-hosted worker** — The [operator guide](services/ai-apply-worker/README.md) covers running the worker with this repository’s Job Companion source. Use the local browser test for a synthetic employer and account.
- **Workspace integration** — Keep this checkout beside the host as `../linear-browser-extension`. Operators can pin the reviewed revision in the host’s `.github/workspace-revisions.json`.

## License & attribution

Copyright © 2026 Ahmed Abdelmaaboud. Linear Bits LLC operates LinearBits. Licensed under [GNU AGPL-3.0-or-later](LICENSE) with [Section 7 attribution and trademark terms](NOTICE). See [ATTRIBUTIONS.md](ATTRIBUTIONS.md) for third-party open-source notices, the [license map](LICENSE-MAP.md), the [trademark policy](TRADEMARKS.md) (rebrand a modified extension before publishing it), [commercial licensing](COMMERCIAL-LICENSE.md), and the [contributor agreement](CLA.md).
