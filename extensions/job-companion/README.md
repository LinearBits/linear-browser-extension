# Job Companion (`@linearbits/extension-job-companion`)

A Chrome extension for people who are applying for jobs. It reads the posting on the page, checks it against your [Linear Jobs](https://linearbits.com/jobs) pipeline, scores it against your résumé, saves it, and fills application forms after you review a preview. The popup and Chrome's side panel share one interface.

An optional **AI Apply** runner can submit applications you queued in Linear Jobs, one at a time. It is off until you turn it on, and it returns the tab to you when it cannot finish safely. Autofill on its own never submits a form.

![Job Companion popup before pairing or opening a job posting](../../docs/job-companion.png)

- [What it does](#what-it-does)
- [Install, pair, update and remove](#install-pair-update-and-remove)
- [Supported sites](#supported-sites)
- [Permissions](#permissions)
- [Data](#data)
- [Using the extension](#using-the-extension)
- [Web app bridge](#web-app-bridge)
- [Local development](#local-development)
- [Release commands](#release-commands)
- [Files](#files)
- [Security and privacy invariants](#security-and-privacy-invariants)
- [Troubleshooting](#troubleshooting)

## What it does

| Area | What you can do |
| --- | --- |
| Find | Open [97 job sites](#home-and-job-sites), or your own, with one search. Drag them into any order, as a grid or a list |
| Understand | Read each posting [in brief](#tools-and-the-newer-role-sections), with what to check, how long it has been open and a copy you can keep |
| Organize | Use the [Tools tab](#tools-and-the-newer-role-sections): history, a later list, your numbers, templates for messages and answers, checklists, a pay converter, a focus sprint, reminders, time zones, a scratchpad, history insights and backup |
| Capture | Read a job posting or a LinkedIn hiring post, edit the details and save it to your pipeline. Choose [Ask me or Automatic](#ask-me-or-automatic) to have Companion check the jobs you open |
| Recognize | See when a job is already in your pipeline, even when you saved it from another website |
| Review | Check the résumé match, your must-haves, posting credibility, visa and work eligibility wording, pay and closing date. Compare up to four jobs, and skip companies |
| Apply | Pick a résumé version, preview each field, autofill, undo, and attach your résumé or cover letter |
| Finish | List what autofill left empty, draft answers to required questions and copy verification codes from your apply inbox |
| Track | Mark a job in progress or applied, add notes and tags, and act on follow-ups |
| Automate | Let [AI Apply](#ai-apply-runner-opt-in) complete queued applications in a background tab |

Longer work, such as managing the pipeline, contacts, interviews, cover letters and saved answers, happens in the Linear Jobs web app. Companion links to it.

## Install, pair, update and remove

**Chrome Web Store.** Install [Linear Job Companion](https://chromewebstore.google.com/detail/linear-job-companion/lcjpmhejmdalhfmnomhkiaknlhdahfig). Chrome updates it for you.

**From a release.** Download `linear-job-chrome-v<version>.zip` from the [latest release](https://github.com/LinearBits/linear-browser-extension/releases/latest) and extract it. Open `chrome://extensions`, turn on **Developer mode**, choose **Load unpacked** and select the folder that contains `manifest.json`.

**From source.** The source is version `0.11.1`. Build it as described in [Local development](#local-development), then load `dist/chrome/` the same way.

**Pair.** Saving, matching and autofill need a Linear Jobs account.

1. Open [linearbits.com/jobs](https://linearbits.com/jobs) while signed in, and choose **Connect Job Companion**. If you do not see it, open **Jobs → AI Apply → Setup** and choose **Connect this browser**.
2. Check the email address in the window the extension opens, then select **Connect**.

You can instead choose **Create connection key** in **Jobs → AI Apply → Setup** and paste the key, which is your connection token, in **Settings → Use a token or custom server**.

**Update an unpacked copy.** Rebuild or replace the folder, then select the reload icon in `chrome://extensions`. Your connection and queued updates stay in place while the folder path is the same.

**Remove.** Open **Settings → Manage local data** and select **Disconnect and erase local data** first. That revokes the connection and deletes your jobs, notes and queue from this browser. The server addresses and a few display preferences stay until you remove the extension. Then remove the extension in `chrome://extensions`. Your pipeline stays in Linear Jobs.

## Supported sites

Companion reads any `http` or `https` page you open it on. It has specific support for these hiring sites, and uses the page's structured data and layout elsewhere.

| Kind | Sites |
| --- | --- |
| Applicant tracking systems (22) | Greenhouse, Lever, Workday, Ashby, SmartRecruiters, iCIMS, Taleo, BambooHR, Workable, Rippling, Gem, Jobvite, JazzHR, Recruitee, Personio, Pinpoint, Dover, Breezy, SuccessFactors, Eightfold, Oracle Cloud, Amazon Jobs |
| Job boards (7) | LinkedIn, Indeed, Glassdoor, ZipRecruiter, Dice, Wellfound, Handshake |

An applicant tracking system (ATS) is the software an employer uses to run its application form. Recognition is by host name in [`extract-url.js`](extract-url.js). Autofill has field maps for 22 of these sites and a general matcher for other forms. The sites without a map are Eightfold, Oracle Cloud, Amazon Jobs, LinkedIn, Dice, Wellfound and Handshake. AI Apply never runs on job boards.

## Permissions

| Permission | Why |
| --- | --- |
| `activeTab` | Reads the current tab after you open Companion there |
| `scripting` | Runs the extraction, autofill, **Fill login** and submit-detection code on pages you allowed |
| `storage` | Keeps settings, the encrypted connection token, the offline queue and local history |
| `alarms` | Retries queued updates, runs follow-up and job site reminders, renews the connection and, while AI Apply is on, checks the queue every minute |
| `sidePanel` | Docks the same interface beside the page |
| `tabs` | Follows the current tab in the side panel and opens job and Linear Jobs pages |
| `contextMenus` | Adds save, autofill, highlight, clip contact and side panel to the right-click menu |
| `notifications` | Shows reminders and tells you when an AI Apply run needs you |
| `favicon` | Shows the employer's icon from Chrome's own cache |
| `omnibox` | Adds the `lj` keyword, which searches your pipeline from the address bar |

| Site access | When |
| --- | --- |
| `https://linearbits.com/*`, `https://www.linearbits.com/*` | At install. Used for the API and one-click pairing |
| `https://learn-dev.linearbits.com/*`, `http://localhost/*`, `http://127.0.0.1/*` | At install, in the source manifest and development builds only. Production builds remove them |
| The current job site, its embedded application site, or a custom API server | Optional. Chrome asks when you enable submit detection, on-page helpers, autofill or **Fill login** there, or connect to that server. The manifest lists `http://*/*` for the ones that do not use HTTPS |
| `https://*/*` | Optional. Chrome asks when you turn on Ask me, Automatic or AI Apply |
| `<all_urls>` | Optional. Chrome asks when you turn on AI Apply proof screenshots, because Chrome requires it to capture a tab the extension opened |

You can remove optional access at any time in `chrome://extensions`. Ask me and Automatic then turn themselves off.

## Data

**Sent to the API you paired with** (`https://linearbits.com` by default), over HTTPS with your connection token:

- the posting's link, title, company, place, description and details, when you save, look up or score a job;
- status, notes, tags, follow-ups, contacts and answers you save;
- a résumé file you choose to upload;
- AI Apply progress and results while you have it on, and proof screenshots if you allow them;
- the extension version and build type, with every request that carries your token.

The popup also reads public feature flags from the same server, without your token.

Nothing goes to any other server, with two exceptions that you control: autofill and AI Apply put your details into the employer's form, and opening a job site puts your search in that site's address.

**Kept in the browser:**

| Data | Where | Kept until |
| --- | --- | --- |
| Connection token | Extension storage, encrypted with a key held in IndexedDB | Disconnect |
| New connection waiting for your confirmation, with its token | Session storage, not encrypted | You answer or close the window. It is refused after 2 minutes |
| Profile summary | Extension storage | Disconnect |
| Saved answers, last-checked job per tab, job handoffs | Session storage | Chrome closes |
| What the last autofill left empty in each tab, and answers you filled from **Finish this form** | Session storage | Chrome closes |
| Offline queue and failed updates (100 each) | Extension storage | Sent, deleted or erased |
| Job status cache (500 jobs, 14 days), notes, tags, reminders, recent jobs | Extension storage | Erased or expired |
| Job sites, their order and today's ticks, the reminder, searches, jobs to compare, and skipped companies that Linear Jobs has not received | Extension storage | Erased |
| Activity log for the weekly goal (180 days) | Extension storage | Erased or expired |
| History of job postings you opened (600), jobs kept for later (200), saved copies of postings (25), checklists, stories, your own templates with the ones you starred or used, the sprint timer and the Tools settings | Extension storage | You clear them, or erased |
| Jobs added or undone by Automatic (600) | Extension storage | Erased |
| Data for up to five accounts you switched away from | Extension storage | Erased |

Passwords, résumé files and AI Apply packets stay in memory only.

**Reliability counts.** **Settings → Share anonymous reliability counts** is off by default. When it is on, Companion sends counts to your Linear Jobs server at most once an hour: how postings were read, how many fields autofill filled, sync error codes and how AI Apply runs ended. Each count carries the extension version, build type, day, hiring system and that hiring site's domain, such as `greenhouse.io`. Any other site is reported as `other.invalid`. Links, titles, company names and answers are never included. If the server does not accept the counts, Companion stops sending them until its next update.

The full policy is in [store/privacy-policy.md](store/privacy-policy.md).

## Using the extension

### Adaptive companion

Press <kbd>Alt</kbd>+<kbd>Shift</kbd>+<kbd>J</kbd> for the popup or <kbd>Alt</kbd>+<kbd>Shift</kbd>+<kbd>K</kbd> for the side panel. Both open on
**Home**. The control on a job page opens the panel on **Role**. A link from Jobs can
open the requested tool directly and carry over a selected résumé or a search. Without a posting, the
companion offers to connect or find jobs. On a posting, the main action changes from **Save
to pipeline** to **Mark applied**, then **View application** when the application ID is known.
The stage menu updates the tracked role. Use **More job actions** (•••) to highlight skills, edit details, copy a clean link, or copy a summary.

In the popup or side panel, <kbd>Ctrl</kbd>+<kbd>K</kbd> (<kbd>⌘</kbd>+<kbd>K</kbd> on macOS) or <kbd>/</kbd> opens the command palette, <kbd>H</kbd> opens Home, <kbd>1</kbd> to <kbd>5</kbd> open the other tabs, and <kbd>?</kbd> lists the other single-key shortcuts. The popup is 400 px wide. The panel shows two columns from 560 px.

- **Home** shows the job on this page with its next step, one search and your job sites. See [Home and job sites](#home-and-job-sites).
- **Role** shows the company, job title, pay, posting date and the employer's website, then the **Match** card: the résumé match percentage, the skills you have, and the skills missing from your résumé. **Save to pipeline** keeps all of it with the role; **AI Apply** and **Apply manually** sit below it. Expand **Job details**, **Credibility**, or **Visa & eligibility** for evidence (an eligibility conflict promotes **Visa & eligibility** above job details). Links jump to **Salaries**, **Companies**, **Network**, and **Interviews** in Linear Jobs.
- **Apply** starts with **Assisted Apply** (an inline **Résumé version** switcher showing all base résumés and tailored variants with role filtering, best-fit recommendation, live attached-version badge, **Set default / PDF / DOCX / Tailor in app** actions, **Open Apply page** when a posting links out, **Smart Fill & Attach**, and **Applied +3d / +7d / custom follow-up** logging back to Linear Jobs), **Linear Jobs login & portal** (copy your apply email, username, and shared or saved site password; explicit **Fill login** on HTTPS pages with hostname confirmation; **Save for this site** back to Linear Jobs), **Finish this form**, **ATS fit**, **AI Apply**, and **Apply codes & address** (copy your apply address and verification OTP codes, with deep-links to read and reply to recruiter threads in Linear Jobs → Inbox). Deep-links open the Writing Kit (**Cover letters**, **Answers**, **Templates**) in Linear Jobs.
- **Track** shows the weekly goal ring, streak, **Follow-ups due** (Done, +3d), quick notes/tags with conflict resolution, and up to five recent roles, with deep-links to **Pipeline**, **Follow-ups**, and **Work Search Log** in Linear Jobs.
- **Settings** holds the connection, the job site reminder, skipped companies, your plan, reliability counts, local data, appearance, **Always open in Side Panel** and on-page helpers, autofill rules and the offline queue.

Changing browser tabs clears actions and any open autofill preview while the next page loads.
The panel follows pairing, queue and stage changes from the other surfaces. On sites where
on-page helpers are enabled, the compact control offers Save on a listing and Autofill on
a form. Expand it for posting details, more actions and site preferences.

### Home and job sites

Home starts with the eight boards that Linear Jobs links to. **Add or edit** lists all 97 sites by kind, and adds any other site by its address.

| Feature | How it works |
| --- | --- |
| Order and layout | Drag a site to move it. On a touch screen, press and hold first. From the keyboard, press <kbd>Alt</kbd> and an arrow key, or use the arrows in **Add or edit**. The grid and list buttons change the layout |
| One search | The title, place, date posted, job type and **Remote only** go into each site's own search. The list, and the button's tooltip, say what a site leaves for you to set |
| Saved searches | **Save this search** keeps up to 20. Your target roles from Linear Jobs are offered beside them |
| Daily rounds | A site is ticked when you open it from Companion. **Open** takes the next one, and **Open the other** opens up to twelve in a tab group. The ticks clear each day |
| Reminder | **Settings → Job sites** sends one notice a day when sites are left |
| Open job pages | When two or more job pages are open, **Save together** lists them and saves the ones you tick |
| Must-haves | Companion checks the job against the workplace, places, pay, job types, levels and sponsorship you set in Linear Jobs. **Copy questions** turns what the posting leaves open into questions for the recruiter. Pay in another currency, or a level that is not clear from the title, is marked **Check** instead of counting against the job |
| Compare | **More job actions → Compare** puts up to four jobs side by side |
| Skip company | Ask me and Automatic stop offering jobs there. The list is the same as **Excluded companies** in Linear Jobs |

The catalog is in [`companion-kit-sites.js`](companion-kit-sites.js). A site whose search address could not be confirmed opens on its jobs page instead. Site icons come from Chrome's own cache, so Companion ships no logos and contacts no icon service.

Pro features and how to add one are described in [PRO.md](PRO.md).

### Tools and the newer Role sections

All of these are free and work without a connection, except Quiet applications. What they keep stays in this browser and is never sent anywhere.

| Where | Feature | How it works |
| --- | --- | --- |
| Role | In brief | Sorts the posting's lines into what you would do, what they want and what they offer, from its own headings. Flags come from a fixed list of wordings, each shown with the sentence it was found in. Your deal-breaker words are flagged too |
| Role | Posting record | Counts the days since the posting's date or your first visit. A role seen before under another link, or dated after your first visit, is marked **Posted again**. **Keep a copy** stores the text, then lists what changed |
| Role | Company & people | Links to searches on other sites, opened only when you click. Email guesses are the usual address shapes; nothing is looked up or checked |
| Role | Get ready | A checklist for each job, likely interview questions from the posting, and calendar entries as a Google Calendar link or an `.ics` file |
| Role | Later, Pay | **Later** keeps the job in the later list. **Pay** shows the posting's pay in every period |
| Tools | History | Each posting Companion reads is noted: link, title, company, place, pay, dates and a count. Search, export to CSV, clear, or turn it off. Never in Incognito |
| Tools | For later | Jobs to come back to. **Keep my open job tabs** adds every open job page and closes those tabs |
| Tools | Your numbers | Built from the activity log: applications each week, stages reached, reply rate, typical wait and best day |
| Tools | Quiet applications | Lists applications in Linear Jobs with no change for 14 to 60 days and moves the ones you tick to **No response** |
| Tools | Focus sprint | A timer and a target. Jobs you mark applied count, and a notification says when time is up |
| Tools | Templates | 60 ready messages and answers in nine groups (recruiters, referrals, connection notes, follow up, thank you, application answers, pay and offers, scheduling, saying no), five drafts written for the open job, and up to 100 of your own. Search, star, and see what you used last. Opening one fills the fields from the job page and your profile, offers ready answers, shows how it reads with each gap marked, counts characters against the limit of the place it goes, and copies it or types it into the text box you clicked on the page. An open template stays with the job it was opened for: when the tab shows another job, it says so and offers to fill in again. See [Template language](#template-language) |
| Tools | Your own templates | Write one, make a ready one yours, or select text on any page, right-click and choose **Save Selection as a Template**. The editor offers to turn the company, role, names, dates and amounts it finds into fields. One template holds up to 4,000 characters. Right-click a text box and choose **Insert a template** to use a starred one or your own |
| Tools | Checklists | 12 ready sets of steps, your own steps, and checklists you name and keep. `{{company}}` becomes the company in the posting |
| Tools | Interview stories | Your examples as situation, task, action and result, with 13 starters by the question asked and each detail marked to fill in |
| Tools | Tidy job boards | Where the on-page companion marks a list, jobs you applied to, opened, skip or that hold a deal-breaker word are dimmed or hidden. A bar on the page shows them again. Off until you turn it on |
| Tools | Backup | Downloads one JSON file with the job sites, searches and everything above, and restores it. It never holds the connection |

The helpers are in `companion-kit-history.js`, `companion-kit-brief.js`, `companion-kit-people.js`, `companion-kit-prep.js` and `companion-kit-tools.js`. Storage and the `tools:*` messages are in [`background-toolkit.js`](background-toolkit.js).

#### Template language

| Write | To get |
| --- | --- |
| `{{company}}` | The value from the page, your profile or the form. With nothing to put there, the text shows `[[Company]]` and says so before you copy it |
| `{{contact \| default: "there"}}` | A word to use when nothing is known |
| `{{#if notice}}…{{else}}…{{/if}}`, `{{#unless notice}}…{{/unless}}` | A part that depends on a value. `{{#if tone is "formal"}}` compares it |
| `{{myName \| first}}` | One change to the value: `first`, `last`, `upper`, `lower`, `capitalize`, `trim`, `list`, `label`, or `date: "short"` |

The fields known from the page and profile are `company`, `role`, `contact`, `contactName`, `location`, `jobLink`, `postedPay`, `myName`, `myTitle`, `myEmail`, `myCity` and `mySkills` (up to three skills from your profile, the ones the posting asks for first). Any other name becomes a field to fill in. Text written before templates keeps working: `{company}`, `{role}`, `{recruiter}`, `{name}`, `{firstName}`, `{skills}`, `{site}` and `{today}`.

The language is a subset of the one in `linear-bits/packages/shared/src/templates`, so a template gives the same text in both places. A saved answer in Linear Jobs may be up to 2,000 characters and may not hold an unfinished part such as `[Company Name]`; Companion refuses the same two things before it sends one.

### Ask me, or automatic

**Jobs you open** on the Role tab (and on the Jobs home page) sets how a job reaches the pipeline.

- **Ask me**: Companion checks a job the user stays on for four seconds, shows its match and offers **Add**. Nothing is added until the user says so; when an application is sent for a job that is not saved, Companion offers to add it as applied.
- **Automatic**: that job is added with its link, company, website and résumé match, and the page shows **Undo**. Starting or sending its application form there moves it to In progress or Applied. When your plan's daily job limit is reached (20 a day on Free, none on Pro), Automatic says so and stops adding for an hour at a time.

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

The side panel keeps pending note/tag edits scoped to each job while switching tabs, loads the server's notes and tags with the job's status, and syncs notes, tags, and follow-up dates directly to the Linear Jobs server when tracked (with offline local cache and outbox fallback). Edits made offline queue as one update per application and the Notes panel says "Saved locally · will sync" until they land. If the role changed in Linear Jobs meanwhile, fields only one side changed merge on their own; when both changed the same field, the panel shows both versions with **Keep mine**, **Use Linear Jobs version**, and **Combine both**, and nothing is overwritten until the user picks. Save and Applied send the notes with the capture, and re-check that the active tab still shows the same job before writing; if it moved on, nothing is written and the panel re-scans. The side panel also re-scans when a tab's URL changes without a reload (LinkedIn, single-page job boards). Settings → Offline queue lists Failed updates with Delete, Export, and Clear all; failed writes retry for a week of online failing time (honoring `Retry-After`; days with Chrome closed or offline do not count), not while the browser is offline, and come back when it reconnects. When a flush changes applications, open Linear Jobs tabs get an `applicationsChanged` event and refresh. See [API.md](API.md#sync-conflicts-and-retries). The **Track** tab renders the server-synced **Follow-Ups Due** queue (Done, +3d) and weekly goal ring (weekly goal, applied this week, applied today and the streak come from `GET /daily-plan`; the local activity log is used only when the server cannot be reached). Deeper workflows—pipeline management, follow-up history, outreach templates, Network CRM, interview prep, cover letters, screening-answer library, company dossiers, comp bands, and weekly goal settings—live directly in Linear Jobs and are linked from each tab. The right-click **Clip Selected Contact to Linear Jobs CRM** menu remains available for quick text-selection capture straight into Network CRM.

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

Enable submit detection for the current employer from **Apply** or **Settings → On-page helpers**.
When Companion records a submission, the open panel links to its tracker entry. If the page
changes before a manual log, open the application from the message and confirm the stage there.
**Track → Recently viewed** hides closed, archived and inactive roles at their last inspection.
Use **Show history** to see them again.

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
| `unknown-field:<label>` | A required field the server answers with source `none`, an option that does not match, a required file other than the résumé, or a field the form still rejects after one fix attempt. The label is sent whole, up to 200 characters. A missing file also sends `missingFile`. |
| `account`, `account-site`, `stuck`, `no-submit-button` | The site rejects the account, the sign-in form is off the job's origin and known ATS hosts, the page stays unchanged after a completed Next/Submit click, or there is no Next/Submit control. |
| `uncertain-submit` | Submit was clicked but no confirmation was seen. Every ending after Submit other than a confirmed submission reports this — no result from Chrome, the 8-minute limit, an error, the page limit, turning AI Apply off, the user closing the tab, or recovery after a service-worker restart. The runner leaves the tab open and focused for review and never clicks Submit twice. |
| `job-board` | The claimed apply URL or the tab is on a job board (LinkedIn, Indeed and its country sites, Glassdoor, ZipRecruiter, SEEK, XING — matched by registrable domain), the employer's Apply link points to one, or the page's only way in is a job board's apply button. Those apply through the user's own account there, so the runner never automates them. A page whose only way in is another third-party sign-in ("Apply with Google") hands off as `account`. |

EEO and demographic fields are filled only from the vault's own values, and a server answer for them is accepted only from source `profile` or `library`, never `ai`. Chrome can leave an injected script pending when a native form submission navigates; the runner watches the tab URL independently so it can inspect the confirmation. If neither the script nor a URL change resolves within 30 seconds, it hands off instead of retrying the click. The runner caps a run at `packet.policy.maxPages` page transitions and 8 minutes (`failed`, reason `timeout`), sends a heartbeat event after 45 seconds without one (so events are never more than about a minute apart), closes the tab and stops when the web app cancels the run (`409`), reports `failed` / `closed` if the user closes the tab, and pauses claiming for an hour after `402` (out of application credits). After Submit, all of these become `needs_user` / `uncertain-submit` and the tab is kept. Turning the runner off mid-run leaves the tab open and finishes the run as `needs_user` / `stopped`. A `403 insufficient_scope` from any `/ai-apply/*` route turns the runner off with pause reason `scope` ("This browser's Linear Jobs connection doesn't allow AI Apply. Re-pair from Linear Jobs → AI Apply → Setup."), shown in the popup, side panel, and the web app; the toggle explains the same when the bootstrap's `scopes` lack `apply:run`. The action badge reads **AI** while a run is active.

Answers the user approved in Linear Jobs (`packet.approvedAnswers`) are typed exactly as approved and never re-drafted. If the user turns on **Save proof screenshots** (off by default, in the Apply tab), the runner uploads a screenshot just before Submit and on the confirmation page (`POST …/proof`), but only when its tab is the active tab of a focused window; it never captures another page. Chrome's `tabs.captureVisibleTab` works on a background-opened tab only with the `<all_urls>` permission (the `https://*/*` grant AI Apply already has is not enough, and `activeTab` never covers the run tab), so the switch requests that optional permission from its click; declining leaves it off. If the permission is revoked in Chrome, nothing is captured and the switch turns off the next time the popup opens. A server that needs a newer extension answers `426 upgrade_required`, and the runner pauses with "Update Job Companion…" until Chrome updates it. A post-Submit `409` from a heartbeat still lets the runner report a confirmation the page shows. An unsent finish keeps retrying even while AI Apply is off.

## Web app bridge

The Jobs web app can check whether Companion is installed, pair it, open a job in the side panel and control AI Apply. It sends these commands through `linearbits-bridge.js`, a content script that runs only on the Jobs site. The page never receives the stored token, and commands that act for you need a recent click. [BRIDGE.md](BRIDGE.md) lists every command, its payload and its reply.

## Published listing

| Browser | Status | URL |
|---------|--------|-----|
| Google Chrome | Public | https://chromewebstore.google.com/detail/linear-job-companion/lcjpmhejmdalhfmnomhkiaknlhdahfig |

The LinearBits web app's Jobs pages read each store's listing from Site Config → Jobs (`jobs.extensionStores` in the site config). A store left empty there falls back to the build's `VITE_JOB_EXTENSION_<BROWSER>_URL`, and Chrome then to the published listing above ([`extensionStores.ts`](https://github.com/LinearBits/linear-bits/blob/main/web/src/lib/integrations/extensionStores.ts)).

## Local development

You need Node.js `24.19.0` and the root dependencies (`npm ci` at the repository root). This package does not need the `linear-bits` sources.

```sh
cd extensions/job-companion
npm run check         # syntax, inlined copies and required exports
npm test              # Node and Vitest suites
npm run build         # writes dist/chrome/
npm run test:chrome   # end-to-end run in a local Google Chrome
```

`npm run test:chrome` builds the extension and a Chrome profile in a temporary directory. Set `CHROME_BIN` when Chrome is not in a standard location. `npm run canary` opens live public postings to check extraction, so it needs a network connection. A scheduled workflow runs it nightly.

| Variable | Default | Purpose |
| --- | --- | --- |
| `JOB_COMPANION_WORKSPACE_ORIGIN` | Unset | Builds for one self-hosted Linear Jobs origin: default URLs, site access and pairing |
| `JOB_COMPANION_DEV_ORIGINS` | Unset | `true` or `1` keeps the development origins in the build |
| `JOB_COMPANION_PACKAGE_DIR` | `artifacts/` | Output directory for `npm run package` |
| `LINEAR_JOB_ROOT` | `../linear-job` beside this repository | Checkout that supplies the policy rules. Without one, the committed copy is used |
| `CHROME_BIN` | Common Chrome locations | Browser for the end-to-end tests |

Load `dist/chrome/` in `chrome://extensions` with **Developer mode** on. Pair in one click from `https://linearbits.com/jobs` (**Connect Job Companion**) or paste a connection token generated in Jobs → AI Apply → Setup (`https://linearbits.com/jobs/apply/ai?view=setup#extension`; the old `/jobs/apply/settings#extension` link redirects there) into the Settings tab.

Production defaults are `https://linearbits.com` (API, served same-origin under `/api/extension/v1/*`) and `https://linearbits.com/jobs` (the Jobs app); both remain configurable for local or self-hosted development. The API accepts the extension's `chrome-extension://` Origin because every call carries its `ljx_` bearer token.

For one-click pairing on a self-hosted site, build an unpacked extension for its public origin.
Use HTTPS for hosted workspaces or HTTP for localhost and 127.0.0.1.

```bash
JOB_COMPANION_WORKSPACE_ORIGIN=https://learn.example.org npm --prefix extensions/job-companion run build
```

Load `dist/chrome/` in Chrome. The build sets the default API and Jobs URLs and scopes the built-in pairing bridge to that origin, including its port. The site must serve the Jobs API on that origin.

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

The package has no runtime dependencies. Source modules sit in this directory and load without a build step. Only the service worker is bundled, for packaged builds.

| Files | Role |
| --- | --- |
| [`manifest.json`](manifest.json) | Source manifest: permissions, shortcuts, side panel and the `lj` keyword |
| [`background.js`](background.js) | Service worker entry. Composes the modules below and passes them their browser, storage and API dependencies |
| `background-auth.js`, `background-messages.js`, `background-lifecycle.js` | Which sender may request which action, message dispatch, and Chrome event listeners |
| `background-settings.js`, `background-token-vault.js`, `background-connection.js`, `background-pairing.js` | Settings and account switching, token encryption, version headers, token rotation and revocation, and the pairing confirmation |
| `background-outbox.js`, `background-outbox-ops.js`, `background-sync.js`, `background-sync-model.js`, `background-upsert.js` | Offline queue, retries, merges, conflicts and application writes |
| `background-capture.js`, `background-checked-tabs.js`, `background-lookup.js`, `background-overlay-state.js` | Ask me and Automatic modes, what Linear Jobs knows about a page, and the on-page companion's state. `capture-mode.html` asks for site access |
| `background-catalog.js`, `background-features*.js`, `background-daily-plan.js`, `background-portal.js`, `background-fill-report.js` | Catalog and fit lookups, résumés, notes, follow-ups, goals, portal logins and the Finish this form actions |
| `background-surfaces.js`, `background-live-sync.js`, `background-import.js`, `background-tracking.js` | Bridge, overlay, menus and address-bar search, live updates, bulk import, submit detection and autofill |
| `background-toolkit.js` | The Tools tab: history, later list, saved copies, checklists, stories, sprint, numbers, board marks and backup |
| `background-templates.js` | Your templates, stars and recent ones, the right-click menus, and typing a template into the page |
| `companion-kit-templates.js` | The template language: fields, defaults, conditions, dates, and finding what is unfinished |
| `companion-kit-template-*.js` | The ready templates, what fills them in, story starters and checklists |
| `popup-templates.js`, `popup-template-fields.js`, `popup-template-editor.js`, `popup-starters.js` | The Templates sheet, its form and editor, and the story and checklist sheets |
| `background-telemetry.js` | Optional reliability counts |
| `extract.js`, `extract-*.js` | Reads postings, feeds, hiring posts, pay, policy wording and contacts |
| `fill.js`, `fill-*.js`, `field-engine.js`, `field-widgets.js` | Autofill, preview, undo and form detection. The field engine is shared with AI Apply |
| `ai-apply.js`, `ai-apply-*.js` | AI Apply runner, its server transport and the routine it injects into the application tab. The self-hosted worker loads these files too |
| `portal-fill.js` | **Fill login**, run only on your click. It never submits |
| `companion-kit*.js`, `policy-engine.js`, `policy-rules.js` | Pure helpers for scoring, credibility and policy rules. `policy-rules.js` is generated from `linear-job` |
| `linearbits-bridge.js`, `workspace-origins.js` | Bridge to the Jobs web app and the origins it trusts |
| `watcher.js`, `job-overlay*.js` | Submit detection and the on-page companion, on sites you allowed |
| `popup.html`, `popup*.js`, `popup*.css`, `compact.css`, `theme-init.js` | Popup and side panel. `popup.js` composes one controller for each area |
| [`page-deps.js`](page-deps.js), `ats-registry.js`, `dom-primitives.js` | Helpers for code that runs inside a page |
| [`scripts/`](scripts/), [`tests/`](tests/), [`store/`](store/) | Checks, builds and packaging; Node, Vitest, Chrome and canary tests; store submission material |

**Code that runs in a page.** Chrome serializes an injected function, so it cannot import modules. Each such function lists its helpers in a `pageDeps` property, and `executeScriptWithDeps` in `page-deps.js` injects those first. Two hosts, `extract-policy.js` and `companion-kit-policy.js`, instead carry a generated copy of the policy engine and rules between `// <inline …>` markers. Edit the source module, then build. `npm run check` fails when a copy is stale.

## Security and privacy invariants

- Saved connection tokens live only in extension-local storage, encrypted with AES-GCM under a non-extractable key kept in the service worker's IndexedDB. A new token that waits for your confirmation is held unencrypted in `chrome.storage.session` until you answer. Tokens are sent solely to the configured API origin as bearer tokens. Disconnect and re-pairing revoke the old token on the server.
- Applicant-vault data is fetched only when autofill is pressed and is not persisted by the extension. Saved answers from `GET /bootstrap` are kept only in `chrome.storage.session` (or the service worker's memory), never on disk, and refetched when needed; the cached profile summary on disk is deleted on Disconnect and is never archived with an account. An AI Apply run packet (vault, answers, cover letter, résumé bytes, site password) lives only in the service worker's memory for that run; local storage keeps the runner ID, the on/off switch, queue counts, and a title/company/outcome summary of the active and last run.
- Autofill never changes existing form values, hidden inputs, password fields, or search boxes. It attaches files only when you press **Attach résumé / cover letter**, and only to the empty résumé and cover-letter inputs of the document you are working in, or the upload you picked. AI Apply attaches only the résumé and cover letter to file inputs and types the site password only into password inputs inside the same sign-in / sign-up form as the username field, on an https page of the job's own apply origin or a known ATS host.
- Events and outcomes sent to Linear Jobs carry a step, a short description, and the page URL without its query string; never a password or verification code.
- The watcher observes application-form submit/click and success signals; it never prevents, triggers, or repeats a submission, and it ignores the AI Apply runner's tab, which reports its own outcome.
- Job-site access is optional. Tracking is origin-scoped; AI Apply and automatic mode request `https://*/*` only when the user turns them on, and `<all_urls>` only when the user turns on proof screenshots. There is no install-time all-sites content script.
- Disconnect removes the token and the cached profile, and keeps queued updates, rejected updates, and notes (also inside archived accounts) so re-pairing the same account restores them. Settings → "Disconnect and erase local data" removes every account-scoped key and every archived account after a second confirming click that states how many queued updates would be lost; like Disconnect, it waits until AI Apply is paused and idle.
- Web pages can pair, turn on, or start AI Apply only from a real click on the Jobs app, and can never move the extension to another API base. A first pair or an account change is confirmed in the extension's own window, which names the account's email. Runner commands need the paired account's fingerprint.
- AI Apply proof screenshots are opt-in, taken only of the run's own tab while it is the active tab of a focused window (checked before and after each capture), and sent only to the run's proof route.
- AI Apply never automates job boards, never clicks job-board or SSO apply buttons, and after Submit never closes the tab or reports anything but a confirmed submission or `uncertain-submit`.
- Inbox verification links open only over HTTPS and only when the server marked the sender verified (`senderVerified === true`); any other sender's code is shown with a warning and no link.
- A disconnected install keeps no cached bootstrap: it is deleted on startup when there is no connection token.

## Troubleshooting

| Symptom | Cause | Fix |
| --- | --- | --- |
| A **Reconnect** banner appears | The connection expired or was revoked | Pair again. Queued updates are kept and sent afterward |
| "That pairing code expired or was already used." | Codes last 60 seconds and work once | Start again from Linear Jobs |
| "Click the button again to confirm." | The page's request arrived without a recent click | Select the button on the Jobs page again |
| "Companion is already connected to a different account." | The page sent a token instead of a pairing code, and a token cannot switch accounts | Disconnect in **Settings**, then pair |
| "This Chrome is connected to a different Linear Jobs account." | The Jobs page is signed in to another account | Sign in to the matching account, or disconnect and pair again |
| "Update Job Companion … to keep using AI Apply." | The server requires a newer version | Restart Chrome to install the update, or rebuild an unpacked copy |
| Notes show "Saved locally · will sync" | The update is queued | It is sent when the server is reachable. Check **Settings → Offline queue** |
| Notes show "Needs review" | The same field changed here and in Linear Jobs | Choose a version under the note in **Track** |
| Ask me or Automatic turned itself off | Site access was removed in Chrome | Turn it on again and allow access |
| One-click pairing does nothing on a self-hosted site | The build trusts only LinearBits origins | Build with `JOB_COMPANION_WORKSPACE_ORIGIN` |
| `… carry outdated copies of their inlined modules.` | An inlined source changed | Run `npm run build:job-companion` at the repository root |
| `Unreviewed Linear Jobs input …` | The sibling `linear-job` rules differ from the reviewed ones | Use the matching `linear-job` revision, or point `LINEAR_JOB_ROOT` at one |

See [API.md](API.md) for the server contract, [BRIDGE.md](BRIDGE.md) for the web app contract, [Architecture](../../docs/ARCHITECTURE.md) for how the packages fit together and [store/privacy-policy.md](store/privacy-policy.md) for the user-facing policy.
