# Development

How to set up this repository, work on each package, test, package and release. For how the parts fit together, see [Architecture](ARCHITECTURE.md).

- [Requirements](#requirements)
- [Set up](#set-up)
- [Shared recording-tools source](#shared-recording-tools-source)
- [Daily commands](#daily-commands)
- [Work on one package](#work-on-one-package)
- [Tests](#tests)
- [Debugging](#debugging)
- [Packages](#packages)
- [Release](#release)
- [Troubleshooting](#troubleshooting)

## Requirements

| Tool | Needed for |
| --- | --- |
| Node.js `24.19.0`, from [`.nvmrc`](../.nvmrc) | Everything. `make` targets load it through nvm when nvm is installed, and stop if the version differs |
| `tar` | `npm run prepare:sources`, when it downloads the recording-tools source |
| `zip` | `npm run build`, which packs the LeetCode extension, and `npm run package`. Packaging Job Companion also needs `unzip` |
| `git` | Fetching the recording-tools source from a Git remote instead of the archive |
| Google Chrome | Loading an extension and the browser tests |
| `openssl` | The worker's browser test |

## Set up

**This repository alone.** You need no access to other repositories and no GitHub token.

```bash
git clone https://github.com/LinearBits/linear-browser-extension.git
cd linear-browser-extension
npm run prepare:sources   # downloads and verifies the recording-tools source
npm ci
npm run check
npm run build
```

`make install` runs the source and `npm ci` steps together.

**Next to linear-bits.** Clone both repositories into one folder. The Creators build then compiles your local overlay source, so you can change both sides together.

```text
linearbits/
├── linear-browser-extension/
├── linear-bits/     optional, supplies packages/recording-tools
└── linear-job/      optional, supplies the Jobs policy rules
```

A sibling is found by its folder name. `npm run prepare:sources` does nothing when `../linear-bits` has the required files.

Only Creators needs the recording-tools source. For Job Companion, LeetCode or the worker's unit tests, `npm ci` is enough.

## Shared recording-tools source

Creators compiles `@linearbits/recording-tools` from source. Both [`prepare-linear-bits.mjs`](../scripts/prepare-linear-bits.mjs) and the build look in this order:

1. `LINEARBITS_RECORDING_TOOLS_DIR`
2. `LINEAR_BITS_ROOT`
3. `../linear-bits`
4. `.sources/linear-bits`, which `prepare:sources` creates

When none exists, `prepare:sources` downloads the [source archive](https://github.com/LinearBits/linear-browser-extension/releases/download/release%2F2026-12-15-oss/linearbits-recording-tools-7a1a48818ff4.tar.gz) and checks its SHA-256 before extraction. It then compares both source objects with [`source-revisions.json`](../scripts/source-revisions.json). `.sources/` is a cache. Delete it to fetch again.

| Variable | Default | Purpose |
| --- | --- | --- |
| `LINEARBITS_RECORDING_TOOLS_DIR` | Unset | Path to the package itself. It must contain `src/index.ts` |
| `LINEAR_BITS_ROOT` | Unset | Path to a `linear-bits` checkout |
| `LINEARBITS_SOURCE_ARCHIVE` | Unset | Local copy of the archive, for a machine without network access. The checksum still applies |
| `LINEARBITS_SOURCE_REMOTE` | Unset | Git mirror to fetch the pinned revision from, instead of the archive |
| `LINEARBITS_SOURCE_TOKEN` | Unset | Token for fetching from the upstream host repository with Git. It is used for that repository only |

Use absolute paths. npm runs a package's script from that package's folder, so a relative path can resolve differently there.

## Daily commands

Run these at the repository root.

| Command | What it does |
| --- | --- |
| `npm run arch` | Import boundaries, circular imports, document links and file sizes |
| `npm run check` | `arch`, Job Companion's own checks, and type checks for Creators and LeetCode |
| `npm test` | Script tests, all three extensions and the worker's unit tests |
| `npm run build` | Builds the three extensions |
| `npm run package` | Builds the versioned Creators and Job Companion ZIPs and the LeetCode ZIP |
| `make check` | `npm run check` and the worker's unit tests |
| `make test-worker-browser` | Installs the worker's Playwright Chromium when needed, then runs its browser test |
| `make help` | Lists the make targets |

Each package also has its own root scripts:

| Package | Check | Test | Build |
| --- | --- | --- | --- |
| Creators | `npm run typecheck:creators` | `npm run test:creators` | `npm run build:creators` |
| Job Companion | `npm run check:job-companion` | `npm run test:job-companion` | `npm run build:job-companion` |
| LeetCode | `npm run typecheck:leetcode` | `npm run test:leetcode` | `npm run build:leetcode` |
| Worker | | `npm run test:worker` | |
| Repository scripts | `npm run arch` | `npm run test:scripts` | |

## Work on one package

In each case, open `chrome://extensions`, turn on **Developer mode**, choose **Load unpacked** and select the folder. After a change, select the extension's reload icon, then refresh the page you are testing.

### Creators

1. Run `npm run build:creators`.
2. Load `extensions/creators/dist/`.
3. Open a web page and select the toolbar icon to open the dock.

There is no watch mode. Rebuild after each change. `dist/` is a development build that also trusts loopback addresses for script exchange. The ZIP beside it is the stricter store build.

### Job Companion

1. Load `extensions/job-companion/` directly. The source needs no build.
2. Or run `npm run build:job-companion` and load `extensions/job-companion/dist/chrome/`, which matches the packaged extension.
3. Pair with a Linear Jobs account to test saving, matching and autofill.

Run the build after you edit `policy-engine.js`, or when the policy rules in `../linear-job` change. It refreshes the generated copies. To test against a local or self-hosted site, set `JOB_COMPANION_WORKSPACE_ORIGIN`. See the [Job Companion guide](../extensions/job-companion/README.md#local-development).

### LeetCode

1. Load `extensions/leetcode/src/`. It needs no build.
2. Open a problem, such as Two Sum.

To correct a room, edit `SLUG_MAP` in [`roomCatalog.js`](../extensions/leetcode/src/roomCatalog.js) and run `npm run test:leetcode`.

### AI Apply worker

The unit tests need no browser and no account:

```bash
npm run test:worker
```

The browser test uses an invented employer and a simulated API:

```bash
make test-worker-browser
```

The [worker guide](../services/ai-apply-worker/README.md) covers running it for a real account.

## Tests

| Suite | Command | Needs |
| --- | --- | --- |
| Unit tests | `npm test` | The recording-tools source, for Creators |
| Creators in Chrome | `npm run test:browser -w @linearbits/extension-creators` | A build and Google Chrome |
| Job Companion in Chrome | `npm run test:chrome -w @linearbits/extension-job-companion` | Google Chrome |
| Worker in Chromium | `make test-worker-browser` | A download of Playwright Chromium, `openssl` |
| Live hiring sites | `npm run canary -w @linearbits/extension-job-companion` | Google Chrome and network access |

The live check opens public postings, reads them and previews an autofill with invented details. It types nothing and submits nothing. CI runs it nightly. Hiring sites change without notice, so a failure there can come from the site and not from your change.

| Variable | Default | Purpose |
| --- | --- | --- |
| `CHROME_BIN` | Common Chrome locations on macOS and Linux | Browser for the Job Companion tests |
| `LJ_SCREENSHOT_DIR` | Unset | Saves screenshots from the Job Companion browser test |
| `CHROME_PATH` | Google Chrome's macOS path | Browser for the Creators browser tests, which are skipped when it is missing |
| `CREATORS_EXTENSION_DIR` | `extensions/creators/dist/` | Creators build to test |
| `CREATORS_SCREENSHOT_DIR` | Unset | Saves screenshots from the Creators browser tests |

## Debugging

| To inspect | Open |
| --- | --- |
| A service worker | `chrome://extensions`, then the **service worker** link on the extension's card |
| The popup | Right-click inside the popup and choose **Inspect** |
| The side panel, dock or prompter | Right-click inside it and choose **Inspect** |
| A content script | The page's developer tools. In the Console, pick the extension from the context menu that shows `top` |
| Stored data | The service worker's developer tools, **Application → Storage** |
| Extension errors | The **Errors** button on the extension's card |

Chrome stops an idle service worker. Its console and in-memory values are lost when that happens. Developer tools keep it alive, so test once with them closed.

Do not paste a Job Companion storage dump into an issue. It can contain notes, contacts and job history.

## Packages

| Package | Command | Output |
| --- | --- | --- |
| Creators, unversioned | `npm run build:creators` | `extensions/creators/dist/linearbits-capture-extension.zip` |
| Creators, versioned | `npm run package -w @linearbits/extension-creators` | `extensions/creators/release/linearbits-capture-tools-<version>.zip` |
| Job Companion | `npm run package -w @linearbits/extension-job-companion` | `extensions/job-companion/artifacts/linear-job-chrome-v<version>.zip` and `SHA256SUMS` |
| LeetCode | `npm run pack -w @linearbits/extension-leetcode` | `extensions/leetcode/dist/extension-leetcode.zip` |

The archives are ignored by Git. Each one carries the license notices that apply to it. Build variables for origins and output folders are in the package guides: [Creators](../extensions/creators/README.md#development), [Job Companion](../extensions/job-companion/README.md#local-development) and [LeetCode](../extensions/leetcode/README.md#development).

## Release

1. Set the same version in the extension's manifest and its `package.json`. For Job Companion, also update `WHATS_NEW` in `companion-kit.js`.

   | Extension | Manifest |
   | --- | --- |
   | Creators | `extensions/creators/public/manifest.json` |
   | Job Companion | `extensions/job-companion/manifest.json` |
   | LeetCode | `extensions/leetcode/src/manifest.json` |

2. Run `npm run check && npm run build && npm test`.
3. For Job Companion, run `npm run release:check -w @linearbits/extension-job-companion`. It repeats the checks and tests, builds the package and validates the store images.
4. Merge through a pull request.
5. A maintainer pushes a `v*` tag. [`release.yml`](../.github/workflows/release.yml) tests and packages Job Companion and LeetCode, then attaches both ZIPs and `SHA256SUMS` to the GitHub release.

The release workflow does not build Creators. Package it with the command above and attach the ZIP by hand. Uploading to the Chrome Web Store is also a manual step: see the [Job Companion submission sheet](../extensions/job-companion/store/chrome-submission.md), the [Creators listing](../extensions/creators/listing/store-listing.md) and the [LeetCode listing](../extensions/leetcode/CHROMEWEBSTORE.md).

Treat `v*` and `release/*` tags as permanent. Publish a new version to correct a release.

## Troubleshooting

| Message or symptom | Cause | Fix |
| --- | --- | --- |
| `linear-browser-extension needs Node 24.19.0 (.nvmrc); current is …` | Another Node version is active | Run `nvm install`, then `nvm use` |
| `Unable to locate @linearbits/recording-tools (checked: …)` | No recording-tools source was found | Run `npm run prepare:sources`, or clone `linear-bits` beside this repository |
| `LINEAR_BITS_ROOT is missing required sources at …` | The variable points to the wrong folder | Point it at the root of a `linear-bits` checkout, or unset it |
| `LINEARBITS_RECORDING_TOOLS_DIR is missing src/index.ts: …` | The variable points above or below the package | Point it at `packages/recording-tools` |
| `Recording tools download failed (HTTP …).` | The archive could not be downloaded | Check your connection, or set `LINEARBITS_SOURCE_ARCHIVE` to a downloaded copy |
| `Recording tools archive SHA-256 mismatch.` | The archive is incomplete or is not the pinned one | Download it again |
| `The existing linear-bits checkout is missing required sources at …` | `.sources/linear-bits` is incomplete | Delete `.sources/` and run `npm run prepare:sources` |
| `Source mismatch for …` | The cached source differs from the pins | Delete `.sources/` and run `npm run prepare:sources` |
| `file-size: … grew to … LOC` | A large file passed its ceiling | Move code into a new module |
| `ratchet-stale: remove … from scripts/fileSizeRatchet.mjs` | A file dropped to 600 lines or fewer | Remove its entry |
| `… carry outdated copies of their inlined modules.` | An inlined Job Companion module changed | Run `npm run build:job-companion` |
| `Google Chrome binary not found. Checked: …` | Chrome is not in a standard location | Set `CHROME_BIN` |
| Chrome says the manifest is missing | The wrong folder was selected | Select the folder that contains `manifest.json` |
| A change has no effect | Chrome still runs the old build | Rebuild, reload the extension, then refresh the page |
