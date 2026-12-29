# Architecture

This repository holds the Creators and Spatial Memory Rooms Chrome extensions. Each has its own manifest, permissions and release version. Linear Job maintains the Job Companion and AI Apply worker source.

- [Terms](#terms)
- [Components](#components)
- [Creators](#creators)
- [Job Companion](#job-companion)
- [Spatial Memory Rooms](#spatial-memory-rooms)
- [Trust boundaries](#trust-boundaries)
- [Contracts with other repositories](#contracts-with-other-repositories)
- [Gates](#gates)

## Terms

| Term | Meaning |
| --- | --- |
| Manifest V3 (MV3) | The current Chrome extension format. `manifest.json` lists permissions and entry points |
| Service worker | The extension's background script. Chrome starts it for an event and stops it when idle, so lasting state goes to `chrome.storage` |
| Content script | A script Chrome runs inside a web page. It can read and change the page, but has its own JavaScript scope |
| Popup and side panel | Extension pages. The popup opens from the toolbar and closes when it loses focus. The side panel stays docked beside the page |
| Injected function | Code the service worker runs in a tab with `chrome.scripting.executeScript` |
| Pairing | Connecting an extension to one LinearBits account with a token that can be revoked |

## Components

```mermaid
flowchart TB
  subgraph repo["linear-browser-extension"]
    creators["extensions/creators"]
    leetcode["extensions/leetcode"]
  end
  tools["linear-bits<br/>packages/recording-tools"]
  web["linear-bits web app"]
  tools -- "compiled into" --> creators
  creators -- "ZIP download" --> web
  leetcode -- "links only" --> web
```

| Component | Built with | Network access by its own code | Account |
| --- | --- | --- | --- |
| Creators | React, Vite, TypeScript | None | None |
| Spatial Memory Rooms | Plain JavaScript and CSS | None | None |

The root `package.json` declares `extensions/*` as npm workspaces.

## Creators

Creators puts controls in separate Chrome windows, so a recording of the page window does not show them.

| Part | Runs in | Job |
| --- | --- | --- |
| `background.js` | Service worker | Tracks the dock and the recorded tab, routes messages, and handles shortcuts and the right-click menu |
| `content.js` | Top frame of each `http` or `https` page | Relays dock commands to the drawing layer and reports its state. It draws nothing |
| `tools.js` | The recorded page, on request | The drawing layer, for pages that do not mount one themselves |
| `dock.html` | Its own window | Tool controls. Connects to the service worker through the `capture-dock` port |
| `prompter.html` | Its own window or a Picture-in-Picture window | Script, playback and recording |

A command travels from the dock to the service worker, to `content.js`, and then into the page as a `linearbits:recording-tools-command` DOM event. State returns the same way. LinearBits pages mount the same drawing component, so the bridge talks to it directly instead of injecting a second copy.

The drawing component is `@linearbits/recording-tools`. It is compiled from [linear-bits](https://github.com/LinearBits/linear-bits/tree/main/packages/recording-tools) source and is never copied into this repository. [Development](DEVELOPMENT.md#shared-recording-tools-source) explains how it is found. The [Creators guide](../extensions/creators/README.md#architecture) covers window ownership, right-click actions and script exchange.

## Job Companion

The [release workflow](../.github/workflows/release.yml) checks out a pinned [Linear Job](https://github.com/LinearBits/linear-job) revision and packages its browser workspace alongside LeetCode. See the [extension guide](https://github.com/LinearBits/linear-job/blob/main/browser/extensions/job-companion/README.md) and [worker guide](https://github.com/LinearBits/linear-job/blob/main/browser/services/ai-apply-worker/README.md) for their architecture and controls.

## Spatial Memory Rooms

Three content scripts load on LeetCode pages: the problem catalog, the drawer and the controller. The controller reads the problem slug from the address, asks the catalog for the matching room and shows it on request. It has no service worker, no storage permission and no network requests. Links open the LinearBits site in a new tab. See the [LeetCode guide](../extensions/leetcode/README.md).

## Trust boundaries

| Boundary | Rule | Where |
| --- | --- | --- |
| Studio page to Creators | Only trusted origins can exchange scripts. The store build trusts LinearBits only | [`capture-origins.js`](../extensions/creators/public/capture-origins.js) |
| Downloaded source to the build | The archive's SHA-256 and the Git object IDs must match the committed pins | [`prepare-linear-bits.mjs`](../scripts/prepare-linear-bits.mjs) |

## Contracts with other repositories

| Repository | Direction | Contract |
| --- | --- | --- |
| [linear-bits](https://github.com/LinearBits/linear-bits) | Input | `packages/recording-tools` source and `extensions/tsconfig.base.json`. Standalone builds use the revision in [`source-revisions.json`](../scripts/source-revisions.json) |
| [linear-bits](https://github.com/LinearBits/linear-bits) | Output | Its web app publishes the Creators ZIP. [`sync-capture-extension.mjs`](https://github.com/LinearBits/linear-bits/blob/main/web/scripts/sync-capture-extension.mjs) reads `extensions/creators/dist/linearbits-capture-extension.zip` and `extensions/creators/scripts/customize-zip.mjs`, so keep both paths stable |
| [linear-bits](https://github.com/LinearBits/linear-bits) | Output | Its image build stages this repository at the commit in its [`workspace-revisions.json`](https://github.com/LinearBits/linear-bits/blob/main/.github/workspace-revisions.json) |
| [linear-bits](https://github.com/LinearBits/linear-bits) | Input | Two generated files: `scripts/vendor/pinned-source.mjs` and `extensions/creators/vendor/browser-media.js`. Change them there, not here |

## Gates

`npm run arch` runs [`scripts/check-arch.mjs`](../scripts/check-arch.mjs), which checks four things:

1. An extension never imports from another extension or from `services/`.
2. There are no circular static imports.
3. Local Markdown links resolve in `README.md`, `AGENTS.md`, `CONTRIBUTING.md` and `docs/`.
4. Production files stay at 600 lines or fewer. Files that were already larger have a ceiling in [`fileSizeRatchet.mjs`](../scripts/fileSizeRatchet.mjs) that can only go down.

Pull requests check architecture, scripts, type safety, tests and builds for both local extensions. Linear Job runs its own browser and worker tests, including the nightly hiring-site checks.
