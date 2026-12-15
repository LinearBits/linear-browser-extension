# LinearBits — Spatial Memory Rooms for LeetCode (`@linearbits/extension-leetcode`)

Browser MV3 extension that overlays 1:12 spatial memory room pattern cues and invariant landmarks on LeetCode problem pages, with zero requested browser API permissions or host permissions.

## Development

```bash
npm run typecheck
npm test
npm run pack
```

- `npm run pack` writes `dist/extension-leetcode.zip` (override path with `LEETCODE_PACKAGE_OUT` and destination origin with `LEETCODE_LEARN_ORIGIN`). Tagged releases (`v*`) attach the archive to the GitHub release; it is not committed.
- Update [`src/roomCatalog.js`](src/roomCatalog.js) to edit shipped problem-to-room mappings.
- [`src/roomOverlay.js`](src/roomOverlay.js) owns the reusable drawer view and keyboard focus; [`src/content.js`](src/content.js) mounts it and synchronizes LeetCode navigation without remounting the view.

See [CHROMEWEBSTORE.md](CHROMEWEBSTORE.md) for store listing metadata and privacy disclosures.
