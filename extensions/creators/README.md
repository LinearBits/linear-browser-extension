# LinearBits Creators (`@linearbits/extension-creators`)

A Chrome extension for people who record their screen to teach. A small floating **dock** window holds the drawing tools and a floating **teleprompter** holds the script, so a window capture of the page records your marks but not your controls.

- [What it does](#what-it-does)
- [Install, update and remove](#install-update-and-remove)
- [First recording](#first-recording)
- [Time a take and publish it](#time-a-take-and-publish-it)
- [Studio: what viewers see on the page](#studio-what-viewers-see-on-the-page)
- [Start from a script template](#start-from-a-script-template)
- [Setups](#setups)
- [Speak from points](#speak-from-points)
- [Keyboard shortcuts](#keyboard-shortcuts)
- [Supported sites](#supported-sites)
- [Permissions](#permissions)
- [Data](#data)
- [Settings](#settings)
- [Development](#development)
- [Architecture](#architecture)
- [Troubleshooting](#troubleshooting)

![Creators settings with the OBS checklist, recording layout, shortcuts, session history and script studio address](../../docs/creators-settings.png)

## What it does

- **Draw on any web page.** 20 tools in four groups: Mark (highlight, pen, vanishing ink, laser), Shapes (arrow, box, circle, line, step badge, callout, stamp), Focus (spotlight, zoom, magnifier, ruler) and Privacy (blur, hide element, inspect), plus erase and the plain pointer.
- **Dress the stage.** Whiteboard, blackboard, blueprint, dot-grid and split boards, composition grids, 16:9, 9:16 and 4:3 safe frames, letterbox ratios, page filters, a countdown, a timer and saved scenes.
- **Speak from points.** The prompter shows one point at a time with its sub-points and facts, instead of every word. Paste an outline, or let it turn a script into points. See [Speak from points](#speak-from-points).
- **Start from a template.** 20 script structures, from a tutorial to a 60-second clip, ask for the few details that change and write both the script and the points. Save your own script as a template. See [Start from a script template](#start-from-a-script-template).
- **Read a script.** The teleprompter plays pasted or written text at a set pace, stays above other windows by default, and exports SRT or VTT captions.
- **Put the dock where you want it.** It floats along the bottom by default. Move it to the top, left or right in **Layout**, or drag it anywhere. Each menu is one compact grid, and every cell shows its shortcut.
- **Arrange the screen.** **Layout → Arrange windows** gives the page an exact 16:9 size, places the prompter under the camera and keeps the dock clear of the page. It then shows the crop to enter in OBS.
- **Set up in one press.** A setup holds the page size, dock position, camera, captions and count-in for a kind of video. See [Setups](#setups).
- **Time the take.** A take clock on the dock notes each page you show and each chapter you mark. When you finish, it writes the YouTube chapters, the links and a description. See [Time a take and publish it](#time-a-take-and-publish-it).
- **Put yourself and your words on the page.** The **Studio** menu draws a camera bubble, live captions, title and end cards, Subscribe and Like pop-ups, reactions and a progress bar on the recorded page. It also enlarges the pointer, hides cookie banners and chat bubbles, zooms on each click and types text for you. See [Studio](#studio-what-viewers-see-on-the-page).
- **Find any command.** Press <kbd>/</kbd> in the dock and type a few letters, such as `cam` or `chapter`.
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
5. Open the prompter and paste a script or an outline, or [start from a template](#start-from-a-script-template). Choose **Speak from points** (**Turn into points** for a script) or **Read every word**, then press <kbd>Space</kbd>.
6. Pick a tool and draw. Press <kbd>Esc</kbd> to use the page normally again.

## Time a take and publish it

The **take clock** is the tall button at the start of the dock. Press it, or press <kbd>.</kbd>, when your recorder starts. Press it again to pause. The clock also stops when you close the dock, so nothing is timed or noted while the dock is closed.

While the clock runs, the dock notes:

- **Each page you show**, with the time on the clock. Pages in private windows are never noted. The address is cleaned before it is kept:
  - Tracking parameters such as `utm_source` and sign-in values such as `token` or `code` are removed.
  - A page you pass through in under two seconds counts as a redirect and is not listed.
  - A page that rewrites its own address while you type or filter, such as a search box, stays one line with the address it ended on.
- **Each chapter you mark.** Press <kbd>W</kbd>. To name it first, open **Session** (<kbd>Shift</kbd>+<kbd>E</kbd>) and type the name.
- **Good takes and retakes** you flag with <kbd>Shift</kbd>+<kbd>R</kbd> and <kbd>R</kbd>.
- **Steps**, when the step guide is on. See [Studio](#studio-what-viewers-see-on-the-page).

The **Session** menu has five tabs:

| Tab | Use it to |
| --- | --- |
| Take | Start, pause, finish or throw away the take. Name chapters. Set a planned length and show a progress bar on the page |
| Pages | See the pages shown so far, and keep a **run sheet**: the pages you plan to show, in order, each with a cue. <kbd>></kbd> opens the next one in the recorded tab and <kbd><</kbd> the one before |
| Publish | Copy the description, the chapters, the links or the steps. The tab warns you when YouTube would not show the chapters: it needs three or more, the first at 0:00, each at least 10 seconds long |
| History | Open, copy or delete a finished session. The last 30 are kept |
| Check | A pre-flight check before you record: page linked, page text size, window size, sound, microphone, prompter, marks left on the page, battery. Most lines have a one-press fix, and each fix keeps its own key. The fix for a paused clock saves the session to History and starts a new one |

**Finish & save** stops the clock and keeps the session. A session with no page, chapter or step, or under five seconds long, is not kept.

## Studio: what viewers see on the page

Open **Studio** with <kbd>Shift</kbd>+<kbd>D</kbd>. Everything here is drawn on the recorded page, so a window capture records it. Nothing is added to a page until you switch something on, and closing the dock removes all of it.

| Tab | What it does |
| --- | --- |
| On camera | A **camera bubble** in a circle, rounded square, tall or wide frame, in three sizes. Drag it anywhere on the page. **Live captions** show what you say at the bottom of the page |
| Cards & pop-ups | A title card, a chapter card and an end card. **Subscribe**, **Like**, **Link below** and your own text as a pop-up. Six reactions and confetti |
| Pointer & page | A larger pointer that can hide when it is still. **Zoom on click**. **Tidy page** hides cookie banners, chat bubbles and newsletter pop-ups. Page text size from 100% to 200%. Mute the page's sound. Pick an ink color from anywhere on screen |
| Type & steps | The **typewriter** types saved text into the field you clicked, at a steady pace. The **step guide** writes one line for each click and each field you fill in, such as `Click “Create project”` |

Things to know:

- Chrome asks for the camera in the dock window the first time you switch the bubble on, in the extension's name. The website you record never gets the camera, and the bubble also works on sites that forbid cameras. The picture is shown in the bubble only. It is not recorded or stored, and it is not sent to any server.
- Live captions use Chrome's speech recognition, and Chrome may send microphone audio to a speech service to transcribe it.
- The typewriter does not type into password fields, and the step guide never notes what you type.
- Zoom on click skips clicks inside dialogs and inside anything pinned to the window, such as a sticky header. While the page is zoomed, bars pinned elsewhere scroll with the page.
- Page text size and mute are separate, and each goes back to normal when you close the dock or record another tab. A tab you muted yourself stays muted.
- Anything that cannot be undone asks once more: **Start over**, **Clear** on the run sheet, **Clear steps**, **Clear text**, and **Make run sheet** when a run sheet exists.

## Start from a script template

The prompter's start screen offers three templates and **All templates**. With a script open, choose **New from a template…** in the script menu at the top.

| Group | Structures |
| --- | --- |
| Teach | Step-by-step tutorial, course lesson, problem walk-through, system design, book or paper summary, compare two options |
| Show | Product demo, live coding, bug fix, before and after, release notes, project tour |
| Talk | Talking-head opinion, interview, channel introduction, a lesson from a mistake, answers to questions |
| Short clips | One tip, one myth, three steps |

Fill in the form, and the preview follows as you type:

- **Length** changes how much each part gets, and leaves out parts a short video has no room for. The line under the preview says how long the script takes to read aloud at 145 words a minute, and how many words of your own still fit.
- **Opening line** suggests lines made from your topic. Any field with ready answers shows them under it.
- **Word for word** and **Points** show the same script as the two views of the prompter do.
- A detail you leave empty stays marked in the script as `[[Name of the detail]]`, so nothing half-written is read out by accident. Select the mark in the preview to go to its field.
- The audience, channel name and call to action you type are remembered for the next script.

Then choose **Speak from points**, **Read every word**, or **Edit it first**. If you had text on the start screen, **Bring it back** returns it.

**Save your own.** Choose **Save as a template…** in the script menu. Type a word from the script, such as the topic, and choose **Make a field** to be asked for it next time. You can also write fields by hand:

| Write | Result |
| --- | --- |
| `{{topic}}` | Asks for the topic |
| `{{tone \| default: "calm"}}` | Uses `calm` when the field is empty |
| `{{#if sponsor}}Thanks to {{sponsor}}.{{/if}}` | Leaves the line out when there is no sponsor |

Your templates sit beside the ready ones, where you can star, edit or delete them. **Undo** brings a deleted one back. If you leave a template you were changing, the changes wait until you save them, start over, or close the prompter. A script or its points can hold up to 60,000 characters.

## Setups

Open **Layout** with <kbd>Shift</kbd>+<kbd>L</kbd> and pick a setup. It sets the page size, the safe frame, the camera, the captions, the pointer size, the prompter's count-in and the dock position, then arranges the windows. Each setup says what it does when you point at it. **Back to how it was** undoes it.

| Setup | Key | What it does |
| --- | --- | --- |
| Code lesson | <kbd>Shift</kbd>+<kbd>1</kbd> | 1920×1080, small round camera, slightly larger pointer, 3-second count-in, dock on the left |
| Product demo | <kbd>Shift</kbd>+<kbd>2</kbd> | 1920×1080, no camera, large pointer, 3-second count-in |
| Talking head | <kbd>Shift</kbd>+<kbd>3</kbd> | 1920×1080, large camera, captions, 5-second count-in |
| Vertical clip | <kbd>Shift</kbd>+<kbd>4</kbd> | 1920×1080 with the 9:16 guide, captions, large pointer, 3-second count-in, dock on the right |
| Small screen | <kbd>Shift</kbd>+<kbd>5</kbd> | 1280×720, slightly larger pointer, 3-second count-in |
| Plain page | <kbd>Shift</kbd>+<kbd>6</kbd> | Fits the screen and keeps the tabs. Camera, captions, guide and count-in are off |

To keep your own, set things the way you like, type a name and choose **Save setup**. Saving under the same name replaces it. You can keep 12, and rename or delete each one.

A setup with captions uses Chrome's speech recognition, as **Live captions** in Studio does. Nothing switches the camera or the captions on until you pick the setup.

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
| <kbd>.</kbd> | Start or pause the take clock |
| <kbd>W</kbd> | Mark a chapter |
| <kbd>></kbd>, <kbd><</kbd> | Open the next or the previous page on the run sheet |
| <kbd>/</kbd>, or <kbd>Ctrl</kbd>+<kbd>K</kbd> (<kbd>⌘</kbd>+<kbd>K</kbd> on macOS) | Search every command |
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
| <kbd>Shift</kbd>+<kbd>E</kbd> | Session | <kbd>Shift</kbd>+<kbd>D</kbd> | Studio |

While a menu is open, the key drawn on a cell runs that cell. Those keys win over the ones above until you close the menu. In **Session** and **Studio**, <kbd>1</kbd> to <kbd>5</kbd> switch tabs.

While the dock is attached and a drawing tool is active, the page itself also takes tool letters, <kbd>1</kbd> to <kbd>8</kbd> and undo or redo. With the pointer selected, the page keeps its own keys.

## Supported sites

The extension works on `http` and `https` pages. It does not run on the Chrome Web Store, `chrome://` pages, `file://` pages, or addresses that contain a user name or password.

Script exchange is narrower than drawing. Only a creator studio on a trusted origin can send scripts to the prompter, and the studio address is empty by default. See [Settings](#settings).

## Permissions

| Permission | Why |
| --- | --- |
| `storage` | Keeps scripts, notes and settings in this Chrome profile |
| `scripting` | Adds the page bridge to tabs that were open at install or update, the drawing layer to pages that do not have their own, and the Studio layer when you switch something on |
| `system.display` | Reads the screen's work area so **Arrange windows** can place the page, dock and prompter |
| `contextMenus` | Adds the **LinearBits Creators** right-click menu |
| `https://*/*`, `http://*/*` | Lets the bridge relay dock commands to whichever page you are recording |

Chrome asks separately for the microphone or for a tab, window or screen when you start the level meter, voice follow, live captions or the prompter's own recorder. It asks for the camera, in the dock window, when you switch on the camera bubble.

The take clock reads the address and title of the recorded tab through the host permissions above. The extension does not ask for the `tabs` or `history` permission and does not read Chrome's browsing history.

## Data

| What | Where it goes |
| --- | --- |
| Scripts, script templates, setups, talking points, bookmarks, retake notes and settings | `chrome.storage.local` in this profile |
| Current dock, prompter and tab state, and the take in progress | `chrome.storage.session`, cleared when Chrome closes |
| Finished sessions (pages shown, chapters, take flags, steps), the run sheet, Studio text and saved typewriter text | `chrome.storage.local` in this profile. 30 sessions at most. Delete them in **Session → History** or in settings |
| Pages shown during a take | Noted only while the take clock runs, only for the recorded tab, and never in a private window |
| Camera bubble | Opened by the dock and shown on the recorded page through a connection inside this browser. No picture is recorded or stored, and none goes to a server or to the website |
| Page content | Read in the page to place marks and blur regions. It is not stored or sent |
| Microphone level meter | Measured in the dock. No audio is recorded or sent |
| Recordings made with the prompter's recorder | Downloaded to your computer when you stop. They are not uploaded |
| Scripts linked to a creator studio | Sent from the studio when you choose to. Later note changes go back to the matching studio tab on a trusted origin |
| Scripts not linked to a studio | Stay in this profile. If you set a studio address, that studio's page can read up to 100 of them so that you can import them |

The extension's code makes no requests to a server. Three features rely on a browser service: **Follow voice** in a script, **By voice** in points and **Live captions** in Studio use Chrome's speech recognition, and Chrome may send microphone audio to a speech service to transcribe it. Leave them off to keep audio on the device.

## Settings

Open the settings page from **Details → Extension options** in `chrome://extensions`.

| Setting | Default | Effect |
| --- | --- | --- |
| Page size when arranging | Largest 16:9 that fits | Also offers 1280 × 720 and 1920 × 1080 |
| Hide tabs and address bar | On | Arrange moves the page into its own window without browser controls |
| Keep the prompter on top | On | Pins the prompter above every app. Chrome allows one such window at a time |
| Keep the dock clear of the page | On | Shrinks a page window that would sit under the dock, on whichever edge the dock is |
| Studio address | Empty | Address of an optional LinearBits creator studio that can send scripts to the prompter |

**Session history** on the same page shows how many finished sessions are kept, saves them all as one JSON file, and deletes them all after a second press.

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

**The Studio layer is separate from the drawing engine.** [`stage-kit.js`](public/stage-kit.js) is injected only when something in Studio is switched on. It draws in a closed shadow root on the page and takes its whole state from the service worker, so a page that reloads or moves to a new address gets the same state again. It leaves the page when the dock closes or another tab is recorded. [`background-kit-tabs.js`](public/background-kit-tabs.js) keeps the list of tabs it reached, zoomed or muted in session storage, so a service worker that Chrome restarted can still put each one back.

**The dock holds the camera.** A frame inside a web page would have to ask for the camera in that website's name, and many sites forbid cameras in frames. So the dock opens the camera ([`useDockCamera.ts`](src/dock/useDockCamera.ts)) and sends the picture to the bubble's frame ([`camera.html`](public/camera.html)) over a local `RTCPeerConnection`. The frame asks the service worker for the picture, and the service worker passes the dock's offer only to a frame on the recorded tab, with the camera switched on and the dock open. The frame is a separate origin, so the page cannot read the picture. A website could put a copy of that frame on its own page, so the page kit names the frame it makes and the service worker asks the kit to confirm the name before any picture is offered.

**A take is a small log.** [`session-kit.js`](public/session-kit.js) holds the rules with no Chrome calls: what counts as a page, how chapters are folded so YouTube accepts them, and how the description is written. [`background-session.js`](public/background-session.js) keeps the take in session storage and finished sessions in local storage.

**Right-click actions send a shape, not content.** The menu sends the element's rectangle as a `focus-rect` or `zap-point` command. The bridge looks through the capture layer and widens inline targets to their block.

**Updates reach open tabs.** On install or update, the service worker injects the current bridge into tabs that are already open, because Chrome only injects content scripts on load. An unpacked install keeps running the build it loaded. `options.html` compares the running `version_name` with the one on disk and offers a reload, which is automatic with `?update=1`.

**Studio scripts are copies.** A studio on a trusted origin can send a selected script version through its content script after a click. The extension stores the copy by studio origin, account, script and version. A repeat send refreshes the text and keeps local bookmarks, retakes and edited points. Linked script text is read-only here. Note changes go to an open matching studio tab, which saves them through its own signed-in session. If the tab is closed, the notes stay local until that script opens in the studio. The extension never receives the studio's session cookie. The configured studio can also read scripts that have no studio link, to offer them for import, and its own popped-out prompter can drive the recorded tab through the `linearbits-capture-app` messages.

### Source map

| Path | Role |
| --- | --- |
| [`public/background.js`](public/background.js) | Service worker entry: dock state, message routing and commands |
| `public/background-*.js` | Layout, right-click menu, page snapshots and studio exchange. [`background-session.js`](public/background-session.js) keeps the take, [`background-kit.js`](public/background-kit.js) the Studio layer, and [`background-desk.js`](public/background-desk.js) joins the two to the dock |
| [`public/session-kit.js`](public/session-kit.js) | Take clock, pages, chapters, run sheet and the text they produce |
| [`public/stage-kit.js`](public/stage-kit.js), [`public/stage-kit-page.js`](public/stage-kit-page.js) | The Studio layer on the page, and its pointer, tidy, zoom, typewriter and step helpers |
| [`public/capture-hosts.js`](public/capture-hosts.js), [`public/capture-origins.js`](public/capture-origins.js) | Which pages can be recorded, and which origins can exchange scripts |
| [`public/content.js`](public/content.js) | Page bridge |
| [`src/tools.tsx`](src/tools.tsx) | Injected drawing engine |
| [`src/dock/Dock.tsx`](src/dock/Dock.tsx) | Dock session and capture connection. [`DockTrays.tsx`](src/dock/DockTrays.tsx) renders the tool menus with grid cells from [`dockPrimitives.tsx`](src/dock/dockPrimitives.tsx) |
| [`src/dock/DockSessionTray.tsx`](src/dock/DockSessionTray.tsx), [`DockStudioTray.tsx`](src/dock/DockStudioTray.tsx), [`DockPalette.tsx`](src/dock/DockPalette.tsx) | The Session and Studio menus, and the command search. [`useDesk.ts`](src/dock/useDesk.ts) holds their state |
| [`src/dock/shortcuts.ts`](src/dock/shortcuts.ts) | Menu and dock shortcuts. A menu cell declares its own key, which both labels it and runs it |
| [`src/dock/useDockWindow.ts`](src/dock/useDockWindow.ts) | Sizes the dock window and keeps the bar in place on each edge |
| [`src/PrompterSurface.tsx`](src/PrompterSurface.tsx) | The prompter in either window: view and script picker, and the recorder both views share |
| [`src/templates/library.ts`](src/templates/library.ts) | The ready script structures. [`fill.ts`](src/templates/fill.ts) fills in fields, [`build.ts`](src/templates/build.ts) writes the script and points for a length, and [`ScriptTemplates.tsx`](src/templates/ScriptTemplates.tsx) is the gallery. [`shelf.ts`](src/templates/shelf.ts) keeps your own under `captureScriptTemplatesV1` |
| [`src/dock/setups.ts`](src/dock/setups.ts) | Ready and saved setups (`captureDockSetupsV1`). [`useSetups.ts`](src/dock/useSetups.ts) puts one in place through the same actions as the menus |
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
| The camera bubble does not appear, and the dock says Chrome blocked the camera | The camera is not allowed for the extension | Allow the camera when Chrome asks in the dock window. If you blocked it before, allow it for the extension in Chrome's camera settings, then show the camera again |
| The camera bubble says **Starting the camera…** and stays dark | Another app holds the camera, or the computer has no network connection at all | Close the other app. The bubble was not tested with every network adapter switched off |
| A click does not zoom | The click was in a dialog or on something pinned to the window | Use the Zoom tool for those |
| The take clock shows no pages | The clock was paused, or the page is in a private window | Start the clock first. Private windows are never noted |
| The prompter is not above other apps | **Keep the prompter on top** is off, or another Picture-in-Picture window took its place | Turn the setting on and open the prompter again from the dock |
| `Unable to locate @linearbits/recording-tools …` during a build | The shared source is missing | Run `npm run prepare:sources` at the repository root |
| `CAPTURE_TRUSTED_ORIGINS accepts exact HTTPS or loopback HTTP origins.` | An entry has a path, credentials or plain HTTP | List bare origins only |
| `Outdated … in Creators ZIP. Rebuild the extension.` | A license file changed after the ZIP was built | Run the build again |
