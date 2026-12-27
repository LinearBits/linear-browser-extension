# Spatial Memory Rooms for LeetCode (`@linearbits/extension-leetcode`)

A Chrome extension that adds a **LinearBits Room** button to LeetCode problem pages. The button opens a drawer with the memory room for the problem's algorithm pattern: a visual cue, a guide character and the invariant to recall before you write code. A link opens the same room in the 3D Rooms Studio on LinearBits.

The extension requests no browser permissions, stores nothing and sends no network requests.

- [What it does](#what-it-does)
- [Install, update and remove](#install-update-and-remove)
- [Permissions and data](#permissions-and-data)
- [How problems map to rooms](#how-problems-map-to-rooms)
- [Development](#development)
- [Troubleshooting](#troubleshooting)

## What it does

1. Open any problem on LeetCode. The **LinearBits Room** button appears in the lower corner. The **⇄** button moves it to the other side until the page reloads.
2. Open the drawer to see the pattern and the room's name, guide, district and spatial cue.
3. Recall the rule for the pattern, then expand **Core Invariant Rule** to check it. It stays closed until you open it.
4. Select **Walk this Room in 3D** to open the room in a new tab on `linearbits.com`.

When the extension only guesses the room from the problem title, or does not recognize the problem, the drawer lists the seven rooms so you can choose one yourself. Press <kbd>Esc</kbd>, the close button or the backdrop to close the drawer. While it is open, <kbd>Tab</kbd> stays inside it.

The toolbar popup links to the Rooms Studio and the LeetCode problem list.

| Pattern | Room | Studio chamber |
| --- | --- | --- |
| Two Pointers | Two Pointers Hall | `two-pointers` |
| Sliding Window | Conservatory of the Expanding Frame | `sliding-window` |
| Prefix Sum & Cumulative Hashing | The Precalculated Archives | `prefix-sum` |
| Monotonic Stack | The Foundry of Ordered Staves | `monotonic-stack` |
| Graph Traversal | The Archipelago Transit Tower | `breadth-first-search` |
| Binary Tree & Divide-and-Conquer | The Arbor of Branching Paths | `divide-and-conquer` |
| Dynamic Programming & Memoization | The Tapestry of Subproblems | `dynamic-programming` |

## Install, update and remove

**From source.** The source directory loads as it is, with no build step:

1. Open `chrome://extensions` and turn on **Developer mode**.
2. Choose **Load unpacked** and select `extensions/leetcode/src/`.
3. Open a LeetCode problem, such as `https://leetcode.com/problems/two-sum/`.

**From a release.** Download the LeetCode ZIP from the [latest release](https://github.com/LinearBits/linear-browser-extension/releases/latest), extract it, and load the extracted folder that contains `manifest.json`. The latest release contains version 1.0.1. The source is version 1.0.2, which adds the toolbar popup, the pattern picker and the **⇄** button.

**Update.** Pull the new source, or replace the extracted folder. Then select the reload icon on the extension's card in `chrome://extensions` and refresh open LeetCode tabs.

**Remove.** Select **Remove** on the card. The extension leaves no stored data behind.

## Permissions and data

The [manifest](src/manifest.json) has no `permissions` and no `host_permissions`. Chrome still shows that the extension can read and change LeetCode pages, because its content script runs there.

| Content script match | Why |
| --- | --- |
| `*://leetcode.com/*` | LeetCode changes pages without a reload. The script must already be present when you open a problem from the problem list. |
| `*://*.leetcode.com/*` | Covers LeetCode subdomains. |

- **Reads:** the page address, to find the problem slug after `/problems/`. When the browser lacks the Navigation API, it also watches the page title for changes. It does not read the problem text, your code or your account.
- **Stores:** nothing.
- **Sends:** nothing. A room link opens `https://linearbits.com/learn/rooms-studio` with the room's chamber name and `ref=leetcode_ext`, only when you select it. The problem slug is not included.

The button and drawer live in a shadow root, so LeetCode's styles and the extension's styles do not affect each other. They stay hidden outside `/problems/`.

## How problems map to rooms

[`src/roomCatalog.js`](src/roomCatalog.js) decides which room to show:

1. **Exact match.** `SLUG_MAP` lists 92 problem slugs with their rooms.
2. **Keyword match.** Otherwise the first keyword found as a whole word in the slug wins, in this order. A plural counts:

   | Slug contains | Room |
   | --- | --- |
   | `window`, `substring` | Sliding Window |
   | `tree`, `depth` | Binary Tree |
   | `graph`, `island` | Graph Traversal |
   | `stack`, `temperature`, `histogram` | Monotonic Stack |
   | `sum`, `subarray` | Prefix Sum |
   | `dp`, `coin`, `robber` | Dynamic Programming |

3. **No match.** The drawer asks you to pick a pattern.

A keyword match is a guess, and the drawer says so. To correct one, or to add a problem, add its slug to `SLUG_MAP`:

```js
'valid-palindrome-iii': 'dynamic-programming',
```

The value must be a key of `ROOMS` in the same file. Add an assertion to [`tests/patternMatcher.test.ts`](tests/patternMatcher.test.ts) and run the tests.

## Development

You need Node.js `24.19.0` and the root dependencies (`npm ci`). This package does not need the `linear-bits` sources. From this directory:

```bash
npm run typecheck
npm test
npm run pack
```

From the repository root, use `npm run typecheck:leetcode`, `npm run test:leetcode` and `npm run build:leetcode`.

`npm run pack` writes `dist/extension-leetcode.zip` and adds the repository's license notices. It needs the `zip` command.

| Variable | Default | Purpose |
| --- | --- | --- |
| `LEETCODE_PACKAGE_OUT` | `dist/extension-leetcode.zip` | Archive path, relative to this directory |
| `LEETCODE_LEARN_ORIGIN` | `https://linearbits.com` | Site that the drawer's room links and the popup's Rooms Studio link open. It must be an HTTPS origin or a loopback HTTP origin |

| Path | Role |
| --- | --- |
| [`src/manifest.json`](src/manifest.json) | Manifest and version |
| [`src/roomCatalog.js`](src/roomCatalog.js) | Rooms, problem mappings and link building |
| [`src/roomOverlay.js`](src/roomOverlay.js) | Button and drawer: markup, styles, focus and keyboard handling |
| [`src/content.js`](src/content.js) | Mounts the overlay and follows LeetCode's in-page navigation |
| [`src/content.css`](src/content.css) | Styles for the host element |
| [`src/popup.html`](src/popup.html) | Toolbar popup |
| [`src/patternMatcher.ts`](src/patternMatcher.ts) | Typed wrapper around the catalog for tests |
| [`scripts/pack.mjs`](scripts/pack.mjs) | Builds the archive |
| [`scripts/render-icons.mjs`](scripts/render-icons.mjs) | Renders `assets/icon.svg` to the PNG icons |

A pushed `v*` tag tests and packs this extension and attaches the archive to the GitHub release. Built archives are not committed. Store listing text is in [CHROMEWEBSTORE.md](CHROMEWEBSTORE.md).

## Troubleshooting

| Symptom | Cause | Fix |
| --- | --- | --- |
| No button on a problem page | The tab was open before the extension loaded | Refresh the tab |
| No button on other LeetCode pages | The button appears only under `/problems/` | Open a problem |
| The drawer shows the wrong room | A keyword in the slug matched | Pick another room in the drawer. To fix it for good, add the slug to `SLUG_MAP` |
| Chrome reports that the manifest is missing | The wrong folder was selected | Select `src/`, or the extracted folder that contains `manifest.json` |
| `LEETCODE_LEARN_ORIGIN must be an HTTPS or loopback HTTP origin.` | The value has a path, credentials or plain HTTP | Use a bare origin such as `https://learn.example.org` |
