# Repository scripts

Scripts shared by all packages. Each extension keeps its own build and package scripts in its `scripts/` folder. Run these from the repository root.

| File | Run it with | Purpose |
| --- | --- | --- |
| [`check-arch.mjs`](check-arch.mjs) | `npm run arch` | Checks import boundaries, circular imports, document links and file sizes. Add `-- --print-ratchet` to print a tightened size table |
| [`fileSizeRatchet.mjs`](fileSizeRatchet.mjs) | Read by `check-arch.mjs` | Ceilings for production files over 600 lines. They can only go down |
| [`prepare-linear-bits.mjs`](prepare-linear-bits.mjs) | `npm run prepare:sources` | Finds the `@linearbits/recording-tools` source, or downloads and verifies the pinned copy into `.sources/` |
| [`source-revisions.json`](source-revisions.json) | Read by `prepare-linear-bits.mjs` | Pinned revision, archive checksum and Git object IDs |
| [`recording-tools-path.mjs`](recording-tools-path.mjs) | Imported by the Creators build | Resolves the recording-tools source for Vite. `recording-tools-path.d.mts` holds its types |
| [`extension-notices.mjs`](extension-notices.mjs) | Imported by the extension packers | Collects the license and notice files that every package must carry |
| [`vendor/pinned-source.mjs`](vendor/pinned-source.mjs) | Imported by `prepare-linear-bits.mjs` | Installs and verifies a pinned source tree. Generated from `linear-bits/scripts/portable/`, so change it there |
| `*.test.mjs` | `npm run test:scripts` | Tests for the scripts above |

[Development](../docs/DEVELOPMENT.md#shared-recording-tools-source) explains the source order and its environment variables. [Architecture](../docs/ARCHITECTURE.md#gates) explains the gate.
