# Release notes — v0.9.0

## Side Panel Apply Studio & direct résumé upload

- **Apply Studio.** Keep base résumés and tailored variants visible directly beside **Smart Fill & Attach** with role filter chips, `+N more` overflow notice, best-fit one-click switching, attached-version pill, and an **Open Apply page** button for external employer links.
- **Upload résumé.** Pick a local PDF, DOCX, or TXT file (up to 25 MB) right from Apply Studio — including when your account has no résumés yet. Uploads go through the service worker with your connection token kept out of the UI, auto-select the new résumé, and link straight to `/settings#ai-keys` if parsing needs an AI provider key.
- **Always open in Side Panel.** Toggle `linearJobSidePanelDefault` in Settings so clicking the toolbar icon opens the docked right-hand Side Panel by default.

## Manual portal login & plain-text Apply Inbox reader

- **LinearJob login & portal card.** View your apply email and portal username, copy or temporarily reveal your password (30-second auto-clear in memory, cleared on tab switch or panel hide), save a login for an HTTPS employer portal, or click **Fill login** on the active HTTPS tab (host-checked, fail-closed, isolated to one login form, with a two-click confirmation for shared passwords).
- **Apply Inbox thread reader.** Browse recent Apply Inbox threads on demand — across all mail or filtered to the active application — rendered strictly as plain text (`bodyHtml` stripped, never stored locally).

## Clarity & reliability fixes

- Shows directly beside the fit ring which résumé produced the score and whether the active tab matches or differs from the role opened from Linear Jobs.
- Separates `tabHost` from external `applyUrl` so **Fill login** always targets the active browser tab's host.
- Hardens `portal-fill.js` against camelCase exclusion bypasses (`currentPassword`, `oldPassword`, `otpCode`), cross-form leaks, and missing-form widening.
- Resolves variant labels (`label || title || targetRole || jobCompany || targetCompany`), eliminates duplicate reminder listeners, clears stale recommendations and portal secrets across tab switches, coordinates `#inboxUnreadBadge` updates, and recognizes `amazon.jobs`.
