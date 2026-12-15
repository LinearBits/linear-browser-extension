# Release notes — v0.5.0

## World-Class Companion Workspace & 20 Deep-Integration Features

- **1-Click Zero-Token Web Pairing (`linearbits-bridge.js`)**: Pair Chrome directly from Linear Job (`Jobs → Auto-apply → Settings`) in one click without copying tokens manually, plus remote Side Panel launch and live AI Apply runner status in the web app.
- **3-Tab Persistent Side Panel & Popup Workspace**: Re-architected `popup.html` into **Page Fill & Save**, **Runner & Kit**, and **Account & Site** tabs with roving focus (`focusgroup="tablist nomemory"` + `focusgroupstart`) and responsive 2-column Side Panel cards.
- **Résumé Variant Switcher & Instant Download**: Switch active résumés and tailored variants (`GET /resumes`, `PUT /resumes/active`) and download PDF/DOCX (`GET /resumes/{id}/file`) in one click.
- **Server-Backed ATS Match & Keyword Gap Scorer (`POST /ats-score`)**: Score any live job description against your active résumé or variant with matched skills, missing gaps, and actionable recommendations.
- **AI Tailored Cover Letter Studio (`POST /cover-letters/generate`)**: Generate role-specific cover letters (`Confident`, `Concise`, `Technical`, `Enthusiastic`), optionally refine locally via Chrome's `LanguageModel` API when available, and save to your Linear Job vault.
- **Smart Field Answer Copilot (`POST /answers/suggest` & `POST /answers`)**: Draft answers for open-ended screening questions in the Apply tab or directly inside ATS forms via the floating **"Draft with Linear"** chip, and save new Q&A pairs back to your Answer Library.
- **Ghost-Job & Posting Health Detector**: Local heuristic scoring (0–100) for stale postings, repost loops, vague boilerplate, and missing compensation.
- **Visa Sponsorship, Clearance & Work-Auth Policy Radar**: Extracts sponsorship, security clearance (`Secret`, `TS/SCI`, `Polygraph`), citizenship, and remote geo-restrictions, alerting when they conflict with your profile.
- **Live Market Salary Percentiles (`GET /intel`)**: Compares disclosed job compensation against Linear Job's P25 / Median / P75 market index alongside annual ↔ hourly normalization.
- **Company Dossier & Prior Application History (`GET /intel`)**: Displays employer industry, remote share, open Linear Job roles, top roles, and your prior applications at that company.
- **Recruiter & Hiring Manager CRM Clipper (`GET /contacts`, `POST /contacts`)**: Auto-detects recruiter names, emails, and LinkedIn links on the page and clips contacts + outreach touches into your Linear Job CRM.
- **In-Page Floating Companion Pill (`job-overlay.js`)**: Shadow-DOM pill on supported job boards showing live pipeline status, match score, 1-click Save, Autofill, Highlight JD, Side Panel launcher, and per-domain snooze.
- **Job Board Feed Scanner & Duplicate Badges**: Scans multi-card job feeds (`POST /applications/batch-status`), badges roles already in your pipeline, and batch-saves new roles.
- **Dry-Run Autofill Preview (`<dialog closedby="any">`) & 1-Click Undo**: Preview every field → value diff before filling, uncheck any field to skip, and revert autofilled inputs in one click (`undoLastAutofill`).
- **In-Page JD Keyword & Policy Highlighter**: Highlights matched skills, missing skills, and policy warnings directly in the job description DOM using chunked `requestAnimationFrame` batches.
- **Command Palette (`⌘K` / `/`) & `lj` Omnibox Search**: Instant keyboard-driven command palette plus Chrome address-bar `lj` search across tracked roles, `/pipeline`, `/pipeline/inbox`, `/apply/ai`, `/resumes`, and `/learn`.
- **Job Description Snapshot Vault**: Archives full job descriptions as clean Markdown so they remain accessible even after employers take postings down.
- **LinearBits Learn Interview Prep Bridge (`learn-prep.js`)**: Maps extracted JD skills and seniority to LinearBits Learn DSA patterns, system design modules, Memory Rooms, and Mock Interview links.
- **Synced Pipeline Tab (`GET /applications`, `PATCH /applications/{id}`)**: Search, filter, and update pipeline stages (`Saved`, `Applied`, `Interviewing`, `Offer`, `Rejected`, `Withdrawn`) directly inside the extension.
- **Apply-Inbox Alias & OTP / Magic-Link HUD (`GET /inbox/summary`)**: Copy your `@apply.linearbits.com` alias and grab the latest employer verification code or magic link without leaving the application tab.
- **Expanded 26-Platform ATS Coverage**: Added Eightfold (`eightfold.ai`) and Oracle Cloud HCM (`oraclecloud.com`) alongside Workday, Greenhouse, Lever, Ashby, SmartRecruiters, iCIMS, Taleo, BambooHR, Workable, Rippling, Gem, Jobvite, JazzHR, Recruitee, Personio, Pinpoint, Dover, Breezy, SuccessFactors, LinkedIn, Indeed, Glassdoor, Wellfound, and Dice.
- **AI Apply sign-up identity**: When an employer site needs an account, AI Apply signs up with your apply email, your one LinearBits username where the form asks for a username too (including re-enter-email fields), and a new random password for that site alone. It also continues correctly on sites that reload the same page after the sign-up form is sent.
