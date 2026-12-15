# Release notes — v0.6.0

## A compact, faster companion

- **Redesigned workspace.** One sticky app bar, a compact job card, and four tabs (**Role**, **Apply**, **Track**, **Settings**) replace the long three-tab page. Every tool is a one-line section with its status in the header, so you see the whole picture without scrolling and expand only what you need. Sections remember whether you left them open.
- **Fit ring.** The job card shows the match score at a glance: the ATS score once you run it, the capture match score from Linear Job, or how many of the posting's skills are on your profile. Click it to run ATS scoring.
- **At-a-glance chips.** Workplace type, pay range (for example `$165K–$205K/yr`), seniority, and days left to apply sit under the title.
- **Next step, inline.** The card names the next best action and highlights the button that does it (Save, then Mark applied) instead of repeating it.
- **Honest skill match.** Skills are compared only with the skills on your Linear Job profile. Without a connected profile the extension lists the posting's skills and no longer shows a guessed match.
- **Status as a toast.** Results appear briefly at the bottom instead of a permanent status line; screen readers still hear every update.
- **Side panel.** At 560px and wider the sections flow into two columns and the four main actions sit in one row.

## New features

- **This week (Track tab).** A weekly application goal with a progress ring, a Monday-to-Sunday bar for each day, and a day streak. It counts roles you mark applied, roles that submit detection records, and applications AI Apply submits. Set the goal in Settings → Weekly goal.
- **Follow-ups due.** Reminders that are due today or overdue are listed on the Track tab with Open and Done, and the Track tab shows how many are waiting. A role's existing reminder now shows when you reopen it.
- **Quick copy (Apply tab).** Save the answers you paste into every form (portfolio, LinkedIn, notice period, work authorization, salary expectation) and copy one with a click or from the command palette. Snippets stay in this browser.
- **Keyboard.** Press `1`–`4` to switch tabs; the command palette also lists your snippets and jumps straight to any section.
- **Header indicators.** An **AI** chip shows when AI Apply is on (with a pulse while it applies) and opens the Apply tab; a cloud chip shows queued offline updates and opens the queue. The Apply tab shows how many AI Apply runs need you.

## Unchanged guarantees

Autofill and submit detection never click Submit. AI Apply stays off until you turn it on. No permissions were added. Snippets and the weekly activity log are stored only in extension-local storage, never synced, and are scoped to the connected account like notes and reminders.
