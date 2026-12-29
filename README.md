# ![LinearBits Browser Extensions](docs/showcase/cover.svg)

**Draw on a page while your recording stays focused on the lesson.** Build Creators and Spatial Memory Rooms here. [Linear Job](https://github.com/LinearBits/linear-job) owns Job Companion and the AI Apply worker.

[**Download the extensions**](https://github.com/LinearBits/linear-browser-extension/releases/latest) · [Features](#features) · [Install in Chrome](#install-a-release) · [Build from source](#standalone-build) · [Documentation](#documentation) · [First contribution](#first-contribution)

[![License: AGPL-3.0-or-later](https://img.shields.io/badge/license-AGPL--3.0--or--later-blue)](LICENSE) [![Node.js 24.19.0](https://img.shields.io/badge/node-24.19.0-brightgreen)](.nvmrc)

<a href="https://github.com/LinearBits/linear-browser-extension/releases/latest">
  <picture>
    <source media="(max-width: 600px)" srcset="docs/showcase/narrow.png">
    <img src="docs/showcase/creators.png" alt="Creators settings with recording instructions, window layout and shortcut navigation in a clean Chrome profile" width="100%">
  </picture>
</a>

Each extension solves one problem in the browser. Creators keeps drawing tools and a script out of your recording. Job Companion saves job postings and helps with application forms. Spatial Memory Rooms shows a visual cue for the pattern behind a LeetCode problem.

They are the browser side of [LinearBits](https://linearbits.com). Creators works without an account. Job Companion pairs with a Linear Jobs account. The LeetCode extension links to rooms on the LinearBits site.

## Features

- <img src="docs/showcase/pen.svg" width="22" height="22" alt=""> **[Creators](extensions/creators/README.md).** Annotate a website, highlight a detail or read a script while recording the page window.
- <img src="docs/showcase/briefcase.svg" width="22" height="22" alt=""> **[Job Companion](https://github.com/LinearBits/linear-job/blob/main/browser/extensions/job-companion/README.md).** Capture a role, review its source, save it to the pipeline and preview form answers.
- <img src="docs/showcase/map.svg" width="22" height="22" alt=""> **[Spatial Memory Rooms](extensions/leetcode/README.md).** Open a pattern cue on a LeetCode problem without leaving the page.
- <img src="docs/showcase/shield.svg" width="22" height="22" alt=""> **[Self-hosted worker](https://github.com/LinearBits/linear-job/blob/main/browser/services/ai-apply-worker/README.md).** Run the optional AI Apply worker for one paired account in a dedicated Chromium profile.

<a href="docs/showcase/workflow.svg">
  <picture>
    <source media="(max-width: 600px)" srcset="docs/showcase/steps.svg">
    <img src="docs/showcase/workflow.svg" alt="Open the dock → Mark the page → Read the script" width="100%">
  </picture>
</a>

<details>
<summary><strong>Recording and presentation</strong></summary>

- Use the drawing dock, a separate window, for pen strokes, highlights, arrows, spotlight, zoom and blur. Clear annotations or switch back to page interaction.
- Set a recording layout, review shortcuts and keep a floating teleprompter separate from the captured window.
- Record a window from the prompter, follow your voice through the script and flag retakes.

![Creators keeps keyboard and window settings together so the drawing tools and script can stay outside the recorded window.](docs/showcase/keys.png)

</details>

<details>
<summary><strong>Job tracking, forms and optional automation</strong></summary>

- Read job postings and LinkedIn hiring posts. Review credibility evidence and résumé match, save notes and leads, set follow-ups and update pipeline stages.
- See when a job is already in your pipeline, even when you saved it from another website.
- Choose how much happens on its own. **Manual** is the default. **Ask me** offers to add the jobs you open. **Automatic** adds them and lets you undo.
- Preview each form field before autofill, then undo if needed. Autofill never submits a form.
- Turn on [AI Apply](https://github.com/LinearBits/linear-job/blob/main/browser/extensions/job-companion/README.md#ai-apply-runner-opt-in) to submit applications you queued. It is off by default and never runs on job boards.

</details>

<details>
<summary><strong>Algorithm practice</strong></summary>

- Map a supported problem to its room using the [catalog](extensions/leetcode/src/roomCatalog.js). Read the visual cue and identify the invariant before coding.
- The [drawer](extensions/leetcode/src/roomOverlay.js) manages keyboard focus and the content script follows navigation between problems.

</details>

## Install a release

You need Google Chrome. Job Companion is also in the [Chrome Web Store](https://chromewebstore.google.com/detail/linear-job-companion/lcjpmhejmdalhfmnomhkiaknlhdahfig), which updates it for you.

1. [Download the Chrome packages and checksums](https://github.com/LinearBits/linear-browser-extension/releases/tag/release/2026-12-15-oss).
2. Extract the ZIP for the extension you want into a folder you will keep.
3. Open `chrome://extensions` and turn on **Developer mode**.
4. Choose **Load unpacked** and select the folder that contains `manifest.json`. The extension appears in the list.

This release predates the current source versions:

| Extension | Release ZIP | Version in the ZIP | Version from source | Only in the source build |
| --- | --- | --- | --- | --- |
| Creators | `linearbits-capture-tools-1.0.5.zip` | 1.0.5 | 1.1.0 | Speaking from points in the prompter, a dock on any screen edge, reworked settings page and window styling. A take clock that writes chapters, links and a description, a Studio menu with a camera bubble, live captions, cards and pop-ups, and a command search |
| Job Companion | `linear-job-chrome-v0.8.4.zip` | 0.8.4 | 0.11.1 | A new look with a bottom bar, a Tools tab (history, later list, numbers, snippets, pay converter, sprint, backup), each posting in brief with what to check, tidier job boards, and all of 0.10.0: a Home view with 97 job sites you can reorder, one search for all of them, must-haves, comparing and skipping, Ask me and Automatic modes, matching a job across websites, résumé upload, **Fill login** and the **In progress** stage |
| Spatial Memory Rooms | `linearbits-leetcode-1.0.1.zip` | 1.0.1 | 1.0.2 | Toolbar popup, pattern picker and a control that moves the button to the other side |

Build Creators and Spatial Memory Rooms with the [local setup](#standalone-build). For Job Companion, use the [Linear Job browser package](https://github.com/LinearBits/linear-job/tree/main/browser).

| Creators | Job Companion |
| --- | --- |
| <img src="docs/creators-settings.png" width="320" alt="Creators recording layout and keyboard shortcut settings"> | <img src="docs/job-companion.png" width="320" alt="Job Companion before pairing or opening a job posting"> |

The screenshots show the packaged extensions in a fresh Chrome profile. Job Companion requires pairing before account features become available.

**First steps.** For Creators, open a web page and select the toolbar icon. For Job Companion, [pair it](https://github.com/LinearBits/linear-job/blob/main/browser/extensions/job-companion/README.md#install-pair-update-and-remove) with your account. For Spatial Memory Rooms, open a LeetCode problem.

**Update.** Chrome does not update an unpacked extension. Replace the folder's contents with the new version, then select the reload icon in `chrome://extensions`.

**Remove.** Select **Remove** in `chrome://extensions`. In Job Companion, first use **Disconnect and erase local data** in its settings. The source version also revokes the connection. With release 0.8.4, revoke it in Linear Jobs under **AI Apply → Setup**.

## Permissions and data

| | Creators | Job Companion | Spatial Memory Rooms |
| --- | --- | --- | --- |
| Works on | Any `http` or `https` page | Any job page you open it on. It recognizes 22 hiring systems and 7 job boards by name | LeetCode problem pages |
| Site access at install | All `http` and `https` sites, for the page bridge | LinearBits only. Other sites are optional and requested when a feature needs them | LeetCode |
| Other permissions | `storage`, `scripting`, `system.display`, `contextMenus` | `activeTab`, `alarms`, `contextMenus`, `favicon`, `notifications`, `omnibox`, `scripting`, `sidePanel`, `storage`, `tabs` | None |
| Keeps in the browser | Scripts, notes and settings | Settings, encrypted token, offline queue, notes and recent jobs | Nothing |
| Sends to a server | Nothing on its own. If you connect a creator studio, that studio's page can read your scripts and receives your note changes. **Follow voice** uses Chrome's speech recognition, which may send audio to a speech service | To the Linear Jobs server you paired with: postings you look up, score or save, your notes, tags and answers, résumés you upload, and AI Apply progress. [Reliability counts](https://github.com/LinearBits/linear-job/blob/main/browser/extensions/job-companion/README.md#data) only if you turn them on | Nothing |
| Details | [Permissions](extensions/creators/README.md#permissions), [data](extensions/creators/README.md#data) | [Permissions](https://github.com/LinearBits/linear-job/blob/main/browser/extensions/job-companion/README.md#permissions), [data](https://github.com/LinearBits/linear-job/blob/main/browser/extensions/job-companion/README.md#data) | [Permissions and data](extensions/leetcode/README.md#permissions-and-data) |

## How it works

```mermaid
flowchart LR
  subgraph chrome["Your Chrome"]
    creators["Creators<br/>dock and prompter windows"]
    companion["Job Companion<br/>popup and side panel"]
    rooms["Spatial Memory Rooms<br/>drawer"]
    page["Web page"]
  end
  worker["AI Apply worker<br/>private Chromium"]
  api["Linear Jobs API"]
  creators -- "drawing commands" --> page
  companion -- "reads a posting, fills a form" --> page
  rooms -- "shows a cue" --> page
  companion -- "HTTPS, your token" --> api
  worker -- "HTTPS, its token" --> api
  companion -. "runner source code" .-> worker
```

All three are Manifest V3 extensions, the current Chrome format. A content script or a function injected on request works inside the page. Creators and Job Companion also have a service worker, a background script that Chrome starts when it is needed.

Job Companion keeps its token and offline queue in that service worker. A web page can never read them. The self-hosted worker loads the same AI Apply source files as Job Companion, so both follow the same rules. [Architecture](docs/ARCHITECTURE.md) covers message flow, pairing and trust boundaries.

## Standalone build

Use Node.js `24.19.0`, `tar` and `zip`. `npm run package` also needs `unzip`. A clean checkout needs no host access or GitHub token. The release workflow also fetches the pinned Linear Job browser package for Job Companion.

```bash
git clone https://github.com/LinearBits/linear-browser-extension.git
cd linear-browser-extension
npm run prepare:sources
npm ci
npm run check
npm run build
npm test
```

`prepare:sources` fetches the shared drawing source that Creators compiles, and verifies it against [the release pins](scripts/source-revisions.json). It uses an adjacent `../linear-bits` checkout when you have one. [Development](docs/DEVELOPMENT.md#shared-recording-tools-source) covers mirrors, offline builds and the variables that change the source.

Then load the folder you need with **Load unpacked**:

| Extension | Folder |
| --- | --- |
| Creators | `extensions/creators/dist/` |
| Spatial Memory Rooms | `extensions/leetcode/src/` |

## Commands

Run these at the repository root with Node.js `24.19.0` (`.nvmrc`).

| Command | What it does |
| --- | --- |
| `npm ci` | Installs the locked dependencies |
| `npm run check` | Architecture, document and type checks |
| `npm test` | Unit tests for the scripts, both local extensions |
| `npm run build` | Builds Creators and LeetCode |
| `npm run package` | Builds the local Creators and LeetCode ZIPs |
| `npm run build:creators`, `npm run test:creators` | One package. Replace `creators` with `leetcode` |
| `make help` | Lists the make targets |

Browser tests, build variables and packaging are in [Development](docs/DEVELOPMENT.md). The worker's environment variables are in the [worker guide](https://github.com/LinearBits/linear-job/blob/main/browser/services/ai-apply-worker/README.md#configuration).

## Packages

| Path | Package | Contents |
| --- | --- | --- |
| [`extensions/creators/`](extensions/creators/) | `@linearbits/extension-creators` | Drawing dock, page overlay and floating teleprompter |
| [`extensions/leetcode/`](extensions/leetcode/) | `@linearbits/extension-leetcode` | Room catalog and drawer for LeetCode |
| [`scripts/`](scripts/) | | Architecture gate, source preparation and notices |
| [`docs/`](docs/) | | Architecture, development guide and images |

### Work with linear-bits

Keep both checkouts in one folder to change the drawing layer and Creators together.

```text
linearbits/
├── linear-browser-extension/    This repository
└── linear-bits/                 Provides packages/recording-tools/
```

The LinearBits web app offers the Creators ZIP as a download. In `linear-bits`, `npm --prefix web run sync:capture-extension` copies it from this checkout. Its image build uses the commit in [`workspace-revisions.json`](https://github.com/LinearBits/linear-bits/blob/main/.github/workspace-revisions.json).

## Documentation

| Guide | Read it to |
| --- | --- |
| [Creators](extensions/creators/README.md) | Record, set shortcuts and arrange windows |
| [Job Companion](https://github.com/LinearBits/linear-job/blob/main/browser/extensions/job-companion/README.md) | Pair, save jobs, autofill and use AI Apply |
| [Spatial Memory Rooms](extensions/leetcode/README.md) | See how problems map to rooms |
| [AI Apply worker](https://github.com/LinearBits/linear-job/blob/main/browser/services/ai-apply-worker/README.md) | Test, connect and operate the worker |
| [Architecture](docs/ARCHITECTURE.md) | Understand components, boundaries and contracts |
| [Development](docs/DEVELOPMENT.md) | Set up, test, debug, package and release |
| [Job Companion API](https://github.com/LinearBits/linear-job/blob/main/browser/extensions/job-companion/API.md) | Implement or change the server contract |
| [All documents](docs/README.md) | Find store submission, legal and project documents |

## Troubleshooting

| Symptom | Cause | Fix |
| --- | --- | --- |
| Chrome says the manifest is missing | The ZIP or a parent folder was selected | Extract the ZIP and select the folder that contains `manifest.json` |
| The extension does nothing in an open tab | The tab loaded before the extension | Refresh the tab |
| Job Companion asks you to connect | It is not paired, or the connection expired | [Pair it](https://github.com/LinearBits/linear-job/blob/main/browser/extensions/job-companion/README.md#install-pair-update-and-remove) again |
| A feature in a guide is missing | You installed the release, which is older | [Build from source](#standalone-build) |
| `Unable to locate @linearbits/recording-tools` | The shared source is missing | Run `npm run prepare:sources` |
| `linear-browser-extension needs Node 24.19.0` | Another Node.js version is active | Run `nvm install`, then `nvm use` |

Each package guide has its own list. [Development](docs/DEVELOPMENT.md#troubleshooting) covers builds and checks.

## First contribution

Pick one problem in the [room catalog](extensions/leetcode/src/roomCatalog.js) and check that the pattern matches the reasoning you would teach. A correction needs only the slug, expected pattern and explanation. After [installing dependencies](#commands), run the extension’s tests.

```sh
npm run test:leetcode
```

[Contributing](CONTRIBUTING.md) · [Open an issue](https://github.com/LinearBits/linear-browser-extension/issues/new/choose) · [Discussions](https://github.com/LinearBits/linear-browser-extension/discussions) · [Support](SUPPORT.md) · [Code of conduct](CODE_OF_CONDUCT.md) · [Security](SECURITY.md) · [License map](LICENSE-MAP.md)

Created by **Ahmed Abdelmaaboud**. [GNU AGPL-3.0-or-later](LICENSE) with [Section 7 attribution terms](NOTICE). See [Attributions](ATTRIBUTIONS.md).

## License & attribution

Copyright © 2026 Ahmed Abdelmaaboud. Linear Bits LLC operates LinearBits. Licensed under [GNU AGPL-3.0-or-later](LICENSE) with [Section 7 attribution and trademark terms](NOTICE). See [ATTRIBUTIONS.md](ATTRIBUTIONS.md) for third-party open-source notices, the [license map](LICENSE-MAP.md), the [trademark policy](TRADEMARKS.md) (rebrand a modified extension before publishing it), [commercial licensing](COMMERCIAL-LICENSE.md), and the [contributor agreement](CLA.md).
