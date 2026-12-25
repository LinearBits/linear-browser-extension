# Store media capture contract

This directory contains no generic placeholder artwork. The checked-in media is rendered from the packaged popup with the deterministic Northstar Labs and Taylor Morgan fixtures in `capture.html`, `capture-mock.js` and `capture-mock-desk.js`; promotional tiles come from `promo.html` and the checked-in SVG export masters. Capture sources are excluded from marketplace archives.

Re-capture the set after any visible popup change. Before marketplace upload, compare it with the signed build against a deployed fictional test account and replace any image whose copy or state differs, then run `npm run media:check`.

Build with `npm run build:job-companion` at the repository root and serve `extensions/job-companion` as the local web root. Open `/store/media/capture.html?state=detected` at 1280 × 800 and device scale 1. Repeat with `track`, `autofill`, `apply`, and `offline`, in that order. Wait for transient notices to disappear before capturing each state. The frame loads the packaged side panel, icon, and version from `/dist/chrome/`.

## Capture rules

- Use the exact PNG filenames and dimensions in `spec.json`; screenshots must be square-cornered and full-bleed, with the popup and relevant job page legible inside a 1280x800 frame.
- Use one fictional candidate, employer, role, and email consistently. Never show a real connection token, account identifier, job description, browser profile, or notification.
- Keep the extension as the visual focus, preserve browser context only when it explains the current job, and avoid text or controls that are not present in the released product.
- Capture the five states described by each screenshot entry. Build promotional tiles from the shipped icon, brand colors, and a simple job-to-pipeline visual grounded in the real product; avoid dense text and do not present fabricated controls as UI.
- Export sRGB PNGs without transparency for screenshots and promotional tiles; inspect at 100% before upload.

The checked-in screenshots contain no live account identifiers, tokens, browser profile data, or real job content. The `.example` employer and email domains are intentionally non-routable.

Safari App Store device screenshots remain a signing/account-bound capture because Apple generates the containing app and device targets in Xcode.
