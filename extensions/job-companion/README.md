# Job Companion (Google Chrome)

Standalone, dependency-free Manifest V3 Chrome extension (`0.9.1`) designed as the lean browser companion to Linear Job: capturing job posts across 26+ ATS platforms and LinkedIn hiring posts, checking each job against the LinearBits Jobs database before saving, 1-click pairing with LinearBits, switching active résumé variants, running server-backed ATS keyword scoring, evaluating ghost-job posting health and visa/clearance policies, surfacing Apply-Inbox verification codes and portal logins, explicitly autofilling forms with dry-run diff preview and 1-click undo in popup and docked Chrome Side Panel modes, and linking directly into Linear Job for deeper workflows (comp bands, companies, network CRM, interviews, cover letters, answer library, inbox threads, pipeline, follow-ups, and work search log). Autofill never submits a form; it clicks only the dropdown options it fills and, when you approve it, "Add another" for work history or education. The separate, opt-in **AI Apply runner** does submit applications on the user's behalf, one queued job at a time, and hands the tab back to the user whenever it cannot finish safely.

## Product boundary

This directory owns its package, Chrome browser manifest, tests, builds, marketplace archives, release metadata, and privacy documentation. The Linear Job web app references published store URLs and issues connection tokens without bundling this extension; the self-hosted AI Apply worker in [LinearBits/linear-bits](https://github.com/LinearBits/linear-bits) loads its shared runner routines from this sibling repository (`../linear-browser-extension/extensions/job-companion`).

### Adaptive companion

The popup and side panel open on **Role** with the sections collapsed. A link from Jobs can
open the requested tool directly and carry over a selected résumé. Without a posting, the
companion offers to connect or find jobs. On a posting, the main action changes from **Save
to pipeline** to **Mark applied**, then **View application** when the application ID is known.
The stage menu updates the tracked role. Use **More job actions** (•••) to highlight skills, edit details, copy a clean link, or copy a summary.

- **Role** shows the company, job title, pay, posting date and the employer's website, then the **Match** card: the résumé match percentage, the skills you have, and the skills missing from your résumé. **Save to pipeline** keeps all of it with the role; **AI Apply** and **Apply manually** sit below it. Expand **Job details**, **Credibility**, or **Visa & eligibility** for evidence (an eligibility conflict promotes **Visa & eligibility** above job details). Links jump to **Salaries**, **Companies**, **Network**, and **Interviews** in Linear Jobs.
- **Apply** starts with **Assisted Apply** (an inline **Résumé version** switcher showing all base résumés and tailored variants with role filtering, best-fit recommendation, live attached-version badge, **Set default / PDF / DOCX / Tailor in app** actions, **Open Apply page** when a posting links out, **Smart Fill & Attach**, and **Applied +3d / +7d / custom follow-up** logging back to LinearJob with an **Open in LinearJob** card), **LinearJob login & portal** (copy your apply email, username, and shared or saved site password; explicit **Fill login** on HTTPS pages with hostname confirmation; **Save for this site** back to LinearJob), **Finish this form**, **ATS fit**, **AI Apply**, and **Apply codes & address** (copy your apply address and verification OTP codes, with deep-links to read and reply to recruiter threads in Linear Job → Inbox). Deep-links open the Writing Kit (**Cover letters**, **Answers**, **Templates**) in Linear Job.
- **Track** shows the weekly goal ring, streak, **Follow-ups due** (Done, +3d), quick notes/tags with conflict resolution, and up to five recent roles, with deep-links to **Pipeline**, **Follow-ups**, and **Work Search Log** in Linear Job.
- **Settings** holds the connection, appearance, **Always open in Side Panel** & on-page helpers, autofill rules and offline queue.

Changing browser tabs clears actions and any open autofill preview while the next page loads.
The panel follows pairing, queue and stage changes from the other surfaces. On sites where
on-page helpers are enabled, the compact control offers Save on a listing and Autofill on
a form. Expand it for posting details, more actions and site preferences.

### Ask me, or automatic

**Jobs you open** on the Role tab (and on the Jobs home page) sets how a job reaches the pipeline.

- **Ask me**: Companion checks a job the user stays on for four seconds, shows its match and offers **Add**. Nothing is added until the user says so; when an application is sent for a job that is not saved, Companion offers to add it as applied.
- **Automatic**: that job is added with its link, company, website and résumé match, and the page shows **Undo**. Starting or sending its application form there moves it to In progress or Applied.

The check runs on tabs that look like a job page, on an ATS, a job board or a careers site. It never runs on Linear Jobs itself, in Incognito, on an AI Apply tab, or on sites where Companion is hidden. Choosing a mode opens `capture-mode.html` when it is needed, whose button asks Chrome for the optional `https://*/*` access. Until a mode is chosen (stored as `manual`), and again once that access is removed in Chrome, no page is read by itself: the user opens the popup and presses **Save to pipeline**.

In both modes the lookup sends the page's title, company and place, so a job saved from another website is recognized: Companion says when it was saved or applied to and where it first came from, and never adds it twice. When the match is unsure (another posting of the same role, or a missing place) it asks **Same job** or **Add as new**. Automatic mode adds nothing while Linear Jobs cannot be reached, and does not add back a job the user undid or removed. Job-board search results mark the jobs already in the pipeline the same way.

Nothing is put in a page, read from it or sent before the user has stayed on it in the window they are using. A notice's buttons act only on the job the notice named, and a notice is dropped when the page moves to another job.

### Posting credibility

The Role tab and optional on-page companion badge rate the current posting as **Supported by
records**, **Unverified**, **Check carefully**, or **High concern**. Expand **Credibility**
for evidence, source labels, coverage and a scoring explanation. **Refresh database evidence**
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

### Notes, sync, and follow-ups

The side panel keeps pending note/tag edits scoped to each job while switching tabs, loads the server's notes and tags with the job's status, and syncs notes, tags, and follow-up dates directly to the Linear Job server when tracked (with offline local cache and outbox fallback). Edits made offline queue as one update per application and the Notes panel says "Saved locally · will sync" until they land. If the role changed in Linear Job meanwhile, fields only one side changed merge on their own; when both changed the same field, the panel shows both versions with **Keep mine**, **Use Linear Jobs version**, and **Combine**, and nothing is overwritten until the user picks. Save and Applied send the notes with the capture, and re-check that the active tab still shows the same job before writing; if it moved on, nothing is written and the panel re-scans. The side panel also re-scans when a tab's URL changes without a reload (LinkedIn, single-page job boards). Settings → Offline queue lists Failed updates with Delete, Export, and Clear all; failed writes retry for a week of online failing time (honoring `Retry-After`; days with Chrome closed or offline do not count), not while the browser is offline, and come back when it reconnects. When a flush changes applications, open Linear Jobs tabs get an `applicationsChanged` event and refresh. See [API.md](API.md#sync-conflicts-and-retries). The **Track** tab renders the server-synced **Follow-Ups Due** queue (Done, +3d) and weekly goal ring (weekly goal, applied this week, applied today and the streak come from `GET /daily-plan`; the local activity log is used only when the server cannot be reached). Deeper workflows—pipeline management, follow-up history, outreach templates, Network CRM, interview prep, cover letters, screening-answer library, company dossiers, comp bands, and weekly goal settings—live directly in Linear Job and are linked from each tab. The right-click **Clip Selected Contact to Linear Job CRM** menu remains available for quick text-selection capture straight into Network CRM.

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

Autofill and the runner share one field engine (`field-engine.js`, `field-widgets.js`): scope
detection, labels (`<label>`, `aria-labelledby`, the question beside a field, shadow DOM), group
questions, custom dropdowns and typeaheads, and file attachment. A typeahead counts as filled only
when one of its options matches the vault value and stays selected; otherwise it is cleared and
listed as unfinished. The vault's first, last and preferred name, notice period, languages,
certifications, work history and education fill their own fields. Work history and education fill
the entries a page shows; preview lists "Add N entries" as its own row, and autofill clicks the
section's Add button only on a plain autofill or when that row is selected.

The **Finish this form** section of the Apply tab lists what the last fill or preview left: empty
questions (required ones marked), files to attach, consents and EEO questions, each with **Go to
field**. **Answer required questions** drafts answers through `POST /answers/suggest` for required
questions only, never for EEO, demographic or consent questions (one pattern in
`field-engine.js`, at least as broad as the server's), and shows where each answer came from. You
check, edit and fill them; after the page shows a confirmation, **Save N answers to library**
posts the ones not already in your library to `POST /answers`; demographic answers are never
filled or saved from there. **Attach résumé / cover letter** fills the résumé and cover-letter
uploads of the document you are working in (the last one you previewed, filled or jumped into),
marks them "goes here", and names the fields and the job when it is done. The cover letter goes
only to the job it was written for and is cleared when you inspect another job. Other uploads
(transcript, portfolio) are listed as "Other upload" and get the résumé only when you pick one.
Every action runs only in the document it inspected, while it still shows the same page.

A careers page that only wraps an embedded ATS reads the posting from the ATS frame. ADP,
Paylocity, UKG, Dayforce, Avature and Teamtailor frames count as embedded application frames, so
the popup asks for access to them and autofill probes them. The "Draft with Linear" chip also
works in embedded frames and shadow DOM, and its toast offers **Undo** until you edit the draft.

### AI Apply runner (opt-in)

The same runner can execute on one self-hosted Chromium worker (`services/ai-apply-worker/` in
this repository); see
[worker operation](../../services/ai-apply-worker/README.md).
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
| `verification` | No verification email arrives within 3 minutes, the code is rejected twice, or the emailed link is not on the apply site's own domain or ATS tenant (links on multi-tenant hosts such as Google Forms, SharePoint, or Typeform are never opened). |
| `review-before-submit` | The server answered the pre-Submit event with `409 review_required`: the user reviews the answers in Linear Jobs first. Submit is not clicked and the tab stays open. |
| `unknown-field:<label>` | A required field the server answers with source `none`, an option that does not match, a required file other than the résumé, or a field the form still rejects after one fix attempt. |
| `account`, `account-site`, `stuck`, `no-submit-button` | The site rejects the account, the sign-in form is off the job's origin and known ATS hosts, the page stays unchanged after a completed Next/Submit click, or there is no Next/Submit control. |
| `uncertain-submit` | Submit was clicked but no confirmation was seen. Every ending after Submit other than a confirmed submission reports this — no result from Chrome, the 8-minute limit, an error, the page limit, turning AI Apply off, the user closing the tab, or recovery after a service-worker restart. The runner leaves the tab open and focused for review and never clicks Submit twice. |
| `job-board` | The claimed apply URL or the tab is on a job board (LinkedIn, Indeed and its country sites, Glassdoor, ZipRecruiter, SEEK, XING — matched by registrable domain), the employer's Apply link points to one, or the page's only way in is a job board's apply button. Those apply through the user's own account there, so the runner never automates them. A page whose only way in is another third-party sign-in ("Apply with Google") hands off as `account`. |

EEO and demographic fields are filled only from the vault's own values, and a server answer for them is accepted only from source `profile` or `library`, never `ai`. Chrome can leave an injected script pending when a native form submission navigates; the runner watches the tab URL independently so it can inspect the confirmation. If neither the script nor a URL change resolves within 30 seconds, it hands off instead of retrying the click. The runner caps a run at `packet.policy.maxPages` page transitions and 8 minutes (`failed`, reason `timeout`), sends a heartbeat event after 45 seconds without one (so events are never more than about a minute apart), closes the tab and stops when the web app cancels the run (`409`), reports `failed` / `closed` if the user closes the tab, and pauses claiming for an hour after `402` (out of application credits). After Submit, all of these become `needs_user` / `uncertain-submit` and the tab is kept. Turning the runner off mid-run leaves the tab open and finishes the run as `needs_user` / `stopped`. A `403 insufficient_scope` from any `/ai-apply/*` route turns the runner off with pause reason `scope` ("This browser's Linear Job connection doesn't allow AI Apply. Re-pair from Linear Job → AI Apply → Setup."), shown in the popup, side panel, and the web app; the toggle explains the same when the bootstrap's `scopes` lack `apply:run`. The action badge reads **AI** while a run is active.

Answers the user approved in Linear Jobs (`packet.approvedAnswers`) are typed exactly as approved and never re-drafted. If the user turns on **Save screenshots of the review and confirmation pages as proof** (off by default, in the Apply tab), the runner uploads a screenshot just before Submit and on the confirmation page (`POST …/proof`), but only when its tab is the active tab of a focused window; it never captures another page. Chrome's `tabs.captureVisibleTab` works on a background-opened tab only with the `<all_urls>` permission (the `https://*/*` grant AI Apply already has is not enough, and `activeTab` never covers the run tab), so the switch requests that optional permission from its click; declining leaves it off. If the permission is revoked in Chrome, nothing is captured and the switch turns off the next time the popup opens. A server that needs a newer extension answers `426 upgrade_required`, and the runner pauses with "Update Job Companion…" until Chrome updates it. A post-Submit `409` from a heartbeat still lets the runner report a confirmation the page shows. An unsent finish keeps retrying even while AI Apply is off.

## Web app bridge

`linearbits-bridge.js` relays `window.postMessage` commands (channel `linear-job-companion`) from first-party LinearBits pages to `bridge:*` handlers in `background.js`; the web side is `../linear-job/web/apps/jobs/shell/hub/shared/useCompanionBridge.ts`. On production LinearBits the store build injects it only into the Jobs app (`https://linearbits.com/jobs*`, `https://www.linearbits.com/jobs*`), and both the bridge and the background refuse other paths; development and self-hosted builds keep their whole origin. A page that reaches `/jobs` by client-side navigation from another LinearBits path gets the bridge after its next full load.

The `/jobs` path limit is defense in depth only, not isolation: other LinearBits apps share the origin, and any same-origin page can open a `/jobs` window or `pushState` its way to a `/jobs` URL. What actually protects a paired browser is the click requirement, the confirmation in the extension's own window, single-use pairing codes, token verification, and the account/server lock below.

The bridge stamps every message with `userActivation` (`navigator.userActivation.isActive` in the page's frame), replacing any value the page sent. `pair`, `listJobTabs`, `scanTabJobs`, `importJobs`, `setCaptureMode` with `automatic`, `setAiApplyRunner` with `enabled: true`, and `runAiApplyNow` while the runner is off are refused with "Click the button again to confirm." unless the message arrived within the click's activation window (about 5 seconds), so the web app must send them straight from the button's click handler. Turning the runner off and nudging a running runner need no gesture; `setAiApplyRunner` with `enabled: true` and no gesture is a no-op success only while the runner is already on, and `runAiApplyNow` decides inside the runner, so a gesture-less nudge can never turn back on a runner the user just stopped. A page can never switch the extension to another account or API base: `pair` refuses while connected elsewhere ("Disconnect in the extension first"), and `confirmSwitch` / `force` are ignored. On an install from before account IDs were stored, `pair` with a different token re-pairs another account only when the old token answers `401`; a network error, timeout, `429`, or `5xx` refuses ("Could not confirm which account…"). A same-account token change waits until any AI Apply run settles, and drops the cached bootstrap (and its scopes) so the new token's own scopes apply.

`pair` takes a single-use `pairingCode` (valid for 60 seconds, redeemed with `POST /tokens/redeem`) or a legacy `connectionToken`, and verifies it once with `GET /bootstrap`. A re-pair of the same account is saved at once. A first pair, or a code for another account, opens the extension's own `pair-confirm.html` window ("Connect Job Companion to <email>?", using only the bootstrap's sign-in `accountEmail`, with **Connect** and **Cancel**; neither is focused, input in the first 800 ms is ignored, and Connect takes only a pointer click or a fresh Enter); the page gets `{ paired: false, pendingConfirmation: true }` and then a `connectionChanged` event. The page can never answer that window. After saving, the AI Apply status refresh (and the "Pair Chrome, then run now" auto-enable, skipped if the user turned AI Apply on or off meanwhile) follows in the background; the old token is revoked with `DELETE /tokens/current`.

Runner commands (`setAiApplyRunner`, `runAiApplyNow`, `focusRunTab`, `getRunSnapshot`) must carry the `accountFingerprint` from `ping`; a missing or different value is refused with "This Chrome is connected to a different Linear Jobs account." The extension posts `{ channel, source: 'linearbits-extension', type, bridgeId, ids? }` events to the Jobs page: `applicationsChanged` (with the changed application `ids`) after a sync, and `connectionChanged` after a confirmed pair.

| Command | Payload | Reply |
|---------|---------|-------|
| `ping` | `{ theme?: 'light' \| 'dark' }` — stored as `linearJobAppTheme` for the popup's Auto theme | connection, AI Apply fields (including `aiApplyPauseReason`: `'scope'` when the connection lacks `apply:run`, `'update'` after `426`), `version`, `capabilities` (`openJob`, `companionStats`, `themeSync`, `followUpSync`, `pairing-codes`, `connectionInfo`, `accountFingerprint`, `applicationsChanged`, `listJobTabs`, `scanTabJobs`, `importJobs`, `captureMode`), `captureMode` (`'manual'` or `'automatic'`, when paired), `needsReconnect`, `connectionId`, `accountFingerprint`, and when paired `companion: { weekApplied, weeklyGoal, appliedToday, streak, followUpsDue, snippets, outbox, countsSource }` (counts only, from the server's daily plan when available) |
| `pair` | `{ pairingCode?, connectionToken?, apiBase, appBase, deviceName? }` — `apiBase` must be LinearBits or the page's own (loopback) origin; needs a user gesture | `{ paired, pendingConfirmation?, connected, needsReconnect, connectionId, accountFingerprint, … }` |
| `openJob` | `{ url, applicationId?, handoff?: { jobId?, applicationId?, title?, company?, employmentType?, contractType?, resumeId?, tab? } }` (http/https) | opens the side panel (user gesture), stores the sanitized short-lived handoff in session storage, and opens the posting in a new tab: `{ opened, sidePanel }`. That tab, and tabs it opens, save to that application for 6 hours, but only captures of the same posting (the opened URL, the catalog job, or the handoff's company and title); another posting ends the handoff. |
| `applicationsChanged` | `{ ids: string[] }` — the web changed these applications | drops the extension's cached status for them: `{ dropped }` |
| `listJobTabs` | — ; needs a user gesture | up to 20 open tabs that look like job pages (an ATS host, a job board's job path, or a job-like path with a job-like title; never developer or cloud consoles such as GitHub, GitLab, Google Cloud, Azure, AWS, Vercel or Jenkins): `{ tabs: [{ id, title, host }] }` (no URLs) |
| `scanTabJobs` | `{ tabId }` from `listJobTabs`; needs a user gesture | the tab's job cards (or its single posting) with a catalog match for each: `{ tab, jobs, matches }` |
| `importJobs` | `{ jobs }` from `scanTabJobs`; needs a user gesture | saves them in batches of 25 (no placeholder company or description): `{ savedCount, skipped, remaining, error? }` |
| `setCaptureMode` | `{ mode: 'manual' \| 'automatic' }`; `automatic` needs a user gesture | `{ captureMode, opened? }`. `opened: true` means Chrome's site access is still missing, so the extension opened `capture-mode.html`; a `connectionChanged` event follows once the user turns it on there |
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
- `background-token-vault.js` — AES-GCM token encryption with a non-extractable key in IndexedDB; `background-connection.js` — version headers, account fingerprint, reconnect state, pairing-code redeem, rotation, and revocation; `background-pairing.js` — bridge pairing and the `pair-confirm.html` / `pair-confirm.js` confirmation window; `background-live-sync.js` — `applicationsChanged` events and the opened-tab → application map; `background-import.js` — bulk import from an open job tab; `background-daily-plan.js` — the server's daily-plan counts with an offline fallback.
- `background-outbox.js` — serialized offline queue, retries, locks, and dead letters; `background-outbox-ops.js` — pure queue-entry merging and retry classification; `background-sync-model.js` — pure byte budgets, `Retry-After` parsing, and three-way merge of queued edits; `background-sync.js` — per-application PATCH queue, conflict prompts, and the Failed updates list; `background-tracking.js` — origin-scoped tracking and explicit autofill/preview/undo; `background-features.js` — activity log, notes, reminders, résumés, ATS fit, and pipeline APIs; `background-surfaces.js` — pairing, overlays, menus, side-panel broadcasts, and notifications; `background-helpers.js` — pure normalization and validation.
- `background-capture.js` — the Ask me and Automatic modes, undo, and the same-job answers (`background-checked-tabs.js` remembers what each open tab was checked for), with `capture-mode.html` / `capture-mode.js` to turn it on; `background-lookup.js` — what Linear Jobs already knows about the job on a page; `background-overlay-state.js` — the on-page companion's state and messages.
- `ai-apply.js` — AI Apply runner: queue polling, `runNow` immediate dispatch, claim, per-run state machine, step telemetry ring buffer, résumé download, account/verification/answers/events/finish calls, hand-off, badge, and notifications.
- `ai-apply-helpers.js` — runner validation, timing defaults, retryable HTTP transport, state reporting, notifications, and shared binary-attachment downloads.
- `ai-apply-controls.js` — emailed-link trust (registrable domain, ATS tenant, multi-tenant hosts), approved answers, proof screenshots, and hand-off texts for the extension and the worker.
- `ai-apply-page.js` — self-contained page routine the runner injects into its own tab: page classification (confirmation, CAPTCHA, verification, sign-in/sign-up, form, job page), apply/next/submit clicks, account and code entry, file attachment, EEO and consent handling, question collection, answer application, and validation-error capture.
- `extract.js` — page extraction across 26 ATS platforms and job boards, canonical URL logic, ghost-job posting health (`postingHealth`), visa/clearance policy radar (`policySignals`), hiring contact extraction (`contacts`), clean Markdown snapshot generation (`snapshotMarkdown`), and multi-card feed scanning (`extractFeedJobCards`).
- `fill.js` — isolated autofill routine across 20+ ATS field maps with custom field rules, dry-run diff preview (`dryRun` / `returnPreview`), selective field filling (`selectedFieldKeys`), the fill report (`remaining`), document-bound commands (`attachFiles`, `focusFieldKey`, `fieldAnswers`, `probeSuccess`), and 1-click `undoLastAutofill()`.
- `field-engine.js` / `field-widgets.js` — the field engine shared by `fill.js` and `ai-apply-page.js`; `fill-sections.js` — work-history and education entries; `fill-assist.js` — the fill report and Finish-this-form commands. Injected functions cannot import, so `scripts/build.mjs` (via `scripts/field-engine.mjs`) copies these modules into each host between `// <inline …>` markers, and `npm run check` fails when a copy is stale. Edit the modules, then build.
- `popup-finish.js` — the Apply tab's Finish this form section and the preview's attach button.
- `background-fill-report.js` — the per-tab fill report and the document-bound Finish this form actions (`formAssist`).
- `companion-kit.js` — pure helpers shared by the popup (classic script), the service worker (side-effect import, bundled first by `scripts/build.mjs`), and the tests: week/streak stats, the bridge's count-only `companionSummary`, follow-up due labels, salary period conversion, share-link cleanup, accents, and the What's-new list. Published as `globalThis.LinearJobKit`; no DOM or `chrome.*` access.
- `linearbits-bridge.js` — narrow first-party content script (the Jobs app on `linearbits.com` and `www.`; `learn-dev.`, `localhost`, `127.0.0.1` in development builds) powering 1-click browser pairing and live presence without exposing stored tokens to page JS.
- `job-overlay.js` — opt-in Shadow-DOM floating companion pill, focused-field `"Draft with Linear"` copilot chip, feed card duplicate badges, and `requestAnimationFrame`-batched JD keyword highlighter registered only on granted job origins.
- `watcher.js` — dynamically registered, origin-scoped application-completion detector.
- `popup.html`, `popup.css`, `compact.css` and `popup.js` implement the shared popup and side panel. `theme-init.js` applies the saved theme, app theme (Auto) and accent before first paint. The popup is 400px wide and the fluid panel switches to two columns at 560px. Use `⌘K` or `Ctrl+K` for the command palette and `1`–`4` for the tabs.
- `popup-capture.js` — the **Jobs you open** choice and the duplicate prompt.
- `popup-format.js` — DOM-independent formatting and field metadata; `popup-insights.js` — role analysis, credibility, and eligibility signals; `popup-match.js` — the Match card, employer link, and AI Apply / Apply manually actions; `popup-apply.js` — résumé selection, ATS scoring, Apply codes, and AI Apply runner polling; `popup-track.js` — goal ring, due follow-ups, notes, recent jobs, appearance, and command palette. `popup.js` composes these controllers with the shared session state; `popup.html` loads the helper scripts before it.
- `manifest.json` — Chrome MV3 source manifest with narrow first-party host permissions, optional external site permissions, `lj` omnibox, side panel, context menus, and notifications.
- `scripts/` — validation, deterministic builds, packaging, and icon generation.
- `tests/` — Node, Vitest, and real Google Chrome CDP E2E (`tests/browser/realChrome.e2e.mjs`) suites covering extraction, autofill, sender authorization, background reliability, popup UI, AI Apply, and live browser execution.

## Security and privacy invariants

- Connection tokens live only in extension-local storage, encrypted with AES-GCM under a non-extractable key kept in the service worker's IndexedDB, and are sent solely to the configured API origin as bearer tokens. Disconnect and re-pairing revoke the old token on the server.
- Applicant-vault data is fetched only when autofill is pressed and is not persisted by the extension. Saved answers from `GET /bootstrap` are kept only in `chrome.storage.session` (or the service worker's memory), never on disk, and refetched when needed; the cached profile summary on disk is deleted on Disconnect and is never archived with an account. An AI Apply run packet (vault, answers, cover letter, résumé bytes, site password) lives only in the service worker's memory for that run; local storage keeps the runner ID, the on/off switch, queue counts, and a title/company/outcome summary of the active and last run.
- Autofill never changes existing form values, hidden inputs, password fields, or search boxes. It attaches files only when you press **Attach résumé / cover letter**, and only to the empty résumé and cover-letter inputs of the document you are working in, or the upload you picked. AI Apply attaches only the résumé and cover letter to file inputs and types the site password only into password inputs inside the same sign-in / sign-up form as the username field, on an https page of the job's own apply origin or a known ATS host.
- Events and outcomes sent to Linear Job carry a step, a short description, and the page URL without its query string; never a password or verification code.
- The watcher observes application-form submit/click and success signals; it never prevents, triggers, or repeats a submission, and it ignores the AI Apply runner's tab, which reports its own outcome.
- Job-site access is optional. Tracking is origin-scoped; AI Apply and automatic mode request `https://*/*` only when the user turns them on, and `<all_urls>` only when the user turns on proof screenshots. There is no install-time all-sites content script.
- Disconnect removes the token and the cached profile, and keeps queued updates, rejected updates, and notes (also inside archived accounts) so re-pairing the same account restores them. Settings → "Disconnect and erase local data" removes every account-scoped key and every archived account after a second confirming click that states how many queued updates would be lost; like Disconnect, it waits until AI Apply is paused and idle.
- Web pages can pair, turn on, or start AI Apply only from a real click on the Jobs app, and can never move the extension to another account or API base. A first pair or an account change is confirmed in the extension's own window, which names the account's email. Runner commands need the paired account's fingerprint.
- AI Apply proof screenshots are opt-in, taken only of the run's own tab while it is the active tab of a focused window (checked before and after each capture), and sent only to the run's proof route.
- AI Apply never automates job boards, never clicks job-board or SSO apply buttons, and after Submit never closes the tab or reports anything but a confirmed submission or `uncertain-submit`.
- Inbox verification links open only over HTTPS and only when the server marked the sender verified (`senderVerified === true`); any other sender's code is shown with a warning and no link.
- A disconnected install keeps no cached bootstrap: it is deleted on startup when there is no connection token.

See [API.md](API.md) for the server contract and [store/privacy-policy.md](store/privacy-policy.md) for the user-facing policy.
