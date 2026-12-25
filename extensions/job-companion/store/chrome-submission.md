# Chrome Web Store submission sheet

Field-by-field values for the [Developer Dashboard](https://chrome.google.com/webstore/devconsole) for **Job Companion 0.10.0**. The listing and disclosure wording follows `listing.md`, `permissions.md`, and `privacy-policy.md`.

> **0.11.0 is not packaged or submitted yet.** The source is `0.11.0` (new look, the Tools tab and the newer Role sections; see `release-notes-0.11.0.md`). Before submitting it: recapture the screenshots, because the popup looks different; run `npm run release:check`; and replace the `0.10.0` values below. It keeps the extension ID and adds no permissions.

## Preflight result (0.10.0)

`0.10.0` retains the existing permissions and opens on **Home**: the detected job with its next step, one search across **97 job sites** (plus custom URLs, drag-to-reorder grid/list), saved searches, daily rounds with an optional reminder, **must-haves check** with copyable questions, side-by-side comparison (up to four jobs), **skipped companies** shared with Linear Jobs, batch-saving open job tabs, and a server-gated **Plan** row in Settings. See `release-notes-0.10.0.md`.

| Verified | Result |
|----------|--------|
| Local verification | `npm run release:check` passed: 157 JS / 2 JSON checks, 529 Node tests + 128 Vitest tests (657 total), reproducible package build, and all 7 marketplace media checks (`0.10.0` screenshots refreshed in `#31`) |
| Version consistency | `0.10.0` in `package.json`, `manifest.json`, and `WHATS_NEW.version` |
| Upload artifact | `artifacts/linear-job-chrome-v0.10.0.zip` (71 files) |
| Archive contents | manifest, popup HTML/CSS/JS (including `popup-home.{css,js}`, `popup-sites.js`, `popup-sortable.js`, `popup-decide.js`, `popup-portal.{css,js}`, and `popup-apply-studio.{css,js}`), `companion-kit*.js` (including `needs`, `plan`, `search`, and `sites`), `theme-init.js`, `background.bundle.js`, bridge, overlay, watcher, 5 icons, and 7 license/notice files only — no tests, `dist/`, or source maps |
| Remote code | none; network API requests use the configured Linear Jobs origin, no `eval` or `new Function` |
| Hardcoded secrets | none found in the packaged bundle |
| Reviewer credentials | **Required before submit** — maintainer must provide a dedicated test account and pre-generated token in the Developer Dashboard reviewer notes |

Only one version can be in review. If an older draft is still "Pending review", cancel it in the dashboard (Package → Cancel review), then upload the `0.10.0` ZIP and submit. The published version stays live until a review passes. Deploy the matching `linear-job` server release (`#50` and `#51`) **before** publishing so shared skipped companies and the Settings Plan row activate (on older servers, skipped companies stay in the browser and the Plan row stays hidden).

## Current package

Version `0.10.0` retains the extension ID and permissions, keeps `compact.css`, and adds Home (97 job sites, grid/list drag reorder, one search, saved searches), daily rounds and optional daily reminder, must-haves check, four-job comparison, skipped companies synced with Linear Jobs, batch save of open job tabs, and the server-driven Plan row in Settings.

## Package tab

Upload `artifacts/linear-job-chrome-v0.10.0.zip`.

SHA-256: `ae580669ca4aee90436aade1a0a1facb2ba21a9b0f0c9dc05564716f5d64e609`

## Store listing tab

| Field | Value |
|-------|-------|
| Title | `Job Companion` |
| Summary | `Capture jobs, check ATS fit, autofill forms, track applications, and optionally run AI Apply with Linear Job.` |
| Description | The **Full description** block in `listing.md`, verbatim, including the closing never-submit paragraph and the account requirement paragraph |
| Category | Productivity → Workflow & Planning |
| Language | English |
| Store icon | 128x128 from `dist/chrome/icons/icon128.png` |
| Screenshots | `store/media/01-detected-job.png`, `02-saved-applied.png`, `03-autofill-review.png`, `04-apply-kit.png`, `05-offline-queue.png`, in that order |
| Small promo tile | `store/media/promo-small.png` |
| Marquee promo tile | `store/media/promo-marquee.png` |
| Homepage URL | `https://linearbits.com/jobs` (Note: `manifest.json` `homepage_url` is `https://linearbits.com/` to match the workspace origin; the Chrome Web Store listing Homepage URL points to the product page `https://linearbits.com/jobs`) |
| Support URL | `https://linearbits.com/jobs/support/browser-extension` |
| Official URL | pick `linearbits.com` from the dropdown once it is verified, otherwise leave blank |
| Mature content | No |

Leave the promotional video empty; there is no published video.

The Official URL dropdown only lists domains verified to you in Google Search Console, so it is empty on a new account. Verifying `linearbits.com` earns the publisher badge under the listing title, but it is not required to submit — leaving it blank does not block review.

## Privacy practices tab

Single purpose:

> Help a Linear Job user capture, complete, and track job applications from the job page they are viewing.

Permission justifications, pasted from `permissions.md`:

| Permission | Source section |
|------------|----------------|
| `activeTab` | "`activeTab`" |
| `scripting` | "`scripting`" |
| `storage` | "`storage`" |
| `alarms` | "`alarms`" |
| `sidePanel` | "`sidePanel`" |
| `contextMenus` | "`contextMenus`" |
| `notifications` | "`notifications`" |
| `tabs` | "`tabs`" |
| `favicon` | "`favicon`" |
| `omnibox` | "`omnibox` (`lj` keyword)" |
| Host permissions | "First-party LinearBits host permissions" + "Optional HTTP/HTTPS host permissions" — install-time access is restricted to `linearbits.com` (and localhost dev), while external job sites remain optional user grants |

Remote code: **No, I am not using remote code.** All logic ships in the package; the only network calls are JSON API requests to the configured Linear Job origin, plus the user's own résumé file from that origin while AI Apply runs.

Data usage — collected:

- Personally identifiable information (applicant-vault name, email, and saved answers, only when Autofill is pressed or while AI Apply runs; résumé files explicitly picked via **Upload résumé** or attached while AI Apply runs)
- Authentication information (the revocable Linear Job connection token, encrypted at rest; employer-site credentials and email verification codes issued by Linear Job, held strictly in memory for 30 seconds on manual reveal/fill or during an AI Apply run)
- Personal communications (Apply Inbox address, unread count, recent verification message subject, sender, code and verified link when the Apply or Track tab opens; full email threads are viewed in the Linear Jobs web app)
- Website content (job-post text and structured job metadata on the page the user acts on; on a LinkedIn hiring post, the post's author name, headline, and profile link; when the user chooses to save open job pages together, titles and site names of non-private open tabs that look like job pages, checking only their addresses against the pipeline and reading only the tabs the user ticks)
- User activity (submit and confirmation signals on origins the user explicitly approves; companies the user explicitly skips sync to excluded companies in their Linear Job account)

Data usage — not collected: health, financial and payment information, location, and web history. The extension never builds a list of visited pages; it handles only the page the user acts on. Chosen job sites, their order, saved searches, daily rounds, reminder preference, and compared jobs stay in the browser; searches opened on a job site are placed in that site's address and are not sent to Linear Job.

Certifications, all three of which apply:

- Data is not sold or transferred to third parties outside the approved use cases.
- Data is not used or transferred for purposes unrelated to the single purpose.
- Data is not used or transferred to determine creditworthiness or for lending.

## Notes for reviewers

**Required before submit:** the extension needs a Linear Job account and a connection token, so the reviewer cannot evaluate it without credentials. Before submitting, create a dedicated review account, generate a token from **Auto Apply → Extension**, and paste this into the reviewer notes field with the placeholders filled in (never commit real passwords or tokens to this repository):

> Job Companion requires a free Linear Job account for cloud sync. Test account: `<email>` / `<password>` at https://linearbits.com. A connection token is pre-generated for this account: `<token>`. Paste it into the extension popup under Connection & privacy settings.
>
> To exercise the extension, open any public job posting (for example a Greenhouse or Lever board), click the toolbar icon, and use Save to pipeline. Autofill only acts after the Autofill button is pressed. Submit detection is off until the user enables it and grants access to that specific origin. AI Apply is off by default; when the user turns it on (which requests HTTPS site access), it applies to the jobs the user queued in Linear Job, in a background tab, and stops for CAPTCHAs, required consent boxes, and verifications it cannot complete. Autofill and submit detection never click a submit or final-application control.

Rotate or revoke that token after review completes.

## Points to reinforce if review pushes back

- Autofill and submit detection never click Submit. Autofill runs only from a user gesture and never overwrites values the user already entered, and it skips file, password, and hidden inputs. Only the opt-in AI Apply runner submits, for jobs the user queued, and it never interacts with CAPTCHAs.
- There is no install-time all-sites content script. `optional_host_permissions` declares what may be requested; grants happen per origin from a user action and are revocable in the popup.
- Completion detection requires a real submit or explicit final-application control correlated with a matching confirmation page before anything is recorded.
- The connection token stays in extension-local storage and is sent only to the configured API origin as a bearer token. Applicant-vault data is never persisted by the extension.
- Inferred job signals such as pay, seniority, and workplace type are presented as page-derived guidance, never as guaranteed employer data or an applicant-match score. Missing values render as missing.

## Distribution tab

Visibility **Public**, all regions. No in-app purchases in the extension. The optional Settings **Plan** row only reflects server-reported access from the user's Linear Job account (free features remain free, and the row is hidden when the server does not report plan flags).

## After approval

1. Record the assigned extension ID and listing URL in the table below (done for 0.3.0).
2. Set the listing URL in Learn's admin console under Site Config → Jobs; it takes effect without a rebuild. `VITE_JOB_EXTENSION_CHROME_URL` and the built-in default in `web/src/lib/integrations/extensionStores.ts` apply only while that field is empty, and Vite inlines the variable at build time.
3. Confirm the deployed bundle contains the listing URL, then check that the install link appears in the hub install ad, **Auto Apply → Extension**, and the landing-page footer.
4. Keep this file current for the next version bump.

The URL must be on `chromewebstore.google.com` or `chrome.google.com` and use HTTPS. `trustedStoreHref` in the sibling `../linear-job/web/apps/jobs/shell/hub/shared/extensionStoreLinks.ts` silently drops anything else, which renders as a missing install link rather than an error.

| Item | Value |
|------|-------|
| Extension ID | `lcjpmhejmdalhfmnomhkiaknlhdahfig` |
| Listing URL | https://chromewebstore.google.com/detail/linear-job-companion/lcjpmhejmdalhfmnomhkiaknlhdahfig |
| First submitted | 2026-07 (0.3.0) |
| Approved | live (public) |
