# LinearBits Creators (`@linearbits/extension-creators`)

A Chrome extension for people who record their screen to teach. A small floating **dock** window holds the drawing tools and a floating **teleprompter** holds the script, so a window capture of the page records your marks but not your controls.

- [What it does](#what-it-does)
- [Install, update and remove](#install-update-and-remove)
- [First recording](#first-recording)
- [Speak from points](#speak-from-points)
- [Keyboard shortcuts](#keyboard-shortcuts)
- [Supported sites](#supported-sites)
- [Permissions](#permissions)
- [Data](#data)
- [Settings](#settings)
- [Development](#development)
- [Architecture](#architecture)
- [Troubleshooting](#troubleshooting)

![Creators settings with the OBS checklist, recording layout, shortcuts and script studio address](../../docs/creators-settings.png)

## What it does

- **Draw on any web page.** 20 tools in four groups: Mark (highlight, pen, vanishing ink, laser), Shapes (arrow, box, circle, line, step badge, callout, stamp), Focus (spotlight, zoom, magnifier, ruler) and Privacy (blur, hide element, inspect), plus erase and the plain pointer.
- **Dress the stage.** Whiteboard, blackboard, blueprint, dot-grid and split boards, composition grids, 16:9, 9:16 and 4:3 safe frames, letterbox ratios, page filters, a countdown, a timer and saved scenes.
- **Speak from points.** The prompter shows one point at a time with its sub-points and facts, instead of every word. Paste an outline, or let it turn a script into points. See [Speak from points](#speak-from-points).
- **Read a script.** The teleprompter plays pasted or written text at a set pace, stays above other windows by default, and exports SRT or VTT captions.
- **Put the dock where you want it.** It floats along the bottom by default. Move it to the top, left or right in **Layout**, or drag it anywhere. Each menu is one compact grid, and every cell shows its shortcut.
- **Arrange the screen.** **Layout → Arrange windows** gives the page an exact 16:9 size, places the prompter under the camera and keeps the dock clear of the page. It then shows the crop to enter in OBS.
- **Mark takes.** Flag good takes and retakes while you record, then copy the markers as chapters or CSV.
- **Point from the page.** Right-click an element and use the **LinearBits Creators** menu to spotlight, zoom, frame, blur or hide it. The same menu shows the dock and clears annotations.

## Install, update and remove

**From a release.** Download `linearbits-capture-tools-<version>.zip` from the [latest release](https://github.com/LinearBits/linear-browser-extension/releases/latest) and extract it. Open `chrome://extensions`, turn on **Developer mode**, choose **Load unpacked** and select the folder that contains `manifest.json`.

**From source.** [Build the extension](#development), then load `extensions/creators/dist/` the same way.

The extension requires Chrome 116 or later.

**Update.** Replace the extracted folder, or rebuild. Chrome keeps running the copy it loaded, so open the extension's settings page and select **Reload to the new build** when it offers one. You can also select the reload icon in `chrome://extensions`.

**Remove.** Select **Remove** in `chrome://extensions`. Chrome deletes the extension's stored scripts, notes and settings. Export anything you want to keep first.

## First recording

1. Open the page you want to record and select the extension's toolbar icon. The dock opens along the bottom of the screen, or on the edge you last chose.
2. In the dock, open **Layout** and choose **Arrange windows**.
3. In OBS, add a window capture of the page window. A display capture also records the dock and the prompter.
4. Apply the crop the dock shows.
5. Open the prompter and paste a script or an outline. Choose **Speak from points** (**Turn into points** for a script) or **Read every word**, then press <kbd>Space</kbd>.
6. Pick a tool and draw. Press <kbd>Esc</kbd> to use the page normally again.

## Speak from points

Switch between **Points** and **Script** at the top of the prompter, or press <kbd>N</kbd>. Both views show the same script, and a recording keeps going while you switch.

Paste an outline, or press <kbd>E</kbd> to write one. Each line has a kind:

| Write | Kind | On screen |
| --- | --- | --- |
| `# Idea` | Idea | Heading, and one segment of the progress bar |
| `- Point` | Point | The large line |
| `  - Sub-point` | Sub-point | Under the point |
| `  = 100,000 rows in 2 ms` | Fact | In its own box, with the figures highlighted |
| `  ~ The time I got this wrong` | Your take | In your own color, for a story or an opinion |
| `  > Open the visualizer` | On screen | Dimmed, as something to do rather than say |

Numbered lists and titles with bullets under them also work.

A pasted script becomes points on your computer, by rules and without an AI model. Spoken filler goes, long sentences break where they pause, and numbers become facts. Check the points before you record. They follow the script until you edit them, and **More options → Remake from script** starts again.

| Key | Action |
| --- | --- |
| <kbd>Space</kbd> | Start the clock, then tick the point off and show the next |
| <kbd>↑</kbd> | Back to the point before |
| <kbd>[</kbd>, <kbd>]</kbd> | Previous idea, next idea |
| <kbd>A</kbd> | Add your take under this point |
| <kbd>E</kbd> | Edit the points |
| <kbd>V</kbd> | Tick points off as you say them |
| <kbd>P</kbd> | Pause or run the clock |
| <kbd>?</kbd> | See every shortcut |

At the end, the prompter lists the points you skipped. Set **Length** under **More options** to see a pace mark on the progress bar.

## Keyboard shortcuts

These work while Chrome is in front. To use one while another app is focused, set its scope to **Global** at `chrome://extensions/shortcuts`.

| Action | Windows, Linux, ChromeOS | macOS |
| --- | --- | --- |
| Open the dock | <kbd>Alt</kbd>+<kbd>Shift</kbd>+<kbd>Q</kbd> | <kbd>Control</kbd>+<kbd>Shift</kbd>+<kbd>D</kbd> |
| Open or close the teleprompter | <kbd>Alt</kbd>+<kbd>Shift</kbd>+<kbd>8</kbd> | <kbd>Control</kbd>+<kbd>Shift</kbd>+<kbd>P</kbd> |
| Play or pause the script, or go to the next point | <kbd>Alt</kbd>+<kbd>Shift</kbd>+<kbd>Space</kbd> | <kbd>Control</kbd>+<kbd>Shift</kbd>+<kbd>Space</kbd> |
| Clear annotations | <kbd>Alt</kbd>+<kbd>Shift</kbd>+<kbd>9</kbd> | <kbd>Control</kbd>+<kbd>Shift</kbd>+<kbd>X</kbd> |

In the dock, keys work without <kbd>Ctrl</kbd> or <kbd>⌘</kbd>. Press <kbd>?</kbd> to see them all.

| Key | Action |
| --- | --- |
| Tool letters, such as <kbd>H</kbd> highlight, <kbd>P</kbd> pen, <kbd>A</kbd> arrow, <kbd>S</kbd> spotlight, <kbd>Z</kbd> zoom | Pick a tool |
| <kbd>1</kbd> to <kbd>8</kbd> | Pick an ink color |
| <kbd>U</kbd>, <kbd>Y</kbd> | Undo, redo |
| <kbd>C</kbd>, <kbd>Shift</kbd>+<kbd>C</kbd> | Clear annotations, clear everything |
| <kbd>0</kbd> | Reset zoom |
| <kbd>Shift</kbd>+<kbd>N</kbd> | Save a PNG snapshot |
| <kbd>R</kbd>, <kbd>Shift</kbd>+<kbd>R</kbd> | Flag a retake, flag a good take |
| <kbd>Space</kbd> | Play or pause the script, go to the next point, or open the prompter |
| <kbd>J</kbd> | Open or close the prompter |
| <kbd>Shift</kbd>+<kbd>V</kbd>, <kbd>Shift</kbd>+<kbd>U</kbd> | Start or stop the microphone meter, mute it |
| <kbd>Q</kbd> | Show the linked page, or open LinearBits |
| <kbd>Shift</kbd>+<kbd>A</kbd> | Arrange windows |
| <kbd>Shift</kbd>+an arrow key | Move the dock to that edge |
| <kbd>`</kbd> | Fold the dock to a slim strip |
| <kbd>,</kbd> | Open settings |
| <kbd>Esc</kbd> | Close a menu, or return to the pointer |

Every menu opens with <kbd>Shift</kbd> and a letter:

| Key | Menu | Key | Menu |
| --- | --- | --- | --- |
| <kbd>Shift</kbd>+<kbd>M</kbd> | Mark | <kbd>Shift</kbd>+<kbd>T</kbd> | Timer & scenes |
| <kbd>Shift</kbd>+<kbd>S</kbd> | Shapes | <kbd>Shift</kbd>+<kbd>P</kbd> | Prompter |
| <kbd>Shift</kbd>+<kbd>F</kbd> | Focus | <kbd>Shift</kbd>+<kbd>L</kbd> | Layout |
| <kbd>Shift</kbd>+<kbd>X</kbd> | Privacy | <kbd>Shift</kbd>+<kbd>K</kbd> | Take markers |
| <kbd>Shift</kbd>+<kbd>I</kbd> | Ink | <kbd>Shift</kbd>+<kbd>O</kbd> | More |
| <kbd>Shift</kbd>+<kbd>G</kbd> | Stage | <kbd>?</kbd> | Keyboard shortcuts |

While a menu is open, the key drawn on a cell runs that cell. Those keys win over the ones above until you close the menu.

While the dock is attached and a drawing tool is active, the page itself also takes tool letters, <kbd>1</kbd> to <kbd>8</kbd> and undo or redo. With the pointer selected, the page keeps its own keys.

## Supported sites

The extension works on `http` and `https` pages. It does not run on the Chrome Web Store, `chrome://` pages, `file://` pages, or addresses that contain a user name or password.

Script exchange is narrower than drawing. Only a creator studio on a trusted origin can send scripts to the prompter, and the studio address is empty by default. See [Settings](#settings).

## Permissions

| Permission | Why |
| --- | --- |
| `storage` | Keeps scripts, notes and settings in this Chrome profile |
| `scripting` | Adds the page bridge to tabs that were open at install or update, and the drawing layer to pages that do not have their own |
| `system.display` | Reads the screen's work area so **Arrange windows** can place the page, dock and prompter |
| `contextMenus` | Adds the **LinearBits Creators** right-click menu |
| `https://*/*`, `http://*/*` | Lets the bridge relay dock commands to whichever page you are recording |

Chrome asks separately for the microphone or for a tab, window or screen when you start the level meter, voice follow or the prompter's own recorder.

## Data

| What | Where it goes |
| --- | --- |
| Scripts, talking points, bookmarks, retake notes and settings | `chrome.storage.local` in this profile |
| Current dock, prompter and tab state | `chrome.storage.session`, cleared when Chrome closes |
| Page content | Read in the page to place marks and blur regions. It is not stored or sent |
| Microphone level meter | Measured in the dock. No audio is recorded or sent |
| Recordings made with the prompter's recorder | Downloaded to your computer when you stop. They are not uploaded |
| Scripts linked to a creator studio | Sent from the studio when you choose to. Later note changes go back to the matching studio tab on a trusted origin |
| Scripts not linked to a studio | Stay in this profile. If you set a studio address, that studio's page can read up to 100 of them so that you can import them |

The extension's code makes no requests to a server. Two features rely on a browser service: **Follow voice** in a script and **By voice** in points use Chrome's speech recognition, and Chrome may send microphone audio to a speech service to transcribe it. Leave them off to keep audio on the device.

## Settings

Open the settings page from **Details → Extension options** in `chrome://extensions`.

| Setting | Default | Effect |
| --- | --- | --- |
| Page size when arranging | Largest 16:9 that fits | Also offers 1280 × 720 and 1920 × 1080 |
| Hide tabs and address bar | On | Arrange moves the page into its own window without browser controls |
| Keep the prompter on top | On | Pins the prompter above every app. Chrome allows one such window at a time |
| Keep the dock clear of the page | On | Shrinks a page window that would sit under the dock, on whichever edge the dock is |
| Studio address | Empty | Address of an optional LinearBits creator studio that can send scripts to the prompter |

## Development

You need Node.js `24.19.0` and the `@linearbits/recording-tools` source from `linear-bits`. A sibling `../linear-bits` checkout is used when it exists. Otherwise run `npm run prepare:sources` at the repository root. See [Development](../../docs/DEVELOPMENT.md#shared-recording-tools-source).

From this directory:

```bash
npm run build         # icons, bundles, type check and dist/
npm test              # Node and Vitest suites
npm run typecheck
npm run test:browser  # drives the built extension in a local Chrome
npm run package       # build, then write the versioned ZIP to release/
```

| Output | Contents |
| --- | --- |
| `dist/` | Unpacked development build. It also trusts `learn-dev.linearbits.com` and loopback addresses for script exchange, and its version name carries the build time |
| `dist/linearbits-capture-extension.zip` | Store build. It trusts `linearbits.com` and `www.linearbits.com` only |
| `release/linearbits-capture-tools-<version>.zip` | The store build under a versioned name, from `npm run package` |

| Variable | Default | Purpose |
| --- | --- | --- |
| `CAPTURE_TRUSTED_ORIGINS` | The LinearBits origins above | Comma-separated origins that may exchange scripts, or `none`. Each must be an exact HTTPS origin or a loopback HTTP origin |
| `VITE_PUBLIC_APP_URL` | `https://linearbits.com` | Site used for the extension's homepage link. A different origin also becomes the trusted origin unless `CAPTURE_TRUSTED_ORIGINS` is set |
| `CAPTURE_TRUST_LOOPBACK` | `false` | `true` makes the ZIP trust `learn-dev.linearbits.com` and loopback addresses too |
| `CREATORS_RELEASE_DIR` | `release/` | Directory for the versioned ZIP |
| `CREATORS_EXTENSION_DIR` | `dist/` | Build that `npm run test:browser` loads |
| `CHROME_PATH` | Google Chrome's macOS path | Browser that `npm run test:browser` starts. The suite is skipped when it is missing |

To build for your own site:

```bash
CAPTURE_TRUSTED_ORIGINS=https://studio.example.com VITE_PUBLIC_APP_URL=https://learn.example.com npm run package
```

`linear-bits` builds its site download from the ZIP with [`scripts/customize-zip.mjs`](scripts/customize-zip.mjs). A customized ZIP must carry the seven repository notices, the two recording-tools notices and a nonempty origins script. Rebuild after you change a license file, and write the result to a separate file.

Store metadata, permission justifications and privacy answers are in [listing/store-listing.md](listing/store-listing.md).

## Architecture

```mermaid
flowchart LR
  dock["Dock window<br/>dock.html"]
  prompter["Teleprompter<br/>Picture-in-Picture or prompter.html"]
  sw["Service worker<br/>background.js"]
  subgraph page["Recorded page"]
    bridge["Bridge<br/>content.js"]
    site["Site overlay, when the page has one"]
    engine["tools.js engine, when it does not"]
  end
  dock -- "capture-dock port" --> sw
  dock -- "opens and owns" --> prompter
  sw -- "tab messages" --> bridge
  bridge -- "linearbits:recording-tools-command" --> site
  bridge -- "linearbits:recording-tools-command" --> engine
  engine -- "state" --> bridge
  bridge -- "capture-snapshot" --> sw
```

**Windows stay off the recording.** The dock (`dock.html`) and the floating prompter (`prompter.html?surface=compact`) are separate Chrome windows. A window capture of the page never contains them. A display capture does.

**The bridge has no interface.** `content.js` relays dock commands to the page as `linearbits:recording-tools-command` events and sends the overlay's state back. A page that mounts its own LinearBits overlay (`.recording-tools-root`) receives those commands directly. On any other page, the bridge waits 700 ms, then asks the service worker to inject `tools.js`, which is the same `RecordingTools` component with marks only. The engine retires if the site's overlay mounts later. While the dock is attached, the page carries `data-linearbits-capture-remote`, so the site's overlay hides its own panel. Closing the dock detaches it and clears the marks.

**One window can stay on top.** Chrome allows one Document Picture-in-Picture window at a time, so it goes to the prompter. With `capturePrompterOnTop` on, the dock ([`PinnedPrompter.tsx`](src/dock/PinnedPrompter.tsx)) opens and owns that window. Only a click or key press in the dock can open it. A global shortcut or a request from the site instead sets `capturePinAsk` in session storage and brings the dock forward, which asks for <kbd>Space</kbd>.

**Right-click actions send a shape, not content.** The menu sends the element's rectangle as a `focus-rect` or `zap-point` command. The bridge looks through the capture layer and widens inline targets to their block.

**Updates reach open tabs.** On install or update, the service worker injects the current bridge into tabs that are already open, because Chrome only injects content scripts on load. An unpacked install keeps running the build it loaded. `options.html` compares the running `version_name` with the one on disk and offers a reload, which is automatic with `?update=1`.

**Studio scripts are copies.** A studio on a trusted origin can send a selected script version through its content script after a click. The extension stores the copy by studio origin, account, script and version. A repeat send refreshes the text and keeps local bookmarks, retakes and edited points. Linked script text is read-only here. Note changes go to an open matching studio tab, which saves them through its own signed-in session. If the tab is closed, the notes stay local until that script opens in the studio. The extension never receives the studio's session cookie. The configured studio can also read scripts that have no studio link, to offer them for import, and its own popped-out prompter can drive the recorded tab through the `linearbits-capture-app` messages.

### Source map

| Path | Role |
| --- | --- |
| [`public/background.js`](public/background.js) | Service worker entry: dock state, message routing and commands |
| `public/background-*.js` | Layout, right-click menu, page snapshots and studio exchange |
| [`public/capture-hosts.js`](public/capture-hosts.js), [`public/capture-origins.js`](public/capture-origins.js) | Which pages can be recorded, and which origins can exchange scripts |
| [`public/content.js`](public/content.js) | Page bridge |
| [`src/tools.tsx`](src/tools.tsx) | Injected drawing engine |
| [`src/dock/Dock.tsx`](src/dock/Dock.tsx) | Dock session and capture connection. [`DockTrays.tsx`](src/dock/DockTrays.tsx) renders the tool menus with grid cells from [`dockPrimitives.tsx`](src/dock/dockPrimitives.tsx) |
| [`src/dock/shortcuts.ts`](src/dock/shortcuts.ts) | Menu and dock shortcuts. A menu cell declares its own key, which both labels it and runs it |
| [`src/dock/useDockWindow.ts`](src/dock/useDockWindow.ts) | Sizes the dock window and keeps the bar in place on each edge |
| [`src/PrompterSurface.tsx`](src/PrompterSurface.tsx) | The prompter in either window: view and script picker, and the recorder both views share |
| [`src/points/outline.ts`](src/points/outline.ts) | Points text format. [`pointsFromScript.ts`](src/points/pointsFromScript.ts) makes points from a script, and [`PointsPrompter.tsx`](src/points/PointsPrompter.tsx) shows them |
| [`src/teleprompter/TeleprompterModal.tsx`](src/teleprompter/TeleprompterModal.tsx) | Playback, script edits and window lifecycle. [`TeleprompterHeaderBar.tsx`](src/teleprompter/TeleprompterHeaderBar.tsx) holds the transport controls and [`TeleprompterViewport.tsx`](src/teleprompter/TeleprompterViewport.tsx) the script |
| [`src/teleprompter/useTeleprompterVoiceFollow.ts`](src/teleprompter/useTeleprompterVoiceFollow.ts) | Speech recognition startup, result matching, restart limits and cleanup |
| [`scripts/package.mjs`](scripts/package.mjs) | Origins, notices and reproducible ZIPs |

Repository-wide boundaries are in [Architecture](../../docs/ARCHITECTURE.md).

## Troubleshooting

| Symptom | Cause | Fix |
| --- | --- | --- |
| The dock and prompter appear in the recording | The recorder captures the whole display | Capture the page window instead |
| Drawing does nothing on a page | The page is excluded, or it was open before the extension loaded | Check [Supported sites](#supported-sites), then refresh the page |
| A shortcut does nothing | Another app or extension uses it, or Chrome is not focused | Change it, or set its scope to **Global**, at `chrome://extensions/shortcuts` |
| The prompter is not above other apps | **Keep the prompter on top** is off, or another Picture-in-Picture window took its place | Turn the setting on and open the prompter again from the dock |
| `Unable to locate @linearbits/recording-tools …` during a build | The shared source is missing | Run `npm run prepare:sources` at the repository root |
| `CAPTURE_TRUSTED_ORIGINS accepts exact HTTPS or loopback HTTP origins.` | An entry has a path, credentials or plain HTTP | List bare origins only |
| `Outdated … in Creators ZIP. Rebuild the extension.` | A license file changed after the ZIP was built | Run the build again |
