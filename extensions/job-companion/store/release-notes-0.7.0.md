# Release notes — v0.7.0

## Brighter, and at home in Linear Job

- **A brighter look.** The companion now uses the same color system as the Linear Job web app: a gradient accent on the active tab, primary buttons, and job card, a colored icon for every section, and a soft accent glow behind the header. Company initials get their own color when a site has no icon.
- **Accent colors.** Pick indigo, violet, teal, sky, fuchsia, or orange in Settings → Appearance.
- **Auto theme.** Auto (the default) follows LinearBits: open Linear Job in light or dark mode and the popup and side panel match it, even while the side panel is open. Before you pair, Auto follows your system.

## 20 small upgrades

1. **Undo** a stage change (Save, Mark applied, or the stage menu) from the toast for 7 seconds. Undoing an application also removes it from this week's count.
2. **Copy clean link** (`L`) copies the posting URL without LinkedIn and marketing trackers.
3. **Referral ask** and 4. **Thank-you note** drafts join Outreach.
5. **Honest outreach drafts.** Drafts match the role family (designer, product manager, sales, data, and more) instead of assuming software engineering, claim experience only in skills on your profile, and the pay note no longer calls an unposted range "aligned".
6. **Word counter** under the cover letter (with a 150-word target for Concise) and 7. under screening answers.
8. **Download a cover letter** as a `.txt` file named for the company and role.
9. **Look up a skill gap.** When the LinearBits Tech Encyclopedia is open to everyone, a missing skill links straight to it.
10. **Tomorrow** joins the follow-up reminder options.
11. **Due chips.** Follow-ups show "Overdue 2d", "Today", or "Tomorrow".
12. **Job-search log.** Export every role you saved or applied to (date, stage, role, company) as CSV, handy for unemployment-benefit or coaching check-ins.
13. **Weekly recap.** Copy a one-paste summary of this week's applications.
14. **Greeting.** The Track card opens with a time-of-day greeting and how many applications are left this week.
15. **Celebrations.** Confetti when you reach your weekly goal (once a week) and when you record an offer. Skipped when your system asks for reduced motion.
16. **Pay per year, month, or hour.** Switch a posted range with one click.
17. **Company research.** One-click LinkedIn, Glassdoor, and news searches in the Company section.
18. **New shortcuts.** `N` opens notes, `O` opens Linear Job, `Alt+1`–`Alt+9` copies a snippet, and snippets show their number.
19. **What's new.** A dismissible card lists the highlights once after an update (never on a fresh install).
20. **Appearance section** in Settings with the theme switch and accent picker.

## Linear Job web app

- Linear Job shows your Companion week (applications against your goal, day streak, follow-ups due) in the Companion menu and on the extension page. Only these counts are shared, never role titles, companies, or snippet text.
- **Open with Companion** on a job or application in Linear Job opens the posting with the side panel beside it.

## Fixes

- The side panel no longer keeps the previous tab's job (and its Save / Mark applied buttons) after a tab switch fails to load, ignores late results from an earlier tab, and no longer re-renders when a background tab (for example an AI Apply run) finishes loading.
- Notes typed just before switching tabs are saved to the role they were typed for.
- Single-key shortcuts pause while a dialog such as the autofill preview is open.
- "Untracked" can no longer be picked for a tracked role (it silently became Saved on the server).
- Follow-up reminders are re-armed after Chrome restarts or the extension updates, and clicking a reminder notification opens the role.
- A deadline later today reads "0 days", not "1 day".
- Company and pay details loaded for one tab no longer appear under the next tab's job.
- The pipeline stage menu reverts and explains when an update fails.
- The AI Apply status poll pauses while the side panel is hidden.
- Pairing from a web page is accepted only for LinearBits itself or that page's own local development server.
- ATS fit no longer shows a made-up number when Linear Job can't score: without profile skills it says what's missing, and a local skill-overlap number is labeled **estimate** (the fit ring reads *Est.*).
- Interview-prep and skill links only point at Learn pages you can open; feature-gated and admin-only pages are left out.
- Pages Chrome won't let extensions read (new tab, `chrome://`, the Web Store) get a plain explanation instead of Chrome's error text, and Rescan asks for site access when the side panel needs it.
- The popup and side panel stay in sync when both are open, including after switching accounts.
- Copy and other actions that fail now say so instead of failing silently.
- Calendar (.ics) follow-ups for a date-only deadline land on that local day.

## Permissions

- Adds `favicon`, which reads company icons from Chrome's own favicon cache. Company domains are no longer sent to an outside icon service. Chrome shows no new warning for it.
