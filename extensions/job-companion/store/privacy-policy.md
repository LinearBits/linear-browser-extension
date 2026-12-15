# Job Companion privacy policy

**Last updated: December 15, 2026**

Job Companion helps a user save job postings, track applications, explicitly autofill application forms, and, only if the user turns on AI Apply, submit queued applications on the user's behalf through the user's Linear Job account.

## Data the extension handles

- Job-post information visible on the current page, including title, company, location, description, source URL, posting identifier, structured job metadata, and locally inferred workplace, pay, deadline, seniority, skill, visa and on-site policy, posting-age, and completeness signals. On a LinkedIn hiring post this also includes the post author's name, headline, and profile link, which are saved only when the user saves the job.
- Application state chosen by the user or detected after a real submit event and matching confirmation page.
- A Linear Job connection token, API URL, app URL, locally cached job status, pending submission signal, and offline sync queue.
- Applicant-vault fields returned by Linear Job only when the user presses Autofill, and the user's saved screening answers and profile summary, which the popup loads to suggest answers.
- While AI Apply is on: the queued job, the applicant vault (whose email is the user's Linear Job apply-inbox address), saved and generated screening answers, the cover letter, the résumé file, employer-site account credentials issued by Linear Job, and email verification codes or links that Linear Job reads from the apply inbox.

## How data is used

Job and application data is sent to the Linear Job API only to create, update, or look up the user's own pipeline records, and, before the user saves, to check the job's canonical link, title, company, and location against the LinearBits Jobs catalog so the popup can show whether the posting is already listed. That catalog lookup is not stored. The connection token authenticates those requests. Applicant-vault data is placed into matching form fields on the current page after an explicit user action; the extension does not store that vault locally.

Submit detection reads page text locally to recognize common confirmation signals. It sends application metadata and detection evidence to Linear Job only after correlating a confirmation signal with a recent native form submit or explicit final-application control in the same tab. Autofill and submit detection never submit a form.

## Job detail refresh (optional)

Update job details refreshes an already tracked job without changing its application stage, notes, or résumé. An optional setting, off by default and reset on reconnection, refreshes tracked jobs while Companion inspects supported Greenhouse, Lever, Ashby, or SmartRecruiters pages. It does not create jobs from browsing, read application form answers, or track general browsing history. You can turn it off in Settings. Up to five recent job-detail observations, including source and observation time, are kept privately with the application for source history.

Browser-captured descriptions and personal application data are not published to the shared catalog. A capture linked to an existing shared job may request a refresh from its independently configured employer source only after that exact source has been approved for this use; normal provider controls and collection checks still apply.

## AI Apply (optional)

AI Apply is off until the user turns it on in the extension. While it is on, the extension checks the user's AI Apply queue at Linear Job once a minute, claims one queued application at a time, and opens that job's application page in a background tab. In that tab only, it reads the page, fills the form, downloads the user's résumé from Linear Job and attaches it, creates or signs into the employer-site account with the credentials Linear Job issued for that site (typing the password only into that site's own sign-in or sign-up form), enters the email verification code Linear Job read from the apply inbox or opens the emailed verification link, and submits the application.

It sends Linear Job: progress events (a step name, a short description, and the page address without its query string), the labels and options of required questions it could not fill from the vault, the employer-site account status, and the outcome with the page's confirmation message. It never sends passwords or verification codes back, never solves or interacts with a CAPTCHA, and never ticks a required consent or terms box unless the user's AI Apply settings allow it. Demographic and EEO fields are filled only from the user's own saved values. When it cannot finish, it stops, brings the tab to the front, and shows a notification so the user can complete the application. The run's data is kept in memory for that run only.

## Storage and sharing

What the extension keeps in the browser, and when it is erased:

- **Until Disconnect:** the connection token, and a profile summary from Linear Job (name, headline, skills, résumé list, pipeline counts, and the connection's permissions) in extension-local storage.
- **Until the browser closes:** the user's saved screening answers, in the browser's session storage (or the extension's memory). They are never written to disk and are fetched again from Linear Job when needed. Disconnect also clears them.
- **Until "Disconnect and erase local data" or uninstall:** API and app URLs, cached job status, up to five recent sanitized job summaries, notes and tags, follow-up reminders, pending and rejected offline updates, the AI Apply on/off switch, runner ID, queue counts, and a title/company/outcome summary of the latest run. When the user switches to another Linear Job account, this data is set aside for up to five accounts (without any profile summary or saved answers) and restored if the same account connects again; Disconnect keeps it for the same reason.

So are two things that never leave the browser: quick-copy snippets the user types (up to 30 short label/text pairs), and a 180-day activity log of roles the user saved or applied to (date, status, role title, and company) that powers the weekly goal and streak. The user can export that log as a CSV file from the Track tab. When a LinearBits page asks, the extension tells the LinearBits web app only counts derived from local data (applications this week, the weekly goal, the day streak, follow-ups due, and the number of snippets and queued updates), never role titles, companies, or snippet text; the web app in turn tells the extension whether it is in light or dark mode so the popup can match it. Company icons on the job card come from Chrome's own favicon cache, so company domains are not sent to an icon service. Snippets can be deleted one by one in the popup. Recent summaries exclude job descriptions, form values, applicant-vault data, and connection tokens. Synced records are retained under the user's Linear Job account according to the service's account-retention controls. Data is not sold, used for advertising, or shared with unrelated third parties.

## Permissions and user control

The extension requests access to the active page for extraction and explicit actions. Persistent access for tracking is optional and limited to the current job site plus any detected embedded application origin needed by the same flow. Turning on AI Apply requests access to HTTPS sites so it can open employer application pages; it is used only in the tab AI Apply opens. Access is requested only from a user action and can be revoked from the popup or browser extension settings, and AI Apply can be turned off at any time. The recent-job list can be cleared in the popup. Disconnect removes the saved connection token, the profile summary, and the saved answers; it keeps queued updates and notes so reconnecting the same account restores them. Settings → "Disconnect and erase local data" also removes every account's queued and rejected updates, notes, snippets, reminders, activity log, recent jobs, and cached status in this browser; it first says how many unsynced updates would be lost and asks for a second click. Uninstalling the extension removes its browser-local storage; pipeline records can be deleted from Linear Job.

## Security

Production API requests use HTTPS and a bearer connection token. Tokens are stored in extension-local storage, excluded from logs and job payloads, and sent only to the API origin configured by the user.
On linearbits.com the pairing bridge runs only on Jobs app pages (`/jobs`). That path limit is defense in depth, not isolation: other LinearBits apps share the same origin, and any page on it can open a `/jobs` window or change its own address to a `/jobs` path without reloading. What protects the connection is that pairing needs a click on the page, verifies the token with Linear Job, and never moves the extension to another account or server without Disconnect in the extension first. Single-use pairing codes, planned for a later release, will provide real isolation.
Job URLs are canonicalized before transmission: fragments, known marketing parameters, and credential-like query parameters are removed. Status lookups send that identity in a JSON request body rather than an access-log query string.

## Contact

Questions, privacy requests, and account-deletion requests can be sent to `support@linearbits.com`. The public copy is available at https://linearbits.com/jobs/legal/browser-extension-privacy and extension help is available at https://linearbits.com/jobs/support/browser-extension.
