# Permission justification

## `activeTab`

Reads the tab the user is actively viewing after they open the extension. It powers one-time job extraction, status display, Save, Mark applied, and Autofill without permanent access to every site.

## `scripting`

Injects the pure extraction/autofill functions after an explicit action, injects the manual **Fill login** helper strictly when the user clicks **Fill login** on an HTTPS (or loopback HTTP dev) employer login page, and registers the origin-scoped application-completion watcher after separate user consent. The watcher recognizes native submits or explicit final-application controls, but requires a matching confirmation page before recording an application. When the user turns on AI Apply, the same API injects the self-contained AI Apply page routine and the autofill function into the one background tab the runner opened for the current queued application, and nowhere else. The extension never injects an install-time all-sites content script.

## `storage`

Stores API/app settings, the bearer connection token (encrypted with AES-GCM via a non-extractable Web Crypto key in IndexedDB), the `linearJobSidePanelDefault` preference ("Always open in Side Panel"), the AI Apply on/off switch, a random runner ID, queue counts and a title/company/outcome summary of the current and last AI Apply run, cached URL status, up to five sanitized recent-job summaries, pending submit correlation, privacy-safe sync diagnostics, and the offline outbox. It also stores the local history of job pages the extension read (address, title, company, place, pay, match and visit times; never the description), reminders set on jobs, and what the user keeps in the Tools tab: snippets, checklists, scratchpad notes, parked tab sets and a focus sprint log. None of that is sent to a server. Recent summaries exclude descriptions, form values, applicant-vault data, and tokens. Portal passwords and uploaded résumé bytes are never written to storage. Pending correlations expire after 30 minutes, stale status-cache entries are pruned, and diagnostics expose counts and sync state but never the token, page URLs, or raw request errors.

## `alarms`

Retries failed idempotent outbox writes every five minutes while the browser is available, with bounded exponential backoff and jitter. Also powers scheduled candidate follow-up reminders and, only while the user has AI Apply turned on, a one-minute check of the user's AI Apply queue. Install, startup, and browser-online events also attempt a safe flush. It does not collect browsing history or wake a remote service for unrelated work. It also runs the optional once-a-day reminder for job sites the user has not opened, which is off by default, rings a reminder the user set on a job, and ends a focus sprint the user started.

## `sidePanel`

Allows the extension companion to dock into Chrome's native Side Panel so candidates can view job intelligence, take private notes, and monitor pipeline status alongside active job applications. Respects the optional `linearJobSidePanelDefault` toggle ("Always open in Side Panel") in Settings.

## `contextMenus`

Provides right-click shortcut options on job pages for instant saving, triggering autofill, or opening the job companion in the docked side panel. In a text field it also offers **Insert snippet**, which types one of the user's own saved snippets into that field and never submits a form.

## `notifications`

Delivers local system notifications when a candidate's scheduled follow-up reminder expires, and when an AI Apply run needs the user ("AI Apply needs you to finish <title> at <company>") because of a CAPTCHA, a required consent box, an email verification, or a question it cannot answer. Clicking the notification focuses that tab. It also shows the optional daily job site reminder; clicking that one opens the next job site. A reminder the user set on a job shows a notice whose click opens that job, and a focus sprint shows one notice when it ends.

## `tabs`

Allows the docked Chrome Side Panel to refresh current-job context when the user switches tabs or navigates within an active tab, and opens selected pipeline jobs or Linear Job pages in a tab when clicked. It is never used to transmit browsing history, and it records the pages of a window only when the user parks them. It also opens the job sites the user picks, up to twelve at a time in a tab group, and finds the job pages open in Chrome when the user chooses to save them together. When the user parks tabs, it lists the web pages of the current window, keeps their addresses and titles in extension storage, closes them if asked, and reopens them later; tabs in Incognito windows are left out and nothing is sent anywhere.

## `favicon`

Shows the employer's site icon on the job card from Chrome's own favicon cache (`chrome-extension://…/_favicon/`). The company domain is never sent to a third-party icon service.

## `omnibox` (`lj` keyword)

Lets the user type `lj <query>` in Chrome's address bar to search their saved Linear Job pipeline or jump directly to their Linear Job workspace.

## First-party LinearBits host permissions

Install-time `host_permissions` and the single `linearbits-bridge.js` content script are strictly limited to LinearBits' own web origins (`https://linearbits.com/*`, `https://www.linearbits.com/*`, `https://learn-dev.linearbits.com/*`, plus `http://localhost/*` and `http://127.0.0.1/*` for local development). They enable 1-click companion pairing and live runner status in the Linear Job web app without copying tokens manually, while never exposing stored tokens back to page scripts.

## Optional HTTP/HTTPS host permissions

The broad patterns declare which origins may be requested, but grant none at install time. For tracking, autofill, and manual **Fill login**, the popup requests only the configured HTTPS API origin (or loopback HTTP for development), current job-site origin (on HTTPS for Fill login), or a detected embedded ATS origin, and only from a user gesture. Persistent job-site access is needed for submit/success detection across navigation and approved embedded frames. Disabling completion detection unregisters only this extension's watcher on the active job/application origins and removes only those matching optional origin grants; unrelated API and site grants remain untouched.

AI Apply is off by default. Turning it on in the popup or side panel is a user gesture that requests `https://*/*`, because queued jobs live on employer career sites and applicant-tracking systems the extension cannot list in advance. The runner uses that access only in the background tab it opens for the claimed application: to read the page, fill the application, attach the user's résumé, create or sign into the employer-site account with server-issued credentials, type emailed verification codes, and click Apply, Next, and Submit. It never touches CAPTCHA widgets. Without the grant the runner does not claim work. The user can turn AI Apply off at any time and revoke the access in Chrome's extension settings.

"Jobs you open" has two modes, "Ask me" and "Automatic", and neither is on by default: the extension then reads a job page only when the user opens the popup there. Turning either on from the extension's own page is a user gesture that requests `https://*/*`, because people find jobs on employer careers sites the extension cannot list in advance. While a mode is on, the extension reads a page only when its address and title look like a job posting and the user has stayed on it for a few seconds, then compares it with the user's own Linear Jobs pipeline. Automatic saves a new job there, offers Undo, and moves the job to In progress or Applied when the user starts or sends its application form; Ask me saves a job only when the user presses Add. It ignores Incognito tabs, sites where the user hid Companion, and every other page, and it keeps no record of them. A job posting it reads is added to the local History, which stays in extension storage and is never sent. Switching from Automatic to "Ask me" stops jobs from being added by themselves; revoking the access in Chrome's extension settings turns both off.

## Keyboard commands

`Alt+Shift+J` opens the extension action popup through the browser-reserved `_execute_action` command. `Alt+Shift+K` toggles the Chrome Side Panel view via `_execute_side_panel`. They add no special permissions and do not read a page until the user invokes an action.

## Data-use certification summary

Job-page content, applicant-vault fields, and explicitly picked résumé uploads are used only for the extension's disclosed single purpose. Data is not sold, used for credit or advertising, or transferred to data brokers. Applicant-vault data and portal passwords are not retained by the extension; manual portal password reveals live strictly in memory for 30 seconds (and clear on tab switch, hiding, or closing the panel). AI Apply's run packet (vault, saved answers, cover letter, résumé file, employer-site password) and the verification codes it receives are held in memory for that run only and are never written to extension storage or sent anywhere except into the employer's own application form.
