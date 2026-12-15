# LinearBits Creators (`@linearbits/extension-creators`)

Chrome MV3 extension providing an off-page annotation dock, screen-drawing overlay (`@linearbits/recording-tools`), and floating Picture-in-Picture teleprompter for screen recordings.

## Development

```bash
npm run build
npm test
npm run typecheck
```

- Unpacked extension output: `dist/` (load via `chrome://extensions` with Developer mode enabled)
- Run `npm run package` to write the versioned Chrome Web Store archive to `release/linearbits-capture-tools-<version>.zip`.
- Headless Chrome CDP smoke suite (requires local Google Chrome): `npm run test:browser`

Rebuild the archive after changing repository license files. A customized download must carry
all seven current notices and a nonempty origins script. Use a separate output file to keep the
original archive available.

To customize trusted script-exchange origins or homepage URL when packaging:

```bash
CAPTURE_TRUSTED_ORIGINS=https://studio.example.com VITE_PUBLIC_APP_URL=https://learn.example.com npm run package
```

See [listing/store-listing.md](listing/store-listing.md) for store metadata, permission justifications, and privacy disclosures.

## UI boundaries

- `src/dock/Dock.tsx` owns the dock session and capture connection; `DockTrays.tsx` renders tool menus using controls and saved preferences from `dockPrimitives.tsx`.
- `src/teleprompter/TeleprompterModal.tsx` coordinates playback, script edits, and window lifecycle. `TeleprompterHeaderBar.tsx` renders transport controls; `TeleprompterViewport.tsx` renders the script and editing surface.
- `useTeleprompterVoiceFollow.ts` owns speech-recognition startup, result matching, restart limits, and cleanup.

Set `CREATORS_EXTENSION_DIR` when running `npm run test:browser` against an isolated build directory instead of `dist/`.

## Architecture

The dock drives the host site's recording overlay (`@linearbits/recording-tools` in
`../linear-bits-oss/packages/recording-tools/`).

The extension supports HTTP and HTTPS websites
(excluding Chrome internal pages and extension stores); script exchange stays restricted to trusted
studios and keeps every control off the recorded page. Its **dock** (`dock.html`) and **floating
prompter** (`prompter.html?surface=compact`) are separate Chrome popup windows, so an OBS _Window
Capture_ of the page window records the page and its marks but never the controls; a Display Capture
still records them. The page runs `content.js`, a bridge with no UI that relays dock commands as
`linearbits:recording-tools-command` events and forwards overlay state back over a dock port. A page
that mounts the site overlay receives those commands directly; any other LinearBits page gets the
injected `tools.js` engine (the same `RecordingTools`, marks only) after a short grace period; the
bridge tells the two apart by the site overlay's `.recording-tools-root` in the page DOM, and the
engine retires if the site overlay mounts later (sign-in, SPA navigation). The site's popped-out
teleprompter still drives the linked tab through the `linearbits-capture-app` bridge. While the dock
is open the page is marked attached (`data-linearbits-capture-remote`), so the overlay hides its own
panel; closing the dock detaches it and clears the marks. The dock's tool groups are split buttons
whose menus grow the dock window upward with its bottom edge fixed, and its Layout menu tiles the
screen (prompter under the camera, the page at an exact 16:9 viewport, dock along the bottom),
optionally moving the page into a chromeless popup window, and reports the OBS crop. The toolbar
icon opens the dock; Studio's capture-source request and the prompter's own recorder open it too.
Chrome keeps one Document Picture-in-Picture window open at a time, and that is the only
always-on-top surface an extension has, so it goes to the prompter: by default
(`capturePrompterOnTop`) the dock (`src/dock/PinnedPrompter.tsx`, lazily loaded) opens and owns the
Picture-in-Picture window from the opening click, and the first script is pasted inside it, so the
prompter is on top from that click. Chrome reopens it where the creator last left it, and Arrange no
longer reserves a strip for it. Only a click or key in the dock can open that window, so a global
shortcut or the site asking for the prompter sets `capturePinAsk` in session storage and brings the
dock forward, which asks for Space. The dock reports the pinned state to the service worker so the
global prompter shortcuts reach it. A right-click menu on LinearBits pages (Spotlight, Zoom, Frame,
Blur or Hide this, Show the dock, Clear annotations, Clear everything) sends the element's rect as
`focus-rect` / `zap-point` commands; the bridge looks through the capture layer and widens inline
targets to their block. While the dock owns the page and a drawing tool is up, the page itself takes
tool letters, 1–8 ink and ⌘Z / ⇧⌘Z; in Interact the page keeps its keys. The dock folds to a slim
strip with `` ` ``. On install or update the service worker removes the 0.8 in-page bar from
LinearBits tabs that were already open and injects the new bridge, since Chrome only injects content
scripts on load. An unpacked install keeps running the build it loaded; `options.html` compares the
running `version_name` (stamped with the build time by `scripts/package.mjs`) with the one on disk
and reloads to it (automatically with `?update=1`). The extension keeps local copies for the
floating prompter and retains older local drafts for explicit import into the account Studio. Either
web Studio can send a selected script version and metadata through its same-origin content script
after a user click. The extension keeps that copy scoped by Studio origin, account, script, and
version; a repeat send refreshes the text while preserving local bookmarks and retakes. Linked
script text is read-only in the extension; editing returns to the account Studio. Prompter note
changes notify an open matching Studio tab and save through its authenticated API; if the tab is
closed, the extension keeps the notes locally until that script is opened in Studio. The extension
never receives the Studio session cookie. The manual-install ZIP is generated with the Learn build
and linked from `/capture-extension.html`. Extension commands use Control+Shift on macOS (D dock, P
prompter, Space play, X clear) so they never swallow the overlay's Option+Shift tool letters. The
script studio is optional and unset by default (Video Creatives left the public site): the prompter
takes pasted or written scripts, and Settings can point at a creator studio such as the local Linear
Video Studio.
