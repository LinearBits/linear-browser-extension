# Chrome Web Store listing — LinearBits Creators

Source of truth for the store entry. Upload the package from
`extensions/creators/release/linearbits-capture-tools-<version>.zip` (built by
`npm run package -w @linearbits/extension-creators`). The package supports annotations on HTTP and HTTPS websites. Chrome internal pages, the Chrome Web Store, and file URLs are unavailable. Script exchange stays restricted to trusted LinearBits studios.

## Store listing tab

**Name:** LinearBits Creators

**Summary** (the manifest `description`, 132 characters at most):

> Annotate websites with off-camera drawing controls, highlights and a floating teleprompter for
> your screen recordings.

**Category:** Productivity › Tools · **Language:** English

**Description:**

```text
Record browser walkthroughs with the controls off camera.

LinearBits Creators puts your recording tools in a small floating dock on any edge of the screen and your script in a floating teleprompter under the camera. Both are separate windows, so a window capture of the website page (OBS Window Capture, for example) records the page and the marks you draw on it, never the controls.

DRAW ON THE PAGE
• Highlight, pen, vanishing ink and laser pointer
• Arrows, boxes, circles, lines, numbered step badges, callouts and stamps
• Eight ink colours, three widths, solid, dashed or glowing strokes
• Undo and redo; Clear annotations removes marks, spotlight, zoom and blur, and Clear everything also resets boards, overlays, the timer and hidden elements

FOCUS ATTENTION
• Spotlight a region and dim the rest; zoom into a region at 1.5×, 2× or 3×
• Magnifier, pixel ruler, reading guide and crosshair
• Cursor halo, click ripples and on-screen keystrokes

KEEP PRIVATE DETAILS OFF CAMERA
• Blur a region, or blur emails, keys and tokens on the page in one click
• Hide any element for the take, and bring it back afterwards

STAGE THE SHOT
• Whiteboard, blackboard, blueprint and dot-grid boards
• Rule-of-thirds and golden grids, 16:9, 9:16 and 4:3 safe frames
• Lower third, watermark, Big-O badge, agenda card, letterbox
• Countdown timer and stopwatch; save and recall three scenes

RIGHT-CLICK TO FOCUS
• Right-click anything on a website page: Spotlight this, Zoom to this, Frame this, Blur this or Hide this for the take

SPEAK FROM POINTS, NOT A SCRIPT
• One idea at a time: the point in large text, with its sub-points and the facts to get right beside it
• Paste an outline, or turn a script into points on your own computer, with no AI service
• Add your own take under any point while you talk
• Space moves on; at the end you see what you skipped
• Optional: points tick off as you say them (uses Chrome's speech recognition)
• Switch to the word-for-word script at any time

TELEPROMPTER ON TOP, UNDER THE CAMERA
• Floats above every app by default, from the first click, so it can sit right under your camera over the page and still never appear in a window capture
• Paste or write your script right in the floating prompter; it stays in this Chrome profile
• Play, pause, change speed and step lines from the dock or the keyboard
• Bookmark lines, mark retakes, and switch to a text-only strip
• Remove individual dock markers and undo the last removal; copy wall-clock timestamps or CSV
• Check microphone levels locally, mute the meter, or stop it to release the microphone

ONE-CLICK RECORDING LAYOUT
• Arrange puts the prompter under the camera, the page in the middle at an exact 16:9 size and the dock on the edge you chose, with no overlaps
• Optionally moves the page into a window without tabs or an address bar, and tells you exactly how many pixels to crop in OBS

KEYBOARD
• While a drawing tool is up, the page itself takes tool letters (H highlight, P pen, A arrow…), 1–8 for ink and Command+Z to undo; Esc returns to Interact
• ` folds the dock into a slim strip
• Control+Shift+D opens the dock, Control+Shift+P the prompter, Control+Shift+Space plays it or shows the next point, Control+Shift+X clears annotations (Mac; change them at chrome://extensions/shortcuts)
• In the dock, tool letters pick tools, 1–8 pick colours, C clears annotations, Shift+C clears everything, Esc returns to Interact
• Every menu and every option in it has its own key, shown on the button; ? lists them all
• Shift+an arrow key moves the dock to the bottom, top, left or right

Annotate HTTP and HTTPS websites from the separate dock. Chrome internal pages, extension store pages, and file URLs are excluded.

Recording tip: use your recorder's window capture on the website page window. A full-display capture records everything on screen, including the dock and prompter.
```

**Screenshots** (1280×800, in this order): `listing/dock.png`, `listing/menus.png`,
`listing/prompter.png`.

**Store icon** (128×128): `public/icons/icon128.png`, rendered from `icon.svg` by
`scripts/prepare-assets.mjs` during `npm run build -w @linearbits/extension-creators` (the "Highlighter" mark since 1.0.1).
Replace any promo tile that still shows the old icon.

**Homepage URL:** https://linearbits.com/capture-extension.html

## Privacy practices tab

**Single purpose:**

> Lets a creator draw on, highlight, spotlight and frame website pages and read a teleprompter
> while recording a screen video, with every control in separate windows (the teleprompter pinned
> above other apps) so the recording shows only the page and the marks.

**Permission justifications:**

| Permission | Justification |
| --- | --- |
| `storage` | Saves the creator's scripts, prompter bookmarks and retake notes, and layout settings in this Chrome profile. Nothing is sent anywhere. |
| `scripting` | Injects the extension's page bridge into website tabs that were already open when the extension was installed or updated, and its drawing layer on website pages that do not provide their own. On the selected HTTP or HTTPS page. |
| `contextMenus` | Adds the "LinearBits Creators" right-click menu on website pages (Spotlight, Zoom, Frame, Blur or Hide this, Show the dock, Clear annotations, Clear everything). Available on HTTP and HTTPS pages. |
| `system.display` | Reads the screen's work area so Arrange can place the dock, the teleprompter and the page window side by side without overlapping, and keep them on screen. |
| Host permissions `https://*/*`, `http://*/*` | The content script relays dock drawing commands and renders annotations on the selected website. Broad host access keeps the bridge available as the user changes tabs; no browsing history is collected or transmitted. |

**Remote code:** No, I am not using remote code. Every script is in the package.

**Data usage:** the extension collects none of the listed data types. It does not transmit any
user data off the device. Scripts, notes and settings stay in `chrome.storage.local`. Page
content is read only on website pages, locally, to place marks and blur regions.

Certify all three: not sold or transferred to third parties outside the approved use cases, not
used or transferred for purposes unrelated to the single purpose, and not used or transferred to
determine creditworthiness or for lending.

**Privacy policy URL:** https://linearbits.com/capture-extension.html#privacy

## Reviewer notes (Distribution / test instructions)

> Open https://linearbits.com/ and click the extension icon (or press Control+Shift+D on Mac,
> Alt+Shift+Q elsewhere). A dock window opens at the bottom of the screen. Pick Highlight and drag
> on the page to draw. Choose the Prompter button in the dock, paste any text and choose Turn into
> points or Read every word.
> No account is needed.
