# Marketplace release checklist

## Before every build

- [ ] Confirm the API and app production origins and the published connection-token flow.
- [ ] Update the version consistently in `package.json` and `manifest.json`.
- [ ] Review permission changes and update `permissions.md`.
- [ ] Run `npm run release:check`, including the `fill.js` DOM compatibility test.
- [ ] Exercise rich extraction, correction, save, applied status, recent jobs, copy, shortcuts, rescan, offline retry, autofill, and detection enable/disable against real ATS fixtures.
- [ ] Verify no token, applicant data, or private job description appears in logs or packaged source maps.

## Marketplace assets

- [ ] Deploy Learn, then verify the rendered page headings—not only HTTP 200 responses—at `https://linearbits.com/jobs/legal/browser-extension-privacy` and `https://linearbits.com/jobs/support/browser-extension` while signed out (both pages are public).
- [ ] Rebuild `dist/` and `artifacts/` and confirm "Test connection" passes against production.
- [ ] Confirm `support@linearbits.com`, the final homepage URL, and localized listing text.
- [ ] Confirm the icons in `assets/icons/` (from `npm run icons`) render cleanly at 16, 32, 48, 96, and 128 pixels, and that the promo tiles show the same icon.
- [ ] Review the five screenshots and two promotional tiles in `media/spec.json` against the signed build and deployed fictional test account; `npm run release:check` validates every file and dimension.

## Browser packages

- [ ] Run `npm run package`; verify `artifacts/SHA256SUMS`, then inspect the Chrome ZIP archive.
- [ ] Load unpacked artifact in Chrome (`chrome://extensions`) and verify the popup, side panel, and background have no runtime errors.
- [ ] Upload packages without `dist/`, tests, tokens, local configuration, or unrelated app source.

## Store review answers

- [ ] Use the single-purpose statement from `listing.md`.
- [ ] Paste the permission rationale from `permissions.md`, tailored to each store's form.
- [ ] Disclose job-page content, authentication information, and user activity handling consistently with `privacy-policy.md`.
- [ ] State clearly that completion detection observes a user-initiated application action and confirmation, and never initiates one.
- [ ] State clearly that AI Apply is off by default, submits only jobs the user queued after the user turns it on (requesting HTTPS site access), and hands CAPTCHAs, unapproved consent boxes, and unfinished verifications back to the user.
- [ ] Confirm inferred job signals are presented as page-derived guidance, not guaranteed employer data or an applicant-match score.

## After a marketplace goes live

- [ ] Record the listing URL and extension ID in `chrome-submission.md` (or the matching store sheet) and `listing.md`.
- [ ] Set the listing in Learn's Site Config → Jobs (Chrome already defaults in code). `VITE_JOB_EXTENSION_<BROWSER>_URL` is only the build fallback for an empty store.
- [ ] Rebuild/redeploy linear-job, then verify install CTAs: hub `ExtensionInstallAd`, Auto Apply → Extension, landing footer, support, and privacy pages.
