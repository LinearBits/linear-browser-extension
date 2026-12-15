# Linear Job Companion 0.4.0

This release adds **AI Apply**, an opt-in runner that applies to the jobs you queue in Linear Job. Autofill and submit detection work as before: they never click a final-application control.

1. AI Apply section in the popup and side panel: turn the runner on or off, see the job, company, and step it is working on, the queue and needs-you counts from Linear Job, and a link to the AI Apply queue in the web app.
2. Off by default. Turning it on requests access to HTTPS sites from your click, and it does nothing without that access, a connection token, or while AI Apply is paused in the web app.
3. One application at a time, in a background tab: it clicks Apply (Workday: Apply Manually), fills the form from your vault, attaches your résumé and cover letter, asks Linear Job only for required questions that are still empty, and clicks through Next and Submit.
4. Employer-site accounts: creates or signs into the account with the credentials Linear Job issued (your apply-inbox address as the username), and types the password only into that site's own sign-in or sign-up form.
5. Email verification: enters the code Linear Job reads from your apply inbox, or opens the emailed verification link, polling for up to three minutes.
6. Safe hand-offs: it stops, brings the tab to the front, and notifies you ("AI Apply needs you to finish <title> at <company>") for any CAPTCHA, a required consent box you have not pre-approved in Linear Job, a verification that never arrives, or a required question it cannot answer. It never touches a CAPTCHA and never clicks Submit twice.
7. EEO and demographic questions are answered only from your own saved values.
8. Guard rails: a page-transition cap from your AI Apply policy, an 8-minute limit per application, a heartbeat to Linear Job at least once a minute, immediate stop when you cancel the run in the web app, and an hour's pause when you are out of application credits.
9. The action badge shows **AI** while a run is active.

AI Apply keeps the run's data (vault, answers, résumé, site password, verification codes) in memory for that run only, and never sends passwords or codes back to Linear Job.
