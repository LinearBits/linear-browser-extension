# Architecture

This repository holds three Chrome extensions and one Node service. Each extension is a separate package with its own manifest, permissions and release version. They share repository tooling, not runtime code.

- [Terms](#terms)
- [Components](#components)
- [Creators](#creators)
- [Job Companion](#job-companion)
- [Spatial Memory Rooms](#spatial-memory-rooms)
- [Self-hosted AI Apply worker](#self-hosted-ai-apply-worker)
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
    companion["extensions/job-companion"]
    leetcode["extensions/leetcode"]
    worker["services/ai-apply-worker"]
  end
  tools["linear-bits<br/>packages/recording-tools"]
  rules["linear-job<br/>policy rules"]
  api["Linear Jobs API<br/>/api/extension/v1"]
  web["linear-bits web app"]
  tools -- "compiled into" --> creators
  rules -- "generated module" --> companion
  companion -- "runner modules" --> worker
  companion -- "HTTPS, bearer token" --> api
  worker -- "HTTPS, bearer token" --> api
  creators -- "ZIP download" --> web
  leetcode -- "links only" --> web
```

| Component | Built with | Network access by its own code | Account |
| --- | --- | --- | --- |
| Creators | React, Vite, TypeScript | None | None |
| Job Companion | JavaScript modules with no runtime dependencies | The paired Linear Jobs API | Required for saving, matching and autofill |
| Spatial Memory Rooms | Plain JavaScript and CSS | None | None |
| AI Apply worker | Node and Playwright Chromium | The Jobs API and employer sites, through its own proxy | One token |

The root `package.json` declares `extensions/*` as npm workspaces. The worker is not a workspace. It keeps its own lockfile because its directory is uploaded to a host on its own.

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

```mermaid
flowchart LR
  ui["popup.html<br/>popup and side panel"]
  sw["background.js<br/>service worker"]
  bridge["linearbits-bridge.js<br/>on the Jobs web app"]
  overlay["job-overlay.js, watcher.js<br/>on sites you allow"]
  page["Injected functions<br/>extract, fill, AI Apply"]
  store[("chrome.storage<br/>and IndexedDB")]
  api["Linear Jobs API"]
  ui -- "action messages" --> sw
  bridge -- "14 allowed commands" --> sw
  overlay -- "overlay and watcher actions" --> sw
  sw -- "executeScript" --> page
  sw --> store
  sw -- "bearer token" --> api
```

**One owner for state.** The service worker holds the token, the offline queue and every API call. The popup, the side panel, the on-page companion and the web app all send it messages. `popup.html` serves both the popup and the side panel.

**Service worker modules.** `background.js` builds small factories such as `createOutbox` and `createTelemetry` and hands each one its browser API, storage and network functions. Tests replace those dependencies. A packaged build bundles these modules into one file. The source folder loads without a build.

**Code inside a page.** Chrome serializes an injected function, so it cannot import modules. Each one lists its helpers in a `pageDeps` property, and [`page-deps.js`](../extensions/job-companion/page-deps.js) injects those first.

**Capture.** The service worker reads a posting's structured data (JSON-LD) first, then uses site-specific and general page rules for what is missing. It normalizes the address and asks the server whether the job is already tracked. The server can also match a job you saved from another website, by employer, title and place. When the match is uncertain, Companion asks whether it is the same job.

**Capture modes.** `manual` is the default and acts only on your click. `ask` and `automatic` check a job page after it has been in front of you for four seconds. `ask` offers to add it. `automatic` adds it and offers **Undo**. Both need optional access to `https` sites. They skip incognito tabs, Linear Jobs, sites you hid and tabs that AI Apply is using. The logic is in [`background-capture.js`](../extensions/job-companion/background-capture.js).

**Offline queue.** A save or edit that cannot reach the server is stored with an idempotency key and retried. If the same field changed in both places, the edit waits for your choice. [API.md](../extensions/job-companion/API.md#sync-conflicts-and-retries) defines the retry and conflict rules.

### Pairing with an account

```mermaid
sequenceDiagram
  participant Web as Jobs web app
  participant Bridge as linearbits-bridge.js
  participant SW as Service worker
  participant API as Linear Jobs API
  Web->>API: Request a pairing code
  API-->>Web: Single-use code, valid for 60 seconds
  Web->>Bridge: pair, after your click
  Bridge->>SW: pair, marked with the user gesture
  SW->>API: Redeem the code
  API-->>SW: Connection token
  SW->>API: Read the account summary
  SW->>SW: Open the extension's confirmation window
  Note over SW: You check the email and select Connect
  SW->>SW: Encrypt and store the token
  SW-->>Web: connectionChanged
```

The web page never receives the stored token and cannot answer the confirmation window. Pairing the same account again skips that window. A page cannot move the extension to another account without it. You can also paste a token in **Settings**.

The token is encrypted with a key that cannot be exported and that stays in IndexedDB. The service worker rotates the token before it expires and revokes it when you disconnect.

### AI Apply runner

The runner is off by default. A one-minute alarm asks the server for work. The runner handles one application at a time and claims at most two for each alarm. It opens the application in a background tab, fills it from the packet the server prepared, and submits it. It returns the tab to you when it meets a required answer it does not know, a CAPTCHA or a sign-in it cannot finish. It never automates job boards. [The Job Companion guide](../extensions/job-companion/README.md#ai-apply-runner-opt-in) describes the behavior.

## Spatial Memory Rooms

Three content scripts load on LeetCode pages: the problem catalog, the drawer and the controller. The controller reads the problem slug from the address, asks the catalog for the matching room and shows it on request. It has no service worker, no storage permission and no network requests. Links open the LinearBits site in a new tab. See the [LeetCode guide](../extensions/leetcode/README.md).

## Self-hosted AI Apply worker

The worker runs the same runner without your own Chrome window.

1. `worker.mjs` reads `ai-apply.js`, `ai-apply-page.js`, `fill.js` and the local modules they import from `extensions/job-companion`.
2. It writes them with [`extension-worker.js`](../services/ai-apply-worker/extension-worker.js) into a generated extension inside a private profile directory.
3. It starts a loopback proxy that refuses private network addresses, then launches Chromium with that extension and proxy.
4. Every five seconds it asks the generated extension to do one tick. The claim, fill, submit and finish steps are Job Companion's code.

A change to those runner modules therefore changes both products. Keep the three entry files free of imports from outside `extensions/job-companion`. The [worker guide](../services/ai-apply-worker/README.md#isolation-model) covers profile binding, token handling and the proxy.

## Trust boundaries

| Boundary | Rule | Where |
| --- | --- | --- |
| Web page to Job Companion | Only the Jobs web app's origin, in the top frame, can send bridge commands. Commands that act for you need a recent click | [`background-auth.js`](../extensions/job-companion/background-auth.js), [`background-surfaces.js`](../extensions/job-companion/background-surfaces.js) |
| Content script to service worker | Each kind of sender has its own list of allowed actions. Anything else is refused | [`background-auth.js`](../extensions/job-companion/background-auth.js) |
| Production build to development hosts | The Job Companion build removes development origins from site access and the bridge | [`scripts/build.mjs`](../extensions/job-companion/scripts/build.mjs) |
| Studio page to Creators | Only trusted origins can exchange scripts. The store build trusts LinearBits only | [`capture-origins.js`](../extensions/creators/public/capture-origins.js) |
| Worker to the network | Browser traffic passes through a proxy that blocks private and local addresses | [`egress-proxy.mjs`](../services/ai-apply-worker/egress-proxy.mjs) |
| Downloaded source to the build | The archive's SHA-256 and the Git object IDs must match the committed pins | [`prepare-linear-bits.mjs`](../scripts/prepare-linear-bits.mjs) |

## Contracts with other repositories

| Repository | Direction | Contract |
| --- | --- | --- |
| [linear-bits](https://github.com/LinearBits/linear-bits) | Input | `packages/recording-tools` source and `extensions/tsconfig.base.json`. Standalone builds use the revision in [`source-revisions.json`](../scripts/source-revisions.json) |
| [linear-bits](https://github.com/LinearBits/linear-bits) | Output | Its web app publishes the Creators ZIP. [`sync-capture-extension.mjs`](https://github.com/LinearBits/linear-bits/blob/main/web/scripts/sync-capture-extension.mjs) reads `extensions/creators/dist/linearbits-capture-extension.zip` and `extensions/creators/scripts/customize-zip.mjs`, so keep both paths stable |
| [linear-bits](https://github.com/LinearBits/linear-bits) | Output | Its image build and worker upload stage this repository at the commit in its [`workspace-revisions.json`](https://github.com/LinearBits/linear-bits/blob/main/.github/workspace-revisions.json) |
| [linear-bits](https://github.com/LinearBits/linear-bits) | Input | Two generated files: `scripts/vendor/pinned-source.mjs` and `extensions/creators/vendor/browser-media.js`. Change them there, not here |
| [linear-job](https://github.com/LinearBits/linear-job) | Input | The Jobs policy rules. The Job Companion build writes them to `policy-rules.js`. Only a reviewed version is accepted |
| [linear-job](https://github.com/LinearBits/linear-job) | Both | The HTTP API in [API.md](../extensions/job-companion/API.md) and the [web app bridge](../extensions/job-companion/BRIDGE.md) |

Release a backend change before the extension version that needs it. Browsers update at different times, so the server also has to accept older versions. It can set a minimum version for AI Apply and answers `426` below it.

## Gates

`npm run arch` runs [`scripts/check-arch.mjs`](../scripts/check-arch.mjs), which checks four things:

1. An extension never imports from another extension or from `services/`. The worker may import only from `extensions/job-companion`.
2. There are no circular static imports.
3. Local Markdown links resolve in `README.md`, `AGENTS.md`, `CONTRIBUTING.md` and `docs/`.
4. Production files stay at 600 lines or fewer. Files that were already larger have a ceiling in [`fileSizeRatchet.mjs`](../scripts/fileSizeRatchet.mjs) that can only go down.

Job Companion has a second gate, `npm run check:job-companion`. It checks syntax, required exports and that generated copies match their sources.

Pull requests run three CI jobs: package checks, tests and builds; Job Companion in real Chrome; and the worker in real Chromium. Separate workflows check spelling, workflow security, the contributor agreement and a blocking label. A nightly workflow opens public postings on several hiring sites to catch changes in their pages.
