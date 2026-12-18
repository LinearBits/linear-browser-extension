# Scripts Index (`linear-browser-extension/scripts/`)

| File | Purpose |
| --- | --- |
| `check-arch.mjs` | Extension boundary isolation, cycle detection, doc link verification, and file-size ratchet (`npm run arch`) |
| `fileSizeRatchet.mjs` | Shrink-only production file-size ceiling table (>600 LOC) |
| `prepare-linear-bits.mjs` | Stages pinned `@linearbits/recording-tools` sources from `../linear-bits` or `.sources/` |
| `recording-tools-path.mjs` | Resolves `@linearbits/recording-tools` path for Creators builds |
| `extension-notices.mjs` | Collects third-party notices bundled into extension packages |
| `source-revisions.json` | Pinned host source revision metadata |
| `vendor/` | Vendored portable helpers synced from `linear-bits/scripts/portable/` |
