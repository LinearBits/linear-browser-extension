# Documentation

Guides for Creators and Spatial Memory Rooms. Job Companion and the AI Apply worker are maintained in [Linear Job](https://github.com/LinearBits/linear-job). New here? Start with the [repository overview](../README.md).

## Use an extension

| Guide | Covers |
| --- | --- |
| [Install a release](../README.md#install-a-release) | What the released ZIPs contain, and how to load, update and remove them |
| [Creators](../extensions/creators/README.md) | Recording setup, shortcuts, permissions, data and settings |
| [Job Companion](https://github.com/LinearBits/linear-job/blob/main/browser/extensions/job-companion/README.md) | Pairing, supported sites, capture modes, autofill, AI Apply, permissions and data |
| [Spatial Memory Rooms for LeetCode](../extensions/leetcode/README.md) | Rooms, problem mapping, permissions and data |

## Run the worker

| Guide | Covers |
| --- | --- |
| [AI Apply worker](https://github.com/LinearBits/linear-job/blob/main/browser/services/ai-apply-worker/README.md) | Synthetic test, connection, environment variables, isolation and troubleshooting |

## Build and change the code

| Guide | Covers |
| --- | --- |
| [Architecture](ARCHITECTURE.md) | Components, message flow, pairing, trust boundaries, contracts with other repositories and gates |
| [Development](DEVELOPMENT.md) | Setup, daily commands, package loops, tests, debugging, packaging, release and troubleshooting |
| [Job Companion API](https://github.com/LinearBits/linear-job/blob/main/browser/extensions/job-companion/API.md) | HTTP contract with the Linear Jobs backend, token scopes, sync rules and the AI Apply protocol |
| [Job Companion web app bridge](https://github.com/LinearBits/linear-job/blob/main/browser/extensions/job-companion/BRIDGE.md) | Commands, payloads and events between the Jobs web app and the extension |
| [Scripts](../scripts/README.md) | Repository scripts and what each one checks or prepares |
| [Agent contract](../AGENTS.md) | Rules for coding agents and paths that other repositories depend on |

## Store submission

| Document | Covers |
| --- | --- |
| [Job Companion submission sheet](https://github.com/LinearBits/linear-job/blob/main/browser/extensions/job-companion/store/chrome-submission.md) | Chrome Web Store fields. The [privacy policy](https://github.com/LinearBits/linear-job/blob/main/browser/extensions/job-companion/store/privacy-policy.md) and [permission reasons](https://github.com/LinearBits/linear-job/blob/main/browser/extensions/job-companion/store/permissions.md) are beside it |
| [Creators listing](../extensions/creators/listing/store-listing.md) | Listing text, permission reasons and privacy answers |
| [LeetCode listing](../extensions/leetcode/CHROMEWEBSTORE.md) | Listing text and permission reasons |

## Project and legal

| Document | Covers |
| --- | --- |
| [Contributing](../CONTRIBUTING.md) | Workflow, contributor agreement, review and merge |
| [Support](../SUPPORT.md) | Where to ask and what to include |
| [Security](../SECURITY.md) | Private vulnerability reports |
| [Code of conduct](../CODE_OF_CONDUCT.md) | Participation standards |
| [License map](../LICENSE-MAP.md) | Which license applies to which files |
| [Attributions](../ATTRIBUTIONS.md) | Third-party notices |

## Images

- [`showcase/`](showcase/) holds the illustrations and screenshots in the repository README.
- [`creators-settings.png`](creators-settings.png) and [`job-companion.png`](job-companion.png) show the packaged extensions in a new Chrome profile.
