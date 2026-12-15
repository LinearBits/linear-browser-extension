# Chrome Web Store submission sheet

Field-by-field values for the [Developer Dashboard](https://chrome.google.com/webstore/devconsole) for **Job Companion 0.8.2**. The listing and disclosure wording follows `listing.md`, `permissions.md`, and `privacy-policy.md`.

## Preflight result (0.8.0)

`npm run release:check` passes (2026-11-16): JavaScript and JSON files checked, 192 Node + Vitest tests green (126 Node, 66 Vitest), Chrome MV3 archive packaged, 7 marketplace PNGs validated (the five screenshots were recaptured from the 0.8.0 popup). `npm run test:chrome` and the local end-to-end run were not repeated for 0.8.0. 0.8.0 adds no permissions. It reads LinkedIn hiring posts on pages the user opens the popup on, and before a save it asks the configured Linear Job API whether the job is already in the LinearBits Jobs catalog (`POST /api/extension/v1/catalog/match`, not stored); both are disclosed in `privacy-policy.md`. The catalog card stays hidden until the API that serves the endpoint is deployed. See `release-notes-0.8.0.md`.

| Verified | Result |
|----------|--------|
| Version consistency | `0.8.0` in `package.json` and `manifest.json` |
| Upload artifact | `artifacts/linear-job-chrome-v0.8.0.zip` |
| Archive contents | manifest, popup HTML/CSS/JS, `companion-kit.js`, theme-init, background bundle, bridge, overlay, watcher, and 5 icons only — no tests, `dist/`, or source maps |
| Name / summary length | 20 and 109 characters, both within limits |
| Screenshots | five at exactly 1280x800, recaptured from the 0.8.0 popup |
| Promo tiles | 440x280 and 1400x560 |
| Remote code | none; only `https://linearbits.com` (API under `/api/extension/v1/*`, app under `/jobs`) referenced, no `eval` or `new Function` |
| Hardcoded secrets | none found in the packaged bundle |
| Privacy and support pages | Both routes return HTTP 200; the privacy page's catalog-lookup and LinkedIn-post wording goes live with the next Learn deploy |

Only one version can be in review. If 0.6.0 or 0.7.0 is still "Pending review", cancel it in the dashboard (Package → Cancel review), then upload the 0.8.0 ZIP and submit. The published version stays 0.3.0 until a review passes. Reviewer test instructions have no account credentials yet.

## Current package

Version 0.8.2 retains the extension ID and permissions, renames the extension to Job Companion, and adds 50 compact UI refinements. The package includes `compact.css`. The focused suite covers 126 Node tests and 66 Vitest tests; the Chrome harness covers pairing, extraction, preview/undo, pipeline sync, and synthetic AI Apply flows.

## Package tab

Upload `artifacts/linear-job-chrome-v0.8.2.zip`.

SHA-256: `991c8b76f75b128f7c72dfa895b2a14d63042f4fbc7928fff794b075977e846b`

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
| Homepage URL | `https://linearbits.com/jobs` |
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
| Host permissions | "First-party LinearBits host permissions" + "Optional HTTP/HTTPS host permissions" — install-time access is restricted to `linearbits.com` (and localhost dev), while external job sites remain strictly optional per-origin user grants |

Remote code: **No, I am not using remote code.** All logic ships in the package; the only network calls are JSON API requests to the configured Linear Job origin, plus the user's own résumé file from that origin while AI Apply runs.

Data usage — collected:

- Personally identifiable information (applicant-vault name, email, and saved answers, only when Autofill is pressed or while AI Apply runs; the résumé file while AI Apply runs)
- Authentication information (the revocable Linear Job connection token; employer-site credentials and email verification codes issued by Linear Job, held in memory during an AI Apply run)
- Website content (job-post text and structured job metadata on the page the user acts on; on a LinkedIn hiring post, the post's author name, headline, and profile link)
- User activity (submit and confirmation signals on origins the user explicitly approves)

Data usage — not collected: health, financial and payment information, personal communications, location, and web history. The extension never builds a list of visited pages; it handles only the page the user acts on.

Certifications, all three of which apply:

- Data is not sold or transferred to third parties outside the approved use cases.
- Data is not used or transferred for purposes unrelated to the single purpose.
- Data is not used or transferred to determine creditworthiness or for lending.

## Notes for reviewers

The extension needs a Linear Job account and a connection token, so the reviewer cannot evaluate it without credentials. Before submitting, create a dedicated review account, generate a token from **Auto Apply → Extension**, and paste this into the reviewer notes field with the placeholders filled in:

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

Visibility **Public**, all regions. No paid features and no in-app purchases.

## After approval

1. Record the assigned extension ID and listing URL in the table below (done for 0.3.0).
2. Set the listing URL in Learn's admin console under Site Config → Jobs; it takes effect without a rebuild. `VITE_JOB_EXTENSION_CHROME_URL` and the built-in default in `web/src/lib/integrations/extensionStores.ts` apply only while that field is empty, and Vite inlines the variable at build time.
3. Confirm the deployed bundle contains the listing URL, then check that the install link appears in the hub install ad, **Auto Apply → Extension**, and the landing-page footer.
4. Keep this file current for the next version bump.

The URL must be on `chromewebstore.google.com` or `chrome.google.com` and use HTTPS. `trustedStoreHref` in the sibling `../linear-job-oss/web/apps/jobs/shell/hub/shared/extensionStoreLinks.ts` silently drops anything else, which renders as a missing install link rather than an error.

| Item | Value |
|------|-------|
| Extension ID | `lcjpmhejmdalhfmnomhkiaknlhdahfig` |
| Listing URL | https://chromewebstore.google.com/detail/linear-job-companion/lcjpmhejmdalhfmnomhkiaknlhdahfig |
| First submitted | 2026-07 (0.3.0) |
| Approved | live (public) |
