# Extension API contract

All production requests use the configured HTTPS API origin plus `/api/extension/v1`, with one exception: the popup reads public feature flags from `GET /api/config/site` on the same origin, without a token or version headers. A connection token generated in Linear Jobs is sent as `Authorization: Bearer <token>`; HTTP service origins are accepted only on loopback hosts for local development.

Every `/api/extension/v1` request, the AI Apply runner's and the self-hosted worker's included, also sends:

- `X-Companion-Version`: the manifest version (`0.11.1`), or the worker package's version.
- `X-Companion-Build`: `store` for a Chrome Web Store install, `workspace` for a build pointed at a self-hosted workspace, `dev` for an unpacked development build, or `worker` for `services/ai-apply-worker`.

The AI Apply routes (`/api/extension/v1/ai-apply/*`, worker included) refuse a version below the server's minimum with `426 { "code": "upgrade_required", "minExtensionVersion": "0.9.0" }`. The AI Apply runner then turns itself off with pause reason `update`; the popup shows "Update Job Companion to 0.9.0 or later to keep using AI Apply…", and turning it back on is refused until the extension updates. Once the running version is at least `minExtensionVersion` (or, when the server named none, after the extension updates), the pause clears by itself on the next state read, start, or update, and the runner goes back on if it was on when the `426` arrived.

## Connection lifecycle

New behavior is gated on the `capabilities` array of `GET /bootstrap`, so an older server keeps working:

- **Pairing codes** (`pairing-codes`). The web app may send a single-use code instead of a token. The extension redeems it with `POST /tokens/redeem { "code": "ABCD2345", "name": "Chrome on macOS" }` and no `Authorization` header: `201 { "token", "device" }`, or `400 { "code": "pairing_code_invalid" }` ("That pairing code expired or was already used. Get a new one in Linear Jobs."). Codes are Crockford base32, 8 characters, single-use, and expire 60 seconds after the web app shows them; case, dashes and spaces are ignored and `I`/`L`/`O` read as `1`/`1`/`0`. The endpoint allows 10 redemptions a minute per IP. A `404` or `405` means the server cannot redeem codes yet. The redeemed token is verified with `GET /bootstrap` and revoked again if that fails.
- **Confirmation.** A first pair, or a pairing code for a different account, is not saved until the user confirms it in the extension's own window (`pair-confirm.html`): "Connect Job Companion to <email>?" with **Connect** and **Cancel**. The email is only the bootstrap's sign-in `accountEmail`; without it the window says the account's email is unavailable and names no one (profile fields are never shown, since the account owner can type anything there). Neither button has focus, input in the first 800 ms is ignored, and Connect accepts only a pointer click or a fresh Enter. A redeemed code is revoked whenever pairing fails after the redeem. The page gets `{ "paired": false, "pendingConfirmation": true }` and later a `connectionChanged` event. A request not answered within 2 minutes, closed, or cancelled is dropped and its redeemed token revoked. A legacy token (not a code) for a different existing account is still refused.
- **Revocation.** Disconnect, Disconnect and erase, and re-pairing call `DELETE /tokens/current` with the old token. It is best effort (8 s timeout): an older server, an offline browser, or an already revoked token never blocks the user.
- **Rotation** (`token-rotation`). Once `connection.rotateAfter` from the bootstrap has passed, maintenance calls `POST /tokens/rotate`: `201 { "token", "device" }` replaces the stored token and refreshes the bootstrap. The old token keeps working for 10 minutes after a rotation. A repeat inside that window answers `201` with a fresh replacement (the server revokes the unused one), so a lost answer is retried within minutes on its own alarm (`linear-job-token-rotation`: 1, 2, then every 4 minutes): a network error, timeout, `429`, or `5xx`, a worker that stopped before the answer arrived, or a new token that could not be stored. `409 { "code": "already_rotated" }` means the replacement was already used elsewhere and this browser lost it: the connection is marked `needsReconnect` at once and rotation is not retried. `401` (for example `connection_expired` after the grace window) is the ordinary reconnect, and `409 { "code": "rotation_not_due" }` or any other answer waits 12 hours. A replacement that arrives after the user disconnected or re-paired is revoked. Rotation never runs while AI Apply is busy, and a bootstrap older than a day is refreshed first.
- **Reconnect.** A `401` with `code` `connection_required`, `connection_expired`, or `connection_revoked` (the body is `{ "error", "code" }`; a suspended account gets `connection_revoked`) marks the connection `needsReconnect`: the popup shows a **Reconnect** banner, the bridge's `ping` and `pair` replies carry `needsReconnect: true`, and queued updates wait (nothing is dropped). The next successful bootstrap clears it.

The extension reads these bootstrap fields when present: `capabilities` (string array), `connection: { id, name, createdAt, expiresAt, rotateAfter }`, `accountFingerprint`, `accountEmail` (the sign-in email shown in the confirmation window — never falls back to profile fields, which the account owner can edit), and `minExtensionVersion`. `accountFingerprint` is the first 32 lowercase hex characters of SHA-256 of `"linear-jobs-account:" + profileId`; the extension computes the same value when the server omits it.

The saved token is encrypted: AES-GCM with a 256-bit key that is created non-extractable and kept in the service worker's IndexedDB (`linear-job-companion-vault`). Settings hold only `tokenCipher { v, iv, data }`. A plaintext token from an older version is encrypted at the next start. If the key is lost (for example the IndexedDB was cleared) the cipher cannot be read and the popup asks to reconnect. A new token that waits for the confirmation window is held unencrypted in `chrome.storage.session` until the user answers; it is refused after 2 minutes. If IndexedDB itself fails, the token is treated as temporarily unavailable rather than bad: no reconnect prompt, and the cipher is kept through any settings save that does not replace or clear the token.

## Token scopes

Each connection token carries scopes, and the server enforces them per route:

| Scope | Routes |
| --- | --- |
| `apply:run` | every `/ai-apply/*` route: `status`, `import-and-queue`, `claim`, and `runs/{id}/resume`, `photo`, `answers`, `account`, `verification`, `events`, `proof`, `finish` |
| `mail:read` | `GET /inbox/summary`, `GET /inbox/threads`, `GET /inbox/threads/{id}` |
| `vault:read` | `GET /resumes/{id}/file`, `POST /answers/suggest`, `POST /cover-letters/generate`, `GET /credentials`, `POST /credentials/reveal` (and `POST /accounts` when `useSharedPassword: true`) |
| `applications:write` | `PUT /applications/by-url`, `PATCH /applications/{id}`, `POST /resumes`, `PUT /resumes/active`, `POST /answers`, `POST /contacts`, `POST /contacts/{id}/outreach`, `POST /follow-ups/act`, `PUT /goal`, `POST /accounts` (plus `vault:read` when `useSharedPassword: true`), `POST /inbox/threads/{id}/read` |
| `applications:read` | everything else (`bootstrap`, status lookups, catalog match, résumé and application lists, ATS score, intel, contacts, network overview, follow-ups, daily plan, playbook, job fit) |

Unknown routes are refused. Tokens minted before scopes were enforced (stored scopes exactly `applications:read`, `applications:write`, `vault:read`) keep all five. The web app mints a token with `apply:run` when `POST /tokens` carries `"aiApply": true`; the server also grants it on pairing when the profile is Pro-entitled and AI Apply is on.

A route the token is not scoped for answers `403` (`Cache-Control: no-store`):

```json
{ "error": "This browser connection isn't allowed to …", "code": "insufficient_scope", "scope": "apply:run" }
```

Only `401` means the token is missing, expired, or revoked. The extension treats `403 insufficient_scope` as a rejected request, never as a revoked connection: a queued update is moved to Failed updates (kept for retry, not paused for reconnection), and an AI Apply call turns the runner off with pause reason `scope` ("This browser's Linear Jobs connection doesn't allow AI Apply. Re-pair from Linear Jobs → AI Apply → Setup."). Any other `403` is also a rejected update.

## `GET /bootstrap`

Returns the API version, connection state, stable `profile.profileId`, applicant vault used by explicit autofill, résumé catalog summary, active résumé ID, pipeline status counts, and Apply-Inbox summary. The extension verifies that profile ID when connecting, keeps local queues and caches per API origin and profile, and restores them when the same profile reconnects. Pending legacy updates with unverifiable ownership must be resolved before switching accounts. Disconnect waits until AI Apply is paused and its active or pending run has settled.

```json
{
  "apiVersion": "2026-11-11",
  "connected": true,
  "scopes": ["applications:read", "applications:write", "vault:read", "mail:read", "apply:run"],
  "connection": {
    "id": "conn-1",
    "name": "Chrome on macOS",
    "createdAt": "2026-12-01T00:00:00Z",
    "expiresAt": "2027-03-01T00:00:00Z",
    "rotateAfter": "2027-01-15T00:00:00Z"
  },
  "accountEmail": "person@example.com",
  "accountFingerprint": "0123456789abcdef0123456789abcdef",
  "profile": { "profileId": "profile-1", "fullName": "Sam Rivera", "email": "sam@careers.linearbits.com" },
  "answers": [{ "id": "ans-1", "question": "Why this role?", "answer": "Saved answer", "category": "motivation" }],
  "applyInboxAddress": "sam@careers.linearbits.com",
  "preferences": { "weeklyGoal": 10, "excludedCompanies": ["Initech"] },
  "features": { "auto_apply": { "allowed": true, "state": "granted" }, "ai_resume": { "allowed": false, "state": "upgrade" } },
  "unreadMailCount": 1,
  "applicationCounts": { "saved": 4, "applied": 7, "interviewing": 2 },
  "activeResumeId": "res-1",
  "activeResumeVariantId": "var-1",
  "mainResume": {
    "id": "res-1",
    "variantId": "var-1",
    "title": "Main Backend SWE",
    "headline": "Senior Backend Engineer",
    "seniority": "senior",
    "yearsExperience": 6,
    "skills": ["go", "postgresql", "kubernetes", "aws"],
    "targetRoles": ["Senior Software Engineer"],
    "keywords": ["backend", "distributed", "microservices"],
    "versionHash": "0123456789abcdef"
  },
  "weeklyGoal": 10,
  "searchRoles": [{ "id": "role-1", "name": "Staff Backend", "query": "Go Staff", "employmentType": "full_time" }],
  "followUpsDueCount": 2,
  "dailyPlanSummary": {
    "weeklyGoal": 10,
    "appliedThisWeek": 3,
    "appliedToday": 1,
    "followUpsDueCount": 2,
    "needsContactCount": 1,
    "staleSavedCount": 0,
    "topTask": { "title": "Follow up with Acme", "detail": "Sent 3 days ago" }
  }
}
```

The extension derives `profileSummary` client-side from `profile` and `preferences` and stores `scopes` alongside the cached summary: when they omit `apply:run`, the AI Apply toggle explains how to re-pair instead of turning on. Saved `answers` are kept only in the browser's session storage (cleared when the browser closes) and refetched when needed; they are never written to disk.

## Companion workspace endpoints

All Companion endpoints share the `/api/extension/v1` prefix and `ljx_` Bearer authentication. The server keeps some routes for older or other clients. Version `0.9.1` of the extension does not call `GET /contacts`, nor the cover letter, `/intel`, `/network/overview`, contact outreach, `/fast-track/playbook`, `/goal`, `/follow-ups/history` or `/inbox/threads` routes:

- `GET /resumes` — lists the user's uploaded résumés, tailored variants (with `label`, `title`, `targetRole`, `jobCompany`/`targetCompany`), `activeResumeId`, and `activeResumeVariantId`.
- `POST /resumes` (`applications:write`, `multipart/form-data`) — uploads a PDF, DOCX, or TXT résumé file (`file`, up to 25 MiB) plus optional `title`, returning `{ id, resume }`. Job Companion sends the request from the service worker so the bearer token stays out of the popup/side panel.
- `PUT /resumes/active` — `{ "resumeId": "…", "variantId": "…" }` persists the preferred active ("main") résumé (and optional tailored variant) in `ApplicantProfile.Extra` for scoring, downloads, and autofill, and returns the updated `mainResume` snapshot. (The signed-in web app uses `PUT /api/jobs/resumes/active` with the same contract.)
- `POST /resumes/recommend` — `{ "title", "company", "description", "skills" }` ranks all of the candidate's résumé versions (including Search Role affinity) against the current posting and returns `recommendedResumeId` plus per-résumé match scores.
- `POST /ai-apply/import-and-queue` — Pro-only (`auto_apply`). Atomically imports the captured external job into the pipeline (attaching the chosen or best-matching résumé version), auto-enables AI Apply if paused, and queues an AI Apply run in one request. When the run is not queued, the response carries `skipped: { "id", "title", "reason" }`. `reason` `job-board` means the link is a job board's own page (the popup asks for the employer's apply page); `possible-previous-submit` means an earlier run may already have submitted it. The popup then offers "Not submitted — queue", which repeats the request with `"confirmNotSubmitted": true`.
- `GET /resumes/{id}/file?format=pdf|docx&variantId=…` — downloads the active or selected résumé/variant binary (`id` may be `"latest"`) for 1-click upload attachment.
- `POST /ats-score` — `{ "jobTitle", "company", "jobDescription", "resumeId", "variantId" }` returns server-backed ATS `match` (`score`, `verdict`, `matchedSkills`, `missingSkills`, `recommendations`).
- `GET /cover-letters` — lists saved cover letters in the vault.
- `POST /cover-letters/generate` — `{ "jobTitle", "company", "jobDescription", "tone", "resumeId", "save" }` generates a tailored cover letter with personal or entitled platform AI, otherwise a neutral draft, and optionally persists it.
- `POST /answers/suggest` — `{ "question", "jobTitle", "company", "jobDescription" }` uses matching saved answers or verified profile facts first, then the active personal or entitled platform AI for safe free text. It returns `{ "answer": "", "source": "none" }` when a personal fact is unknown; neutral motivation templates are the only non-AI fallback.
- `POST /answers` — `{ "question", "answer", "category" }` saves a reusable answer back to the Answer Library.
- Unfinished `[[detail]]` or `{{field}}` tokens are rejected when saving answers and cover letters and are ignored in older saved answers.
- `GET /intel?title=…&company=…&location=…` — returns `{ salary, company, relatedApplications }`. Currently `salary` and `company` are always `null` on the server; only `relatedApplications` (prior user applications matching `company`) is populated.
- `GET /contacts?company=…&q=…` and `POST /contacts` — lists or clips recruiter/hiring contacts (including `relationship`, `source` `manual|extension|linkedin`, `leadStatus`, `nextFollowUpAt`/`followUpDays`, `tags`, and `applicationId`) into the Linear Jobs CRM and optionally logs outreach touches.
- `GET /network/overview?q=&limit=&offset=` — paged CRM contacts (`limit` 50 by default, at most 200) with `{ contacts, total, limit, offset, contactCount, companies, warmReferralCount, needsOutreachCount, truncated? }`. Counts always come from the server's fields, never from the contacts read.
- `POST /contacts/{id}/outreach` — logs an outreach touch and advances the contact's `leadStatus` / `nextFollowUpAt`.
- `GET /applications?status=…&q=…&limit=…` — returns server-synced pipeline applications (including priority, job/contract type, rate, lead source, tags, and follow-up schedule) for the Track tab, the `lj` omnibox (`limit=6`), and the duplicate check (`q=<title>&limit=25`). The omnibox and duplicate check use the local cache only when this call fails.
- `PATCH /applications/{id}` — updates `status` (any stage), `notes`, `tags`, `priority`, `leadSource`, `employmentType`, `contractType`, `workMode`, `compMin`, `compMax`, `compCurrency`, `compUnit`, `nextFollowUpAt`/`followUpAt`, `nextAction`, and `snoozedUntil`. Takes the optional `expectedUpdatedAt`; see [Sync, conflicts, and retries](#sync-conflicts-and-retries).
- `GET /follow-ups` — returns the unified server-synced Follow-Ups Due queue across applications (explicit dates + smart cadences) and Network CRM contacts.
- `POST /follow-ups/act` — executes `done`, `snooze`, `log_outreach`, `send_email` (via Apply Inbox), or `polish_ai` on a follow-up item or outreach draft. After any of them but `polish_ai`, the extension moves or removes its own reminder for that application and sends `applicationsChanged` to open Linear Jobs pages.
- `GET /daily-plan?tz=<IANA zone>` — returns the Daily Battle Plan (`weeklyGoal`, `appliedThisWeek`, `appliedToday`, `followUpsDueCount`, `sprintTasks`, `playbooks`, and `streak` when the server provides it). `tz` sets where "today" and "this week" start; it falls back to UTC when missing or unknown. These are the counts the popup's Today card and the bridge's `companion` summary show; the extension caches them for 5 minutes (at most an hour, same local day) and counts its own activity log only when the server cannot be reached.
- `POST /fast-track/playbook` — returns the per-role "Land This Fast" playbook (speed score, zero-scraping LinkedIn people/post search links, warm CRM contacts at the employer, and tailored outreach scripts with optional `polishWithAi`).
- `PUT /goal` — `{ "weeklyGoal": 10 }` persists the synced weekly application target (`1..200`) shared between Linear Jobs web and Job Companion.
- `POST /applications/batch-status` — `{ "items": [{ "key", "url", "ats?", "externalJobId?", "title?", "company?", "location?" }] }` (or legacy `{ "urls": ["…"] }`) batch-checks up to 80 job URLs/identities for feed duplicate badges and scanner hits. Responds `{ "matches": { "<key>": { "tracked": true, "status", "applicationId", "updatedAt", "notes", "tags", "sameJob" } } }`. `sameJob: true` means the card matched by employer, title and place: the job was saved from another website. `"share": true` is sent only while the user has "Share open roles" on: the server then adds each item's title, location and link to the employer's open roles when the link is on that employer's own careers address, and ignores every other item. It stores no user with them.
- `POST /catalog/match` — `{ "url", "applyUrl", "ats", "externalJobId", "title", "company", "location" }` asks whether the Linear Jobs catalog already lists the posting; see [below](#post-catalogmatch).
- `GET /inbox/summary` — returns the user's `@apply` email alias, unread count, and the latest extracted verification as `verification: { "found", "code", "link", "from", "subject", "receivedAt", "senderVerified" }`. When `senderVerified` is `false` the server omits `link`. The extension keeps a link only when `senderVerified` is exactly `true`; anything else (`false`, missing, or another value) is an unverified sender, and the popup shows the code with an "Unverified sender — check before using" label and no Verify button. A verified `link` may be `""` (the server drops `http:` and off-domain links); the popup opens only `https:` links.
- While a paired Companion panel is visible on Apply or Track, it rechecks `/inbox/summary` every two seconds. A pending request skips the next check. Hidden panels pause checks, and unchanged codes retain keyboard focus.
- The visible Role, Apply and Track panels also check the latest 50 applications to update a tracked posting and recent views. The popup applies stage and history changes without reopening the posting or overwriting pending edits.
- `GET /inbox/threads?q=&folder=inbox&label=&unread=&application=&limit=20&offset=0` (`mail:read`) — returns `{ address, unreadCount, total, limit, offset, threads }` for clients that browse recent Apply Inbox mail and filter threads linked to the active application. Job Companion opens the web inbox for this workflow.
- `GET /inbox/threads/{id}` (`mail:read`) — returns `{ thread, messages }` with `bodyHtml` cleared so clients can render untrusted employer email as plain text.
- `POST /inbox/threads/{id}/read` (`applications:write`) — marks a thread read and returns `{ ok, updated, unreadCount }`.
- `GET /credentials?url=&ats=&company=&applicationId=` (`vault:read`, `Cache-Control: no-store`) — returns `{ identity, siteKey, siteLabel, portalUrl, atsProvider, portalAccount, accountsCount, accountSites }` without passwords or the personal forwarding email.
- `POST /credentials/reveal` (`vault:read`, `Cache-Control: no-store`) — `{ "target": "shared" | "account", "accountId"?: "…" }` returns the decrypted password, email, and username on explicit user gesture; rate-limited and audited identically to web reveals.
- `POST /accounts` (`applications:write`; also requires `vault:read` when `useSharedPassword: true`, `Cache-Control: no-store`) — saves or updates a per-site employer portal login (`{ loginUrl, siteKey?, siteLabel?, username, loginEmail?, password?, useSharedPassword? }`) and never returns the stored password. `portalAccount.loginEmail` records the login email separately from `username` (if omitted, the server uses `username` when it contains `@`, otherwise the provisioned `applyInboxAddress`). Note: in Job Companion `0.9.0`, the client sends `loginUrl`, `siteKey` (when matching the current `portalUrl`), and `loginEmail` separately; server-side `vault:read` enforcement for `useSharedPassword: true` is required alongside deployment.

## `POST /applications/status`

Accepts the sanitized canonical identity in JSON so sensitive URLs never enter access-log query strings. The ATS, tenant, and external posting ID improve matching when an employer exposes the same job under multiple URLs.

```json
{
  "url": "https://boards.greenhouse.io/example/jobs/42",
  "ats": "greenhouse",
  "externalJobId": "42",
  "title": "Platform Engineer",
  "company": "Example",
  "location": "Chicago, IL"
}
```

`title`, `company` and `location` are optional. With them, the server also finds the same job saved from another website.

```json
{
  "status": "applied",
  "matchedBy": "sameJob",
  "application": {
    "id": "application-id",
    "status": "applied",
    "notes": "Recruiter call on Friday",
    "tags": ["remote"],
    "nextFollowUpAt": "2026-12-18T09:00:00Z",
    "nextAction": "Send portfolio",
    "updatedAt": "2026-12-14T08:00:00.123456Z"
  }
}
```

The extension loads `notes` and `tags` into the Notes panel (unless this browser has an edit for that field that has not synced yet, or a conflict waiting for the user) and keeps `updatedAt`, byte for byte, as the version its next edit builds on.

`status` is one of `tentative`, `saved`, `in_progress`, `applied`, `interviewing`, `offer`, `accepted`, `rejected`, `withdrawn`, or `no_response` for tracked jobs, or `untracked` when no application matches.

The application can also carry `historyReason` (`closed`, `archived`, or `old`). This controls
visibility in Recently viewed. A job in history still matches the original application.
The application list includes per-stage history totals in `counts.history`.

`matchedBy` is `canonicalUrl`, `externalJobId`, `applyUrl`, `seenOn` (this page was already linked to the application) or `sameJob` (same employer, title and place, saved from another website). `application.sourceUrl` is the first website and `application.seenOn` lists the others as `{ "url", "site", "firstSeenAt" }`. A LinkedIn or Indeed ad opened beside search results is matched and saved under the ad's own link.

An untracked job may carry `possibleDuplicate`: `{ "applicationId", "status", "title", "company", "location", "sourceUrl", "site", "appliedAt", "savedAt", "reason" }` with `reason` `another_posting`, `unclear_place` or `older`. The extension shows it and lets the person decide; automatic mode does not save such a job.

## `POST /catalog/match`

Checks the catalog (ATS-ingested postings plus the user's own clips), not the user's applications. The body is capped at 16 KB. Every field is optional, but the request needs `url`, or both `title` and `company`. An invalid `url` returns `400`. An `applyUrl` that is not an http(s) URL is ignored. `ats`/`externalJobId` count only for ATS providers; `linkedin`, `indeed`, `glassdoor`, `ziprecruiter`, `dice`, `wellfound`, `handshake` and `generic` are ignored.

```json
{
  "url": "https://www.linkedin.com/jobs/view/4242424242",
  "applyUrl": "https://boards.greenhouse.io/example/jobs/42",
  "ats": "greenhouse",
  "externalJobId": "42",
  "title": "Platform Engineer",
  "company": "Example",
  "location": "Chicago, IL"
}
```

A valid request always returns `200`. The first rule that hits wins:

| Rule | `confidence` | `matchedBy` |
| --- | --- | --- |
| Canonical apply URL equals `applyUrl` or `url` | `exact` | `applyUrl` / `url` |
| ATS provider + posting id (an id shared by several employers must also match the URL tenant or company) | `exact` | `atsId` |
| Ingest dedupe fingerprint (company + title + location) | `strong` | `fingerprint` |
| Open role at the same employer whose normalized title is equal, or contains / is contained in the other on word boundaries (both ≥ 6 chars) | `possible` | `title` |

```json
{
  "matched": true,
  "confidence": "exact",
  "matchedBy": "applyUrl",
  "job": {
    "id": "…", "title": "Platform Engineer", "company": "Example", "companyId": "…",
    "location": "Chicago, IL", "remote": false, "workMode": "hybrid", "employmentType": "full_time",
    "seniority": "mid", "salaryMin": 145000, "salaryMax": 180000, "salaryCurrency": "USD",
    "salaryPeriod": "year", "postedAt": "2026-11-01T00:00:00Z", "lastSeenAt": "2026-11-16T08:00:00Z",
    "applyUrl": "https://boards.greenhouse.io/example/jobs/42", "source": "greenhouse", "origin": "public_catalog",
    "skills": ["go", "postgres"], "status": "active", "descriptionPreview": "…"
  },
  "candidates": [],
  "company": { "id": "…", "name": "Example", "slug": "example", "logoUrl": "…", "openRoles": 12 },
  "companyRoles": [{ "id": "…", "title": "SRE", "location": "Remote", "postedAt": null }]
}
```

- `job.source` is the catalog employer’s ATS/provider label; it is not proof of the specific ingestion channel or a live employer verification.
- `job.origin` is `public_catalog` for shared catalog rows and `account_clip` for owner-scoped saved postings. A clip is not independent corroboration, even when its employer has an ATS provider. Older responses without `origin` must not earn independent-evidence credit.
- `job.id` is the canonical posting id. Send it back as `catalogJobId` when saving. `status` is `active` or `gone`, so a closed posting can still be an `exact` match.
- Salary is the posted range in `salaryPeriod` (`hour`, `day`, `week`, `fortnight`, `month` or `year`). Undisclosed values are `null`, never `0`. `postedAt` is `null` when the source gave no date. `descriptionPreview` is at most 280 characters.
- `candidates` is filled only for `possible`: up to 3 open roles, best first. The first one is `job`.
- `company` is the employer of the matched job, or else of the named company. A company with no open roles is omitted when nothing matched. `companyRoles` lists up to 4 of its other newest open roles.
- A miss returns `{ "matched": false, "confidence": "none", "job": null, "candidates": [], "company": null, "companyRoles": [] }`. `company` and `companyRoles` can still be present on a miss. A lookup that fails, takes over 3 seconds, or has no catalog store returns the miss shape with `unavailable: true`; the extension does not cache this as a normal miss or treat it as evidence against a posting.

## `PUT /applications/by-url`

Idempotently creates or updates the application. The extension sends an `Idempotency-Key` header and retries the same operation after offline or server failures.

```json
{
  "clientEventId": "7ffb8104-efc1-42e4-94aa-43acfa6e8e45",
  "url": "https://boards.greenhouse.io/example/jobs/42",
  "canonicalUrl": "https://boards.greenhouse.io/example/jobs/42",
  "ats": "greenhouse",
  "externalJobId": "42",
  "status": "applied",
  "title": "Platform Engineer",
  "company": "Example",
  "companyUrl": "https://example.com/",
  "location": "Chicago, IL",
  "description": "Extracted job description",
  "detection": {
    "fingerprint": "greenhouse:42",
    "source": "boards.greenhouse.io",
    "employmentType": "FULL_TIME",
    "salary": "",
    "datePosted": "2026-07-20",
    "validThrough": "",
    "detectedAt": "2026-07-21T12:00:00.000Z",
    "method": "json-ld",
    "confidence": 0.98,
    "evidence": "popup-manual",
    "extensionVersion": "0.9.1",
    "insights": {
      "employmentTypes": ["Full-time"],
      "workplaceType": "Hybrid",
      "salary": {
        "display": "$145,000–$180,000 a year",
        "value": null,
        "min": 145000,
        "max": 180000,
        "currency": "USD",
        "unit": "year"
      },
      "validThrough": "2026-08-15",
      "seniority": "Senior",
      "skills": ["TypeScript", "React", "PostgreSQL"],
      "completeness": 92,
      "signals": ["Structured job posting", "Compensation disclosed"]
    }
  },
  "appliedAt": "2026-07-21T12:02:00.000Z"
}
```

A capture of a job already saved from another website updates that application (`"created": false`, `"matchedBy": "sameJob"`): the first website stays the source, blank fields are filled, and the page joins `application.seenOn`. A response with `"created": true` may carry `possibleDuplicate`, as above.

Optional enrichment fields:

- Automatic captures carry `detection.evidence: "auto-capture"`. A job that was ever saved from this browser, or seen in the pipeline, is not added automatically again after it is removed. To take one back, send `PATCH /applications/{id}` with `{ "undoCapture": true }`. The server removes only a job an extension added, while it is under 30 minutes old and untouched: still `saved`, with no notes, tags, priority or follow-up. Otherwise it answers `409`. The response is `{ "status": "untracked", "removed": true }`.
- `separate` — `true` saves the page as its own application even when the same role is already saved from another website.
- `refreshOnly` — updates an already tracked posting; returns 404 for an untracked URL. It cannot create an application, change its stage or applied date, attach a résumé, or overwrite notes. Employer apply links captured earlier also match the original application. Missing fields are filled, existing nested metadata survives sparse captures, and descriptions expand only when they include the existing text. The five latest distinct observations stay private in `capture_payload.enrichmentObservations`. Shared catalog fields are never copied from browser captures.

- `applicationId` — joins the page to that application. The first website, notes and saved details stay; the page fills what is blank and joins `application.seenOn`. Sent for a sure match from another website, when the user answers "Same job", and when the tab was opened from Linear Jobs (`openJob`, or a tab that tab opened, for up to 6 hours) and the capture is that same posting: the opened URL, the same catalog job, or (after an ATS hop) the same company and title the web sent in `handoff`. A capture of any other posting in that tab sends neither `applicationId` nor `catalogJobId` and ends the tab's handoff. The response may say `"matchedBy": "applicationId"`; the extension does not depend on it.
- `catalogJobId` — the `job.id` from `POST /catalog/match`. An application with no linked job is linked to that posting's canonical row, so no personal copy is created. A malformed id, an id the user cannot see (hidden or another member's clip), or an application that already has a linked job leaves the link unchanged. The request still succeeds.
- `resumeId`, `resumeVariantId` — the résumé for this application. The extension sends them only when the person picked a résumé in the panel or attached one on the page, together with `resumeChosen: true`. Without that marker the server fills an empty résumé and never replaces one already linked. `/ai-apply/import-and-queue` takes the same fields.
- `applyUrl` — the employer apply link. It is sanitized like `url` and stored in the capture as `applyUrl`. A value that is not an http(s) URL is dropped.
- `companyUrl` — the employer's own website when the posting names one. The server keeps only its https origin and drops job boards, hiring platforms, and social profiles. `/ai-apply/import-and-queue` takes the same field.
- `company` — never a job-board host. When a posting hides the employer, send an empty value; a later capture that names the employer replaces a host stored by an older build.
- `post` — `{ "author", "authorHeadline", "authorUrl", "url", "postedAgo" }` for the feed post the job came from. Only string values for these keys are kept, each capped at 300 characters. `authorUrl` and `url` must be http(s) and are sanitized. The result is stored in the capture under `post`.
- Lead organizer fields — `priority` (`1..3`), `leadSource`, `employmentType`, `contractType` (`w2`, `c2c`, `1099`, `contract_to_hire`, `freelance`, `fractional`), `workMode`, `compMin`, `compMax`, `compCurrency`, `compUnit`, `tags`, `nextFollowUpAt`, `nextAction`, and `snoozedUntil`. When omitted on the real database store, `employmentType`, `contractType`, `workMode`, compensation, and `leadSource` are auto-derived from the captured posting metadata.

`GET /bootstrap` also includes `weeklyGoal`, `searchRoles`, `followUpsDueCount`, and `dailyPlanSummary` so the popup and side panel stay synced on load.

### Plan access and skipped companies

- **`features`** (`feature-access`) has the same shape as `GET /api/jobs/access`. `state` is `granted`, `upgrade` (a plan includes it), `unavailable` (no plan does yet), `signin` or `unknown`. The extension shows it and never decides it, so every Pro route still checks the plan. See [PRO.md](PRO.md).
- **`PATCH /excluded-companies`** (`excluded-companies`, scope `applications:write`) takes `{ "add": ["Acme"], "remove": ["Initech"] }` and answers `{ "excludedCompanies": ["Acme"] }`. Names match without regard to case. The list is `excludedCompanies` in the member's job preferences and holds 50 names; one more answers `409`. Without the capability, or while Linear Jobs cannot be reached, the names wait in the browser and go along with the next change.

The server should return the resulting status and application record. When the profile has an active resume, the response also carries `matchScore` (0–100) and `matchVerdict` — the extension caches them and the popup shows them as a "Match" fact. `detection` stays below 8 KB. Repeating `clientEventId` or the matching `Idempotency-Key` header must not create a duplicate.

`status` here is `saved`, `in_progress`, or `applied` only (and only ever advances forward: `saved` → `in_progress` → `applied`); every other stage goes through `PATCH /applications/{id}`. `appliedAt` must be a plausible past date, otherwise the server answers `400` and the update lands in Failed updates.

- `externalJobId` — the posting's id from the page or its address. A plain word in the address (`career`, `jobs-search`, `new`) is not an id and is left out. SuccessFactors sends `<company>:<career_job_req_id>`, because employers share its hosts and number their jobs alike.
- `observedUpdatedAt` — the application's `updatedAt` as the extension last saw it (from a status lookup or an earlier write), passed back unparsed. `/ai-apply/import-and-queue` takes the same field. When the row is newer, or the `clientEventId` was already applied, the server keeps its own notes, tags, and lead fields and lists them next to `application`: `"conflicts": ["notes", "tags"]`. The extension then keeps the local notes and tags and asks the user in the Track tab which version to keep.

## `POST /job-fit`

Scores the open posting against the main résumé (or `resumeId`/`variantId`) for the **Match** card: `score`, `verdict`, `matchedSkills`, `missingSkills`, and `resumeTitle`. `matched` is `false` and there is no score when the account has no résumé or the résumé is empty, so the panel asks for a résumé instead of showing 0%. The Linear Jobs pipeline scores saved roles the same way, so the panel and the pipeline show the same number.

## `GET /follow-ups/history?limit=40`

Requires `applications:read` (`scopeApplicationsRead`). Returns `{ "due": [...], "upcoming": [...], "history": [...], "counts": { "due": N, "upcoming": N, "history": N } }` so the Track tab and `Pipeline › Follow-ups` stay synchronized across scheduled follow-ups and completed outreach/reminder history.

## Sync, conflicts, and retries

**Stages.** Save and Applied use `PUT /applications/by-url`. Any other stage (interviewing, offer, rejected, withdrawn, …), and any stage change for a role Linear Jobs already has, is a `PATCH /applications/{id}`. For a role Linear Jobs does not have yet, the extension first queues a `saved` capture, then the PATCH; the PATCH waits in the queue until that capture lands and builds on the version it returns.

**Queued edits.** Notes, tags, follow-up date, next action, and stage edits are queued as one `application-patch` entry per application (keyed by canonical URL, or application ID), merged field by field, and sent as one PATCH. While an edit waits, the popup says "Saved locally · will sync". Notes are kept and sent up to 20,000 characters, the server's own limit. A field left out of `saveNotesTags` did not change and is not sent. Older versions kept only the first 5,000 characters: such a copy is never sent back, and an edit made on one is settled as a conflict.

**Follow-up reminders.** A reminder for a tracked application carries its `applicationId`, and the server's date decides: every fresh answer about the application moves the reminder and its alarm to `nextFollowUpAt` (or a later `snoozedUntil`), or removes them when there is no date, unless this browser's own change of the date has not synced yet. While Linear Jobs answers, the background's `getFollowUpQueue` lists such an application from `GET /follow-ups` only. Reminders for jobs that are not in the pipeline stay in this browser and are listed next to the server's.

**Conflicts.** Every notes, tags, follow-up, next-action, and stage PATCH carries `expectedUpdatedAt`: the exact `updatedAt` string the server last returned, never reparsed or reformatted. When the row changed since then (compared at millisecond precision) the server answers:

```json
{ "error": "This application changed elsewhere.", "code": "conflict", "application": { "id": "…", "notes": "…", "tags": [], "status": "…", "updatedAt": "…" } }
```

The extension merges per field against the version its edit started from: a field only it changed keeps its value, a field only the server changed takes the server's, tags merge as a set, and identical values are dropped. It retries the merged PATCH on the new `updatedAt` up to twice. When both sides changed the same field, the edit waits under Failed updates (reason "Needs review in Track"), and the Notes panel shows both versions with **Keep mine**, **Use Linear Jobs version**, and **Combine both** (notes joined without repeating the lines both versions start with, tags merged). Fields of that edit that merged cleanly are sent whichever choice the user makes. "Retry failed updates" never retries a conflict. An update that later conflicts reports the older conflict only when it touches one of its fields. Any parked edit, conflict or not, keeps protecting the local notes and tags until it is retried or deleted.

**Job limit.** A plan caps how many jobs a member adds or applies to in a day (20 on Free, none on Pro), counted once per job across the website and the extension. Past it, a capture that would add a job, and a save or `PATCH` that marks a saved job applied, answer:

```json
{ "error": "You have added or applied to 20 jobs today, the most your plan allows. Upgrade to Pro to add more.", "reason": "usage_limit_reached", "key": "tracked_jobs", "limit": 20, "remaining": 0, "period": "day", "min_plan": "pro", "resets_at": "…" }
```

with `402`. The update waits under Failed updates, to be retried after the limit resets or the plan changes. Automatic mode says so once and adds nothing for an hour. Updates to jobs already in the pipeline are not limited.

**Size.** Bodies are measured in UTF-8 bytes (`TextEncoder`), not characters. The description is cut to at most 56 KiB on a code-point boundary; if the whole body is still over 240 KiB, the page snapshot is dropped first and then the description shrinks further. The server caps bodies at 256 KiB and answers `413 {"code":"payload_too_large"}` above that; the extension then retries once, with the same `Idempotency-Key`, without the snapshot or feed post and with the description at most 16 KiB and the body at most 60 KiB.

**Retries.** Only a real `4xx` answer other than `408` and `429` is permanent. `401` pauses the queue until the user reconnects; every other permanent answer (including any `403`) becomes a Failed update. Network errors, timeouts, `408`, `429`, and `5xx` retry with exponential backoff up to one hour apart, for at least 12 attempts and 7 days of failing while online before the update is parked as "Gave up after a week offline". Time with Chrome closed, asleep, or offline counts only up to the scheduled backoff plus 15 minutes per gap. A flush while the browser is offline sends nothing and counts no attempt, and going back online requeues updates that ran out of time. `Retry-After` (seconds or an HTTP date, at most 24 hours) delays that update and holds the whole queue until it passes; a forced flush from the popup still tries. Failed updates can be retried, deleted one by one, exported as JSON, or cleared (after a second click) from Settings → Offline queue.

## `POST /telemetry`

Optional and off by default. Sent only while the user has turned on **Settings → Share anonymous reliability counts**, at most once an hour, to the paired API origin. The body holds up to 200 events and stays under 60 KiB; at most 1,000 events wait in the browser.

```json
{ "events": [{ "type": "extraction", "version": "0.9.1", "build": "store", "day": "2026-12-20", "host": "greenhouse.io", "ats": "greenhouse", "method": "jsonld", "confidence": 98 }] }
```

Every event carries `type`, `version`, `build` (`store`, `dev`, `workspace`, or `worker`), `day`, `host`, and `ats`. `host` is a recognized hiring site's registrable domain, or `other.invalid` for any other site. The remaining fields depend on `type`:

| `type` | Fields |
|--------|--------|
| `extraction` | `method` (`jsonld`, `adapter`, `dom`, `frame`, `fallback`), `confidence` (0–100) |
| `fill` | `provider`, `filled`, `total` |
| `deadLetter` | `code` |
| `runner` | `reason`, `outcome` (`submitted`, `needs_user`, `failed`, `canceled`) |

Any `2xx` removes the batch from the queue, and `400` or `413` drops it. `404` means the server does not offer this route: the extension clears the queue and sends nothing more until its next version. `403 { "code": "telemetry_disabled" }` pauses sending for 24 hours. `429` waits for `Retry-After`, at most 24 hours. A server may leave this route out; nothing else depends on it.

## AI Apply runner

Used only while the user has turned the runner on in the popup or side panel. Every route needs the `apply:run` scope; a `403 insufficient_scope` from any of them (a progress event or heartbeat mid-run included, which stops the run at its next step) turns the runner off with pause reason `scope` (shown in the popup, side panel, and the web app's bridge ping as `aiApplyPauseReason`), drops any undeliverable `finish`, and closes an unsubmitted run's tab. Every call is under the same API origin and `/api/extension/v1` prefix, with `Authorization: Bearer <ljx_ token>` and `credentials: 'omit'`. Every run-scoped `POST` body carries the claim's `"runnerId"`; run-scoped `GET` requests also send it in `X-AI-Apply-Runner-Id`. The server answers `400` without it and `409` when another runner now holds the run. Résumé and verification reads also return `409` when the lease expired or the run is no longer running. Run-scoped calls return `409` when the run was canceled in the web app or taken over; the runner then closes its tab and stops without calling `finish`. A run-scoped call that fails with a network error, `408`, `429`, or `5xx` is retried twice (1 s, then 2 s) before the run fails.

### `GET /ai-apply/status`

```json
{ "enabled": true, "entitled": true, "mode": "auto", "queued": 3, "needsUser": 1 }
```

Polled by a one-minute alarm before every claim. `entitled: false` indicates the account lacks `auto_apply` (LinearBits Pro), causing the runner to pause with `pauseReason: 'pro'` instead of claiming; the next `entitled: true` ends that pause and unlocks the controls. When the server cannot read the plan it answers `503`, never `entitled: false`, so the runner keeps its state and tries again. `enabled: false` means the user paused AI Apply in the web app (or lacks `auto_apply`), and the runner does not claim. Runner execution routes (`POST /ai-apply/claim`, resume, photo, answers, verification, events, account) also return `402` if the plan lacks `auto_apply`. `finish` and `proof` do not check the plan, so a run that reached the employer keeps its result when Pro ends mid-run; the runner and lease checks still apply. Every route returns `503` while the server's AI Apply module flag is off. `mode` is `manual`, `auto`, or `hybrid`; the extension only displays it.

### `POST /ai-apply/claim`

```json
{ "runnerId": "6c1f3f1e-8d2a-4b1c-9a7e-2f0d5b9c4e11" }
```

`runnerId` is a UUID generated once and kept in extension-local storage; it is required. The server cancels some queued runs at claim time instead of handing them out ("already applied to this role", "another AI Apply run is already applying to this role") and expires runs left waiting for the user ("expired after waiting 14 days for you"); the runner never sees those runs, only the updated queue counts. `204` means nothing is queued, or every remaining credit is held by runs other runners are working (each running run reserves one credit). `402` means the user is out of application credits; the runner stops claiming for one hour. `503` means the server cannot run AI Apply right now: secret storage is not configured, or the apply inbox is not ready or not delivering; the runner retries on its next alarm.

A run that is queued but held by pacing (the candidate's daily or hourly limits, the gap between starts, or an employer site resting) answers `200` with no run and a `Retry-After` header:

```json
{ "run": null, "hold": { "reason": "hourly", "until": "RFC3339", "retryAfterSeconds": 900 } }
```

`retryAfterSeconds` is between 30 and 900. The runner pauses claiming for that long (within its own pacing bounds) and shows the hold reason. Otherwise `200` returns the run and its packet:

```json
{
  "run": { "id": "uuid", "applicationId": "uuid", "jobId": "uuid", "status": "running", "applyUrl": "https://…", "atsProvider": "greenhouse", "attempts": 1, "leaseExpiresAt": "RFC3339" },
  "packet": {
    "job": { "id": "uuid", "title": "Platform Engineer", "company": "Acme", "location": "Remote", "applyUrl": "https://…", "description": "plain text" },
    "profile": { "fullName": "", "email": "<apply inbox address>", "phone": "", "location": "", "address": "", "linkedinUrl": "", "githubUrl": "", "portfolioUrl": "", "salaryExpectation": "", "workAuthorized": true, "needsSponsorship": false, "willingToRelocate": null, "gender": "", "veteranStatus": "", "disabilityStatus": "" },
    "coverLetter": "plain text or empty",
    "resume": { "available": true, "filename": "Sam_Rivera_Resume.pdf", "contentType": "application/pdf", "path": "/ai-apply/runs/<id>/resume" },
    "photo": { "available": true, "path": "/ai-apply/runs/<id>/photo" },
    "account": { "siteKey": "workday:nvidia.wd5.myworkdayjobs.com", "siteLabel": "NVIDIA (Workday)", "username": "<apply inbox address>", "email": "<apply inbox address>", "siteUsername": "samrivera4821", "password": "<generated>", "exists": false, "passwordRef": "<opaque>" },
    "policy": { "acceptRequiredConsents": false, "maxPages": 12 }
  }
}
```

The runner opens `run.applyUrl` (falling back to `packet.job.applyUrl`; HTTPS only) in a background tab. `account.exists: false` means it creates the employer-site account if the site demands one; `true` means it signs in. A sign-up form gets `account.email` in its email fields (including a re-enter-email field) and `account.siteUsername` — the candidate's one stable username — in a separate username field; a sign-in form gets `account.username`, the login the account was created with (the apply email for a new account). When `exists` is `false`, `password` is a new random password generated for this site alone (every employer site gets its own) and `passwordRef` is an opaque token bound to this run that names it; the runner echoes `passwordRef` on `/account` so the server stores exactly the password typed. The packet stays in memory for the run and is never written to storage. The first autofill pass fills core contact fields; saved screening answers are resolved on the server through `/answers`, so the claim packet omits the candidate's answer library. `policy.maxPages` defaults to 12 when absent.

While review before submit is on, a cover letter AI wrote that the candidate has neither edited nor approved is withheld: `coverLetter` is empty and `policy.coverLetterHeld` is `true` (absent otherwise). The candidate approves it with the run's other answers, and the next claim of the run carries the approved text in `coverLetter` and `approvedAnswers`.

The runner types a site password only on the claimed HTTPS apply origin and the host in `account.siteKey`. On shared ATS boards, the tenant path (or Greenhouse `for` board) must also match. The page routine rechecks the exact tab URL and rejects sign-in forms that submit outside that site scope; a mismatch pauses the run for the user with `account-site`.

### `GET /ai-apply/runs/{id}/resume`

Returns the résumé bytes. The runner reads `Content-Type` and the `Content-Disposition` filename (falling back to `packet.resume`), rejects files over 10 MB, and attaches the file to the résumé/CV input. `packet.resume.path` is used only when it matches `/ai-apply/runs/<id>/resume`.

### `GET /ai-apply/runs/{id}/photo`

Returns the candidate's profile photo when `packet.photo.available` is `true`, for a site that asks for one. The runner reads `Content-Type` and the `Content-Disposition` filename and rejects an empty file or one over 2 MB.

Packet fields the runner also reads when present:

- `packet.approvedAnswers: [{ "question", "answer" }]` (or `packet.approved.answers`) — answers the user approved in Linear Jobs. A required non-EEO question whose label matches is typed with that answer exactly as written (no trimming or rewording; a native date or number input gets it in the form it takes), counted as `approved` in the `answers` event, and never sent to `/answers`.

### `POST /ai-apply/runs/{id}/answers`

Sent only for required fields that are still empty after the vault fill (and, once per page, for fields the form flags as invalid after Next/Submit):

```json
{
  "questions": [
    { "key": "name:question_3", "label": "How did you hear about this job?", "type": "select", "options": ["LinkedIn", "Employee referral"], "required": true }
  ],
  "runnerId": "…"
}
```

`key` is derived from the field's `name`, then `id`, then Workday `data-automation-id` (`name:…`, `id:…`, `wd:…`, `radio:<name>`, `checkbox:<name>`). `type` is `text`, `textarea`, `date` and `number` (native inputs of those types; a date answer is `yyyy-mm-dd`), `select` (native selects and ARIA listboxes/comboboxes), `radio`, or `checkbox`; a single checkbox is sent with options `["Yes", "No"]`, and so is a question drawn as Yes and No buttons (type `radio`). A group of checkboxes adds `"multiple": true`: its answer may name several options, one per line. Older builds send `text` for dates and numbers and never send `multiple`. At most 300 options are sent.

```json
{ "answers": [{ "key": "name:question_3", "answer": "LinkedIn", "source": "library" }] }
```

`source` is `library`, `profile`, `ai`, `template`, or `none`. An AI answer may include `provider` (`platform` or a connected provider ID); the runner records its safe display name with the accepted-answer count, without recording answer text or credentials. AI drafts (at most 8) run in parallel under an 18-second deadline so the call finishes inside Chrome's 30-second service-worker fetch limit; a draft still running at the deadline comes back `none`. For select/radio/listbox fields the runner picks the option that equals the answer (case-insensitive, punctuation counted first, so "C++" is not "C"), then one that starts with it, then one that contains it, on whole words; when two options fit equally well it picks none. A required question answered with `none`, an empty answer, or an answer that matches no option ends the run as `needs_user` with reason `unknown-field:<label>`: the whole question, up to 200 characters. A required file the runner cannot attach ends it with the same reason, a last event `upload`, and `"missingFile": "<label>"` in `finish`, because a typed answer cannot settle it; servers that do not know the field ignore it. A native date or number input gets an answer in the form it takes, approved answers included: "February 1, 2027" becomes `2027-02-01` and "120,000 USD" becomes `120000`. EEO/demographic questions accept only `profile` or `library` answers.

AI never drafts attestations, EEO responses, work authorization, sponsorship, relocation, pay, notice period, start-date, preferred-name, or job-source facts. Saved factual answers for these questions require an exact normalized question match; otherwise the runner asks the user. Signature and explicit certification or agreement answers are never reused. The profile's desired salary is never used for a current-pay question, and its legal first name is never used as a preferred name.
Signature fields always wait for the candidate with reason `signature`, even when required consents are enabled or a matching answer was saved. Required legal attestations wait with reason `attestation`: any single box about them, and any question that asks the candidate to certify, attest, or declare something, or to accept arbitration, a waiver, or a confidentiality agreement. Questions of fact in other fields (age, citizenship, clearance, criminal record, background check, certifications, non-compete) go to this route, where only a saved or profile answer is used. The consent setting covers privacy and terms notices only. Applicant profile values never fill another person's name, contact details, or work-eligibility question.

### `POST /ai-apply/runs/{id}/account`

```json
{ "runnerId": "…", "siteKey": "workday:nvidia.wd5.myworkdayjobs.com", "siteLabel": "NVIDIA (Workday)", "loginUrl": "https://nvidia.wd5.myworkdayjobs.com/…/apply/applyManually", "status": "created", "passwordRef": "<from the claim>", "loginWith": "username" }
```

`created` after the site accepts the sign-up form, `verified` after its email verification completes (or after a first successful sign-in when `exists` was `false`), and `failed` when the site rejects the account. `loginUrl` is the sign-in/sign-up page; the server drops its query and fragment. `loginWith` is `username` when the sign-up form had a separate username field (the server stores the candidate's username as the account login) and `email` otherwise. The password itself is never sent: `passwordRef` names it. A new account without `passwordRef`, or with a token not minted for this run, is refused with `400`. The response `{ "account": { … } }` is read only for its `status` (anything but `failed` means the account now exists).

### `GET /ai-apply/runs/{id}/verification?since=<RFC3339>`

Polled every 5 seconds for up to 3 minutes when a page asks for a code or says to check email. `since` is 30 seconds before the click that triggered the email (or 1 ms after the previous code's `receivedAt` on a retry). The server reaches 30 seconds further back for clock skew, so on a retry the runner ignores any result whose `receivedAt` is not after the code it already used.

```json
{ "found": true, "code": "482913", "link": "https://…", "from": "…", "subject": "…", "receivedAt": "RFC3339" }
```

A code is typed into the page's code input(s); when the page has no code input and `link` is HTTPS, the link is opened in the same tab, but only when it is on the apply site's own registrable domain (on a shared ATS domain such as `greenhouse.io`, `myworkdayjobs.com`, `lever.co` or `bamboohr.com`, only the same tenant) and never on a multi-tenant host (Google Docs and Forms, Microsoft and SharePoint, Typeform, Notion, Airtable, link shorteners, static hosting and cloud storage domains, and similar). Any other link hands off as `needs_user` / `verification`. `{ "found": false }` until the timeout ends the run as `needs_user` / `verification`.

### `POST /ai-apply/runs/{id}/events`

```json
{ "step": "submit", "detail": "Submitting the application", "url": "https://job-boards.greenhouse.io/acme/jobs/4012345" }
```

The body also carries `runnerId`. `step` is one of `open`, `apply-button`, `signup`, `signin`, `verify`, `fill`, `upload`, `answers`, `next`, `submit`, `confirm`, `captcha`, `error`. An `answers` event may include `providers`, an array of at most eight distinct known provider IDs (for example `platform` or `anthropic`) that supplied accepted answers. The server stores those IDs for Activity search; it never stores provider tokens in an event. `detail` is at most 200 characters (the server trims anything past 300) and never contains a password or code; `url` never includes the query string. The response `{ "leaseExpiresAt": "RFC3339" }` doubles as the heartbeat: the runner sends a heartbeat event (repeating the last step) after 45 seconds without one.

The `submit` event is the server's last chance to stop a run before Submit. `409 { "code": "review_required" }` there means the user must review the answers first: the runner does not click Submit, finishes `needs_user` / `review-before-submit`, keeps the tab, and shows "Review the answers AI Apply wrote for <title> at <company> in Linear Jobs → AI Apply. The run continues once you approve them."

When the claim set `policy.coverLetterHeld`, the `submit` event adds `"coverLetterField"`: whether any form of the run had an empty cover letter field (a text box or a file). The server then puts the withheld letter up for approval too, unless the value is `false`; without the field it assumes there was one. A run that stops on a required cover letter file (`unknown-field:Cover letter…`) becomes the same review hold, and its `finish` answers `200` with `reason: "review-before-submit"`.

### `POST /ai-apply/runs/{id}/proof`

Multipart form: `kind` (`review` just before Submit, `confirmation` on the confirmation page) and `image` (JPEG, at most 1.5 MB), with the usual `Authorization`, `X-AI-Apply-Runner-Id`, and version headers. Proof screenshots are opt-in: the runner captures only when the user turned on **Save proof screenshots** (runner state `proofScreenshots`, off by default) and Chrome has granted the optional `<all_urls>` permission, which `chrome.tabs.captureVisibleTab` requires for a tab the extension opened in the background. It captures only when the run's tab is the active tab of a focused window, checked again before every capture, and after each capture `tabs.query({ active: true, windowId })` must still return the run's tab or the image is discarded, so it never keeps a picture of another page; otherwise it skips the proof silently. The self-hosted worker never captures. A failed upload never affects the run.

### `POST /ai-apply/runs/{id}/finish`

```json
{ "outcome": "submitted", "reason": "", "confirmation": "Thank you for applying.", "confirmationUrl": "https://…", "confirmationSnippet": "Thank you for applying.", "runnerId": "…" }
```

`outcome` is `submitted`, `needs_user`, or `failed`; `outcome`, `reason`, `confirmation`, and `runnerId` are always present, and `submitted` outcomes may attach sanitized `confirmationUrl` (origin + path) and `confirmationSnippet` for persisted proof receipts. A required file the runner cannot supply adds `"missingFile": "<label>"`, right after an `upload` event. `reason` is at most 300 characters. Values: `captcha`, `consent`, `signature`, `attestation`, `verification`, `unknown-field:<label>`, `account`, `account-site`, `changed-page`, `stuck`, `uncertain-submit`, `no-submit-button`, `stopped`, `job-board`, `review-before-submit` (needs_user); `timeout`, `closed`, `posting-closed` (the employer page says the job is closed), `no-form`, `max-pages`, `invalid-url`, `invalid-packet`, `interrupted`, `rate-limited`, `blocked`, `error` (failed). `rate-limited` and `blocked` also rest that employer site, so later claims for it are held. `changed-page` means the tab moved away from the inspected HTTPS application page before a form action, or opened on an unrecognized origin. Explicit Apply links and embedded forms add their HTTPS origins before navigation. `job-board` means the claimed apply URL, the tab, or the page's only way in is a job board (LinkedIn, Indeed and its country sites, Glassdoor, ZipRecruiter, SEEK, XING, matched by registrable domain): the runner never automates it and never clicks "Apply with LinkedIn"-style buttons. Once Submit has been clicked, every ending other than a confirmed submission is reported as `needs_user` / `uncertain-submit` — including the 8-minute limit, errors, the page limit, the user turning AI Apply off, the user closing the tab, and recovery after the service worker restarts — and the tab stays open and focused (the server stores a later `failed` after a possible submit the same way for older clients). `confirmation` is the confirmation message, at most 500 characters. After `submitted` or `failed` the runner closes the tab; after `needs_user` it leaves the tab open and focused. A `finish` that cannot be delivered (network error, `408`, `429`, `5xx`) is retried on the next alarm, even while AI Apply is off, so it never blocks Disconnect for long. Any other `4xx`, `401` and every `403` included, is final: the runner drops the report and the server's lease expiry settles the run, so Disconnect is never blocked by a report that can never land.

When the run's lease lapsed before the confirmation page (the `confirm` event answers `409`), the runner still posts `finish` with `submitted` and the same `runnerId`: the server accepts a late `submitted` from the runner that held the run (requeued, `needs_user`, or failed by timeout) and charges it once. Only when that `finish` is refused too (`409`) does the runner treat the run as canceled, keeping the tab with the user as `needs_user` / `uncertain-submit`. The same holds when a heartbeat or progress event after Submit answers `409`: the runner looks at the tab once more (within one page step) and posts a late `submitted` when the page confirms. A `409` on the pre-Submit `submit` event still stops the run before Submit is clicked.

`failed` / `interrupted` (sent after a service-worker restart, before any Submit) answers `200 {"run":{"status":"queued",…}}`: the server puts the run back in the queue. The popup then shows the run as "back in the queue", not failed.
