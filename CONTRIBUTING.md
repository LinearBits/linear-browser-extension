# Contributing to LinearBits Browser Extensions

## Prerequisites

- Node.js `24.19.0` (see `.nvmrc`)
- Sibling `../linear-bits-oss` checkout (or run `npm run prepare:sources` to sparse-fetch `@linearbits/recording-tools`)

## Local workflow

```bash
npm install
npm run check
npm run build
npm test
```

See each extension's README for browser-loading, Chrome Web Store submission, and E2E test instructions:

- [Creators](extensions/creators/README.md)
- [Job Companion](extensions/job-companion/README.md)
- [LeetCode Spatial Memory Rooms](extensions/leetcode/README.md)

## Contributor agreement

Before your first pull request can merge, you sign the [LinearBits Contributor Assignment Agreement](CLA.md) by posting the comment the CLA bot asks for. It assigns the copyright in your contribution to LinearBits and grants you back a license to use your own work. LinearBits can then keep the project open source and also offer it under commercial terms. If you contribute for an employer, make sure you are allowed to sign for it.

Mark anything you did not write yourself with its source and license. Do not submit material you do not have the right to contribute.

## Conduct and security

Everyone participating follows the [Code of Conduct](CODE_OF_CONDUCT.md). Report security issues via [SECURITY.md](SECURITY.md).
