# Job Companion (Google Chrome)

Standalone, dependency-free Manifest V3 Chrome extension (`0.8.4`) for capturing job posts across 26+ ATS platforms and LinkedIn hiring posts, checking each job against the LinearBits Jobs database before saving, 1-click pairing with LinearBits, switching active résumé variants, running server-backed ATS keyword scoring, generating tailored cover letters and screening-question answers, evaluating ghost-job posting health and visa/clearance policies, overlaying market salary benchmarks and company dossiers, bridging JD skills into LinearBits Learn coding & system-design prep, managing synced pipeline applications and Apply-Inbox verification codes, and explicitly autofilling forms with dry-run diff preview and 1-click undo in popup and docked Chrome Side Panel modes. Autofill never clicks or submits a form. The separate, opt-in **AI Apply runner** does submit applications on the user's behalf, one queued job at a time, and hands the tab back to the user whenever it cannot finish safely.

## Product boundary

This directory owns its package, Chrome browser manifest, tests, builds, marketplace archives, release metadata, and privacy documentation. The Linear Job web app references published store URLs and issues connection tokens without bundling this extension; the self-hosted AI Apply worker in [LinearBits/linear-bits](https://github.com/LinearBits/linear-bits-oss) loads its shared runner routines from this sibling repository (`../linear-browser-extension-oss/extensions/job-companion`).

### Adaptive companion

The popup and side panel share the app theme. Primary job actions stay visible; More job tools
contains secondary actions and panels remember their expanded state. Narrow side panels stack
cards without a minimum page width. Changing tabs clears the previous job actions while the new
posting loads. The résumé selector follows the newest response and opens the selected résumé
straight in the app's editor, including when a tailored variant is selected.

### Posting credibility

The Role tab and optional on-page companion badge rate the current posting as **Supported by
records**, **Unverified**, **Check carefully**, or **High concern**. Expand Posting credibility
for the evidence, source labels, coverage and scoring explanation; Refresh database evidence
bypasses the ten-minute lookup cache. LinkedIn job pages and extracted hiring posts use the same
rating as ATS pages. Changing posting identity or application destination invalidates the lookup.

The deterministic evidence score starts at 50 when usable evidence exists, with a maximum of 90:

- Independent public-catalog match: +25 for an exact posting identity, +15 for matching details.
  Exact and company/title/location matches are distinguished; merely similar titles earn no credit.
- Active record seen within seven days: +10; closed record: −25; last seen over 30 days ago: −10.
- Matching application host: +5; differing non-job-board hosts: −10, with a verification prompt.
- Employer-name mismatch: −15; common legal suffixes are ignored. Employer catalog presence and
  open-role count are context, never proof that a recruiter represents the company.
- Explicit payment or check-transfer wording: −40; sensitive-identity requests: −25;
  messaging-app interview wording: −15. Payment/check/identity signals cap the score at 25.

These are review heuristics, not a calibrated fraud probability, company reputation score, or
proof that a job is fake. No independent records means **Unverified**, even with no detected
warnings; sparse text with no records has no numeric rating. Saved account clips never count as
independent corroboration, and older APIs without provenance receive no corroboration credit.
Unpaired, failed, stale and unavailable data stay explicit. Remote work, staffing, undisclosed
salary, posting age and reposts are not scam penalties; talent-pool wording is shown as context.
The extension reads the currently extracted description, not recruiter messages, redirects or
private LinkedIn profile history; shortened URLs and Easy Apply destinations remain unchecked.

Warning categories follow the [FTC's recruitment scam guidance](https://consumer.ftc.gov/consumer-alerts/2023/08/scammers-impersonate-well-known-companies-recruit-fake-jobs-linkedin-other-job-platforms)
and the [FBI's employer-impersonation advisory](https://www.ic3.gov/PSA/2022/PSA220201).
Weights are product heuristics, not agency-endorsed scores. Expand the description and rescan,
compare the role on the employer's careers site, and verify the recruiter through an independently
found company contact. A credible employer can still be impersonated.

### Notes, leads, follow-ups, and pipeline

The side panel keeps pending note/tag edits scoped to each job while switching tabs, loads the server's notes and tags with the job's status, and syncs notes, tags, priority (`P1`–`P3`), job type, contract subtype (`W2`, `C2C`, `1099`, `Contract-to-Hire`, `Freelance`, `Fractional`), lead source, next action, and follow-up dates directly to the Linear Job server when tracked (with offline local cache and outbox fallback). Edits made offline queue as one update per application and the Notes panel says "Saved locally · will sync" until they land. If the role changed in Linear Job meanwhile, fields only one side changed merge on their own; when both changed the same field, the panel shows both versions with **Keep mine**, **Use Linear Job's**, and **Combine**, and nothing is overwritten until the user picks. Save and Applied send the notes with the capture, and re-check that the active tab still shows the same job before writing; if it moved on, nothing is written and the panel re-scans. The side panel also re-scans when a tab's URL changes without a reload (LinkedIn, single-page job boards). Settings → Offline queue lists Failed updates with Delete, Export, and Clear all; failed writes retry for a week (honoring `Retry-After`), not while the browser is offline, and come back when it reconnects. See [API.md](API.md#sync-conflicts-and-retries). The **Role** tab also includes a collapsible **Land this fast** playbook (speed score, zero-scraping 1-click LinkedIn decision-maker search links, warm CRM contacts at the employer, and deterministic role/type outreach scripts with optional AI polish) and an explicit active-tab **LinkedIn lead clipper** (`linkedin.com/in/...` profiles and hiring posts) that saves recruiters, staffing agencies, hiring managers, and founders straight into Network CRM. The **Track** tab renders the server-synced **Follow-Ups Due** queue (Done, Snooze 3d, Copy & LinkedIn, Polish with AI), the Daily Battle Plan top sprint move, a server-synced weekly goal, and job-type filtering (`All`, `Full-time`, `Contract`, `Part-time`) across the pipeline. Pipeline search keeps the newest response, shows load errors with a Refresh recovery path, and locks stage selectors while their update is in flight.

### Autofill stays explicit

Autofill runs only when the user presses it, fills empty fields from the applicant vault, and leaves review and submission to the user. Submit detection only observes a submission the user made.
Confirming a preview uses only the tab and form documents it inspected. If you switch tabs or the
form navigates, open a new preview before filling those fields.

Autofill uses the page's application `<form>`s. When there is none, it finds the application the
same way the runner does: a Workday step container, or controls placed directly in the page when
at least two of them ask for an email, phone, first or last name (or one is a file input) and no
password field is visible. In that case it never fills a form it judged not to be an application,
or a search box. A Workday City field gets the vault's city, or the first part of a
"City, Region, Country" location, and stays empty rather than receive the whole location.

Submit detection also covers a Submit click with no `<form>` inside a Workday step or LinkedIn's
Easy Apply dialog, LinkedIn's "Application sent" confirmation, and a full-page redirect to a
thank-you or confirmation page. A confirmation counts only while that tab has a submission
pending from the same site.

LinkedIn's radio controls can repeat the question in `aria-label` while rendering each option
beside an empty associated label. Both explicit autofill and the runner read the visible option
from that control's own row, stop before crossing another control, and leave ambiguous rows
unfilled. Existing answers remain untouched.

### AI Apply runner (opt-in)

The same runner can execute on one self-hosted Chromium worker (`services/ai-apply-worker/` in
this repository); see
[worker operation](https://github.com/LinearBits/linear-bits-oss/blob/main/docs/DEPLOYMENT.md#self-hosted-ai-apply-worker).
Successful answers are reused in memory only within the current run when the page URL,
field key, question, type, options and demographic classification are unchanged. Validation
corrections bypass that cache. No generated-answer cache is persisted in the browser profile.

The server keeps a per-user queue of jobs to apply to (`/ai-apply/*` in [API.md](API.md)). The runner is **off by default**; the popup or side panel turns it on with a user gesture that requests the optional `https://*/*` host permission. While it is on, an alarm checks `GET /ai-apply/status` every minute. If the queue has work and the web app has not paused AI Apply, the runner claims one run, opens the employer's apply page in a background tab, and works through it:

- clicks Apply / Apply now (Workday: Apply → Apply Manually); it never clicks "Apply with LinkedIn/Indeed/Seek/Google"-style buttons, and Workday's own "Autofill with Resume" choices only when nothing else exists;
- creates or signs into the employer-site account with the server-issued credentials (username is the user's apply-inbox address), then reports it with `POST …/account`;
- types emailed verification codes, or opens emailed verification links, that the server reads from the apply inbox (`GET …/verification`, polled every 5 s for up to 3 minutes);
- fills with `fill.js`, attaches the résumé (and a cover letter file or text), asks `POST …/answers` only for required fields that are still empty, then clicks Next / Continue / Save and Continue / Review and finally Submit;
- detects the confirmation (the ATS success phrases it shares with `watcher.js`), reports `submitted`, and closes the tab.

It hands off with `needs_user`, makes the tab active, focuses its window, and shows "AI Apply needs you to finish <title> at <company>" when:

| Reason | When |
|--------|------|
| `captcha` | A visible reCAPTCHA, hCaptcha, Turnstile, Arkose or other challenge blocks the page, including employer declarations that a person is completing the application themselves. The runner never clicks, types into, or answers these controls; manual autofill also leaves human-completion declarations untouched. On a form it fills other eligible fields first and stops before Submit. |
| `consent` | A required consent, privacy, or terms box and `packet.policy.acceptRequiredConsents` is not `true`. Optional marketing boxes are never ticked. |
| `verification` | No verification email arrives within 3 minutes, or the code is rejected twice. |
| `unknown-field:<label>` | A required field the server answers with source `none`, an option that does not match, a required file other than the résumé, or a field the form still rejects after one fix attempt. |
| `account`, `account-site`, `stuck`, `no-submit-button` | The site rejects the account, the sign-in form is off the job's origin and known ATS hosts, the page stays unchanged after a completed Next/Submit click, or there is no Next/Submit control. |
| `uncertain-submit` | Submit was clicked but no confirmation was seen. Every ending after Submit other than a confirmed submission reports this — no result from Chrome, the 8-minute limit, an error, the page limit, turning AI Apply off, the user closing the tab, or recovery after a service-worker restart. The runner leaves the tab open and focused for review and never clicks Submit twice. |
| `job-board` | The claimed apply URL or the tab is on a job board (LinkedIn, Indeed and its country sites, Glassdoor, ZipRecruiter, SEEK, XING — matched by registrable domain), the employer's Apply link points to one, or the page's only way in is a job board's apply button. Those apply through the user's own account there, so the runner never automates them. A page whose only way in is another third-party sign-in ("Apply with Google") hands off as `account`. |

EEO and demographic fields are filled only from the vault's own values, and a server answer for them is accepted only from source `profile` or `library`, never `ai`. Chrome can leave an injected script pending when a native form submission navigates; the runner watches the tab URL independently so it can inspect the confirmation. If neither the script nor a URL change resolves within 30 seconds, it hands off instead of retrying the click. The runner caps a run at `packet.policy.maxPages` page transitions and 8 minutes (`failed`, reason `timeout`), sends a heartbeat event after 45 seconds without one (so events are never more than about a minute apart), closes the tab and stops when the web app cancels the run (`409`), reports `failed` / `closed` if the user closes the tab, and pauses claiming for an hour after `402` (out of application credits). After Submit, all of these become `needs_user` / `uncertain-submit` and the tab is kept. Turning the runner off mid-run leaves the tab open and finishes the run as `needs_user` / `stopped`. A `403 insufficient_scope` from any `/ai-apply/*` route turns the runner off with pause reason `scope` ("This browser's Linear Job connection doesn't allow AI Apply. Re-pair from Linear Job → AI Apply → Setup."), shown in the popup, side panel, and the web app; the toggle explains the same when the bootstrap's `scopes` lack `apply:run`. The action badge reads **AI** while a run is active.

## Web app bridge

`linearbits-bridge.js` relays `window.postMessage` commands (channel `linear-job-companion`) from first-party LinearBits pages to `bridge:*` handlers in `background.js`; the web side is `../linear-job-oss/web/apps/jobs/shell/hub/shared/useCompanionBridge.ts`. On production LinearBits the store build injects it only into the Jobs app (`https://linearbits.com/jobs*`, `https://www.linearbits.com/jobs*`), and both the bridge and the background refuse other paths; development and self-hosted builds keep their whole origin. A page that reaches `/jobs` by client-side navigation from another LinearBits path gets the bridge after its next full load.

The `/jobs` path limit is defense in depth only, not isolation: other LinearBits apps share the origin, and any same-origin page can open a `/jobs` window or `pushState` its way to a `/jobs` URL. What actually protects a paired browser is the click requirement, token verification, and the account/server lock below. Real isolation arrives with single-use pairing codes (Phase 2.9).

The bridge stamps every message with `userActivation` (`navigator.userActivation.isActive` in the page's frame), replacing any value the page sent. `pair`, `setAiApplyRunner` with `enabled: true`, and `runAiApplyNow` while the runner is off are refused with "Click the button again to confirm." unless the message arrived within the click's activation window (about 5 seconds), so the web app must send them straight from the button's click handler. Turning the runner off and nudging a running runner need no gesture; `setAiApplyRunner` with `enabled: true` and no gesture is a no-op success only while the runner is already on, and `runAiApplyNow` decides inside the runner, so a gesture-less nudge can never turn back on a runner the user just stopped. A page can never switch the extension to another account or API base: `pair` refuses while connected elsewhere ("Disconnect in the extension first"), and `confirmSwitch` / `force` are ignored. On an install from before account IDs were stored, `pair` with a different token re-pairs another account only when the old token answers `401`; a network error, timeout, `429`, or `5xx` refuses ("Could not confirm which account…"). A same-account token change waits until any AI Apply run settles, and drops the cached bootstrap (and its scopes) so the new token's own scopes apply.

`pair` verifies the token once with `GET /bootstrap`, saves it, caches that bootstrap, and replies right away; the AI Apply status refresh (and the "Pair Chrome, then run now" auto-enable) follows in the background.

| Command | Payload | Reply |
|---------|---------|-------|
| `ping` | `{ theme?: 'light' \| 'dark' }` — stored as `linearJobAppTheme` for the popup's Auto theme | connection, AI Apply fields (including `aiApplyPauseReason`, `'scope'` when the connection lacks `apply:run`), `capabilities: ['openJob', 'companionStats', 'themeSync', 'followUpSync', 'fastTrack', 'personClipper']`, and when paired `companion: { weekApplied, weeklyGoal, appliedToday, streak, followUpsDue, snippets, outbox }` (counts only) |
| `pair` | `{ token, apiBase, appBase }` — `apiBase` must be LinearBits or the page's own (loopback) origin; needs a user gesture; re-pairs only the same account and API base | `{ paired, connected, … }` |
| `openJob` | `{ url, handoff?: { jobId?, applicationId?, title?, company?, employmentType?, contractType?, resumeId?, tab?, openFastTrack? } }` (http/https) | opens the side panel (user gesture), stores the sanitized short-lived handoff in session storage, and opens the posting in a new tab: `{ opened, sidePanel }` |
| `openSidePanel`, `setAiApplyRunner`, `runAiApplyNow`, `focusRunTab` | see `background.js` | |

The web app feature-detects through `capabilities`, so older extension versions simply hide the new UI.

## Published listing

| Browser | Status | URL |
|---------|--------|-----|
| Google Chrome | Public | https://chromewebstore.google.com/detail/linear-job-companion/lcjpmhejmdalhfmnomhkiaknlhdahfig |

Learn's Jobs pages read each store's listing from Site Config → Jobs (`jobs.extensionStores` in the site config). A store left empty there falls back to the build's `VITE_JOB_EXTENSION_<BROWSER>_URL`, and Chrome then to the published listing above (`web/src/lib/integrations/extensionStores.ts`).

## Local development

```sh
cd extensions/job-companion
npm run check
npm test
npm run test:chrome
npm run build
```

`npm run test:chrome` builds the test extension and Chrome profile in a temporary directory.

Load `dist/chrome/` in Google Chrome developer mode (`chrome://extensions`). Pair in 1 click from `https://linearbits.com/jobs` (**Connect Companion in 1 Click**) or paste a connection token generated in Jobs → AI Apply → Setup (`https://linearbits.com/jobs/apply/ai?view=setup#extension`; the old `/jobs/apply/settings#extension` link redirects there) into the Settings tab.

Production defaults are `https://linearbits.com` (API, served same-origin under `/api/extension/v1/*`) and `https://linearbits.com/jobs` (the Jobs app in Learn); both remain configurable for local or self-hosted development. The API accepts the extension's `chrome-extension://` Origin because every call carries its `ljx_` bearer token.

For one-click pairing on a self-hosted site, build an unpacked extension for its public Learn origin.
Use HTTPS for hosted workspaces or HTTP for localhost and 127.0.0.1.

```bash
JOB_COMPANION_WORKSPACE_ORIGIN=https://learn.example.org npm --prefix extensions/job-companion run build
```

Load `extensions/job-companion/dist/chrome/` in Chrome. The build sets the default API and Jobs URLs and scopes the built-in pairing bridge to that origin, including its port. The site must serve the Jobs API on that origin.

The source `manifest.json` is also loadable in Google Chrome during development. Marketplace packages use an isolated build directory so they include the PNG icons and a classic bundled service worker. The icons are rendered from `assets/icon.svg` into `assets/icons/` with `npm run icons` (it uses `sharp` from the workspace); run it after editing the SVG and commit the PNGs, and the build copies them.

## Release commands

```sh
npm run release:check
npm run package
```

- `npm run package` creates a versioned Chrome archive plus `SHA256SUMS` in the ignored `artifacts/` directory, preserving earlier versioned archives. Development and custom workspace archives default to `.local/development/` and `.local/workspace/`. Use `JOB_COMPANION_PACKAGE_DIR` to choose a different output directory. The marketplace directory is reserved for production builds. Pushing a `v*` tag runs `.github/workflows/release.yml`, which attaches the archives and checksums to the GitHub release.
- `npm run media:check` strictly validates the seven real screenshot and promotional PNGs defined in `store/media/spec.json`.
- `store/` contains listing copy, privacy text, permission rationale, and the release checklist.
- `store/chrome-submission.md` maps every Chrome Web Store console field to its source and records the published extension ID.

## Files

- `background.js` — service-worker composition, API client, connection state, status cache, sender authorization, message dispatch, and AI Apply lifecycle wiring. Feature controllers receive their browser/storage/API dependencies explicitly.
- `background-outbox.js` — serialized offline queue, retries, locks, and dead letters; `background-outbox-ops.js` — pure queue-entry merging and retry classification; `background-sync-model.js` — pure byte budgets, `Retry-After` parsing, and three-way merge of queued edits; `background-sync.js` — per-application PATCH queue, conflict prompts, and the Failed updates list; `background-tracking.js` — origin-scoped tracking and explicit autofill/preview/undo; `background-features.js` — activity log, notes, reminders, résumés, ATS fit, and pipeline APIs; `background-surfaces.js` — pairing, overlays, menus, side-panel broadcasts, and notifications; `background-helpers.js` — pure normalization and validation.
- `ai-apply.js` — AI Apply runner: queue polling, `runNow` immediate dispatch, claim, per-run state machine, step telemetry ring buffer, résumé download, account/verification/answers/events/finish calls, hand-off, badge, and notifications.
- `ai-apply-helpers.js` — runner validation, timing defaults, retryable HTTP transport, state reporting, notifications, and shared binary-attachment downloads.
- `ai-apply-page.js` — self-contained page routine the runner injects into its own tab: page classification (confirmation, CAPTCHA, verification, sign-in/sign-up, form, job page), apply/next/submit clicks, account and code entry, file attachment, EEO and consent handling, question collection, answer application, and validation-error capture.
- `extract.js` — page extraction across 26 ATS platforms and job boards, canonical URL logic, ghost-job posting health (`postingHealth`), visa/clearance policy radar (`policySignals`), hiring contact extraction (`contacts`), clean Markdown snapshot generation (`snapshotMarkdown`), and multi-card feed scanning (`extractFeedJobCards`).
- `fill.js` — isolated autofill routine across 20+ ATS field maps with custom field rules, dry-run diff preview (`dryRun` / `returnPreview`), selective field filling (`selectedFieldKeys`), and 1-click `undoLastAutofill()`.
- `learn-prep.js` — deterministic skill & seniority mapper linking extracted JDs to LinearBits Learn DSA patterns, tech drills, Memory Rooms, Mock Interviews, and Company Prep.
- `companion-kit.js` — pure helpers shared by the popup (classic script), the service worker (side-effect import, bundled first by `scripts/build.mjs`), and the tests: week/streak stats, the bridge's count-only `companionSummary`, follow-up due labels, role-aware outreach drafts, salary period conversion, the CSV job-search log and weekly recap, share-link cleanup, accents, and the What's-new list. Published as `globalThis.LinearJobKit`; no DOM or `chrome.*` access.
- `linearbits-bridge.js` — narrow first-party content script (the Jobs app on `linearbits.com` and `www.`; `learn-dev.`, `localhost`, `127.0.0.1` in development builds) powering 1-click browser pairing and live presence without exposing stored tokens to page JS.
- `job-overlay.js` — opt-in Shadow-DOM floating companion pill, focused-field `"Draft with Linear"` copilot chip, feed card duplicate badges, and `requestAnimationFrame`-batched JD keyword highlighter registered only on granted job origins.
- `watcher.js` — dynamically registered, origin-scoped application-completion detector.
- `popup.html` / `popup.css` / `popup.js` / `theme-init.js` — compact workspace: sticky app bar (connection dot, offline-queue and AI Apply chips), a job card with the fit ring, pay/workplace/level/deadline chips, the next best action, and four tabs (`Role` · `Apply` · `Track` · `Settings`) built from collapsible one-line sections that remember their open state. `Track` holds the weekly goal, day streak, and follow-ups due (from `linearJobActivityV1` and `linearJobReminders`); `Apply` holds the AI Apply runner, résumé, ATS fit, cover letter, screening answers, quick-copy snippets (`linearJobSnippetsV1`, local only), and the apply inbox. `theme-init.js` marks the surface (`popup` = fixed 400px, `panel` = fluid with two columns from 560px) and applies the saved theme, the LinearBits app theme (Auto), and the accent (`data-accent`) before first paint. Colors come from the Jobs app's hue tokens: `--a`/`--a-2` for the chosen accent and `[data-hue]` → `--h`/`--h-2` per section. Also: `⌘K` command palette, `1`–`4` tab keys, `L`/`N`/`O` and `Alt+1`–`9` shortcuts, autofill preview `<dialog>`, status toasts with Undo, confetti (off under reduced motion), and `light-dark()` theming.
- `popup-format.js` — DOM-independent formatting and field metadata; `popup-insights.js` — role analysis and research; `popup-apply.js` — application tools and runner polling; `popup-track.js` — notes, recent jobs, pipeline, reminders, appearance, and command palette. `popup.js` composes these controllers with the shared session state; `popup.html` loads the helper scripts before it.
- `manifest.json` — Chrome MV3 source manifest with narrow first-party host permissions, optional external site permissions, `lj` omnibox, side panel, context menus, and notifications.
- `scripts/` — validation, deterministic builds, packaging, and icon generation.
- `tests/` — Node, Vitest, and real Google Chrome CDP E2E (`tests/browser/realChrome.e2e.mjs`) suites covering extraction, autofill, sender authorization, background reliability, popup UI, AI Apply, and live browser execution.

## Security and privacy invariants

- Connection tokens live only in extension-local storage and are sent solely to the configured API origin as bearer tokens.
- Applicant-vault data is fetched only when autofill is pressed and is not persisted by the extension. Saved answers from `GET /bootstrap` are kept only in `chrome.storage.session` (or the service worker's memory), never on disk, and refetched when needed; the cached profile summary on disk is deleted on Disconnect and is never archived with an account. An AI Apply run packet (vault, answers, cover letter, résumé bytes, site password) lives only in the service worker's memory for that run; local storage keeps the runner ID, the on/off switch, queue counts, and a title/company/outcome summary of the active and last run.
- Autofill never changes existing form values, hidden inputs, password fields, search boxes, or file inputs. AI Apply attaches only the résumé and cover letter to file inputs and types the site password only into password inputs inside the same sign-in / sign-up form as the username field, on an https page of the job's own apply origin or a known ATS host.
- Events and outcomes sent to Linear Job carry a step, a short description, and the page URL without its query string; never a password or verification code.
- The watcher observes application-form submit/click and success signals; it never prevents, triggers, or repeats a submission, and it ignores the AI Apply runner's tab, which reports its own outcome.
- Job-site access is optional. Tracking is origin-scoped; AI Apply requests `https://*/*` only when the user turns it on. There is no install-time all-sites content script.
- Disconnect removes the token and the cached profile, and keeps queued updates, rejected updates, and notes (also inside archived accounts) so re-pairing the same account restores them. Settings → "Disconnect and erase local data" removes every account-scoped key and every archived account after a second confirming click that states how many queued updates would be lost; like Disconnect, it waits until AI Apply is paused and idle.
- Web pages can pair, turn on, or start AI Apply only from a real click on the Jobs app, and can never move the extension to another account or API base.
- AI Apply never automates job boards, never clicks job-board or SSO apply buttons, and after Submit never closes the tab or reports anything but a confirmed submission or `uncertain-submit`.
- Inbox verification links open only over HTTPS and only when the server marked the sender verified (`senderVerified === true`); any other sender's code is shown with a warning and no link.
- A disconnected install keeps no cached bootstrap: it is deleted on startup when there is no connection token.

See [API.md](API.md) for the server contract and [store/privacy-policy.md](store/privacy-policy.md) for the user-facing policy.
