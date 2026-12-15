# Attribution & third-party notices

LinearBits Browser Extensions (`linear-browser-extension`) is created and maintained by **LinearBits**.

## License and required attribution

Copyright (C) 2026 Ahmed Abdelmaaboud. Linear Bits LLC operates LinearBits.

All first-party source code and documentation in this repository are licensed under the **GNU Affero General Public License v3.0 or later (`AGPL-3.0-or-later`)** ([LICENSE](LICENSE)), supplemented by the **Additional Terms under Section 7** in [NOTICE](NOTICE). Extension names, icons and store artwork are LinearBits trademarks and are not covered by that license; see the [license map](LICENSE-MAP.md) and [trademark policy](TRADEMARKS.md).

## Distribution and network use

1. When you distribute a covered extension or worker, keep the applicable license and notices. If you distribute object code, provide corresponding source for that version under section 6 of the AGPL.
2. If you modify the program and it supports remote interaction, prominently offer users who interact with it over a network access to the corresponding source of your version at no charge under section 13. Making a private edit alone does not require a public release.
3. Preserve the attribution in [NOTICE](NOTICE), mark modified versions and avoid implying official affiliation. See the [trademark policy](TRADEMARKS.md) before using LinearBits branding or store names.

## Independence and third-party marks

These browser extensions are independent tools. They are **not affiliated with, endorsed by, or sponsored by** Google Chrome, LeetCode, LinkedIn, Workday, Greenhouse, Lever, Ashby, BambooHR, SmartRecruiters, or any other third-party website, employer, or browser vendor they interact with. All third-party product names, logos, and trademarks belong to their respective owners.

## Job Companion policy rules

Linear Jobs, copyright (C) 2026 Ahmed Abdelmaaboud. The pre-BSL revision `f3b13685b930108701e39dd68dcd897d9bb6c221` licensed `backend/jobs/policyrules/rules.json` and `backend/jobs/policyrules/testdata/policy_golden.json` under AGPL-3.0-or-later. See [LICENSE](LICENSE) and the Linear Jobs attribution in [NOTICE](NOTICE).

Job Companion wraps the rules in `policy-rules.js` and inlines them into `extract.js` and `companion-kit.js`. It copies the test cases to `tests/fixtures/policy-golden.json`. These files are included in the extension source repository. The standalone build uses those copies. Before updating the hashes in `scripts/policy-rules.mjs`, verify that both new inputs can be distributed under the extension's license and update this record.

## Open-source dependencies

Third-party libraries retain their own license terms and notices. Key dependencies used across the workspaces:

| Library | License | Used by |
| --- | --- | --- |
| [React](https://react.dev/), React DOM and Scheduler | MIT | `extensions/creators` |
| [Vite](https://vitejs.dev/), [Rolldown](https://rolldown.rs/) & `@vitejs/plugin-react` | MIT | `extensions/creators` |
| [Tailwind CSS](https://tailwindcss.com/) & PostCSS / Autoprefixer | MIT | `extensions/creators` |
| [Lucide](https://lucide.dev/) | ISC, with original Feather attribution | `extensions/creators` |
| [adm-zip](https://github.com/cthackers/adm-zip) | MIT | `extensions/creators` |
| [sharp](https://sharp.pixelplumbing.com/) | Apache-2.0 | `extensions/creators` (icon rendering) |
| [Playwright](https://playwright.dev/) | Apache-2.0 | `services/ai-apply-worker` |
| [TypeScript](https://www.typescriptlang.org/) | Apache-2.0 | `extensions/creators`, `extensions/leetcode` |
| [Vitest](https://vitest.dev/) & [happy-dom](https://github.com/capricorn86/happy-dom) | MIT | Test suites |

See the root and extension manifests and the root `package-lock.json` for extension dependencies. The self-hosted worker uses `services/ai-apply-worker/package.json` and its own lockfile.

## Library notices for Creators

The following notices accompany the bundled browser code and styles. Dependencies retain their upstream terms.

### React, React DOM and Scheduler

```text
MIT License

Copyright (c) Meta Platforms, Inc. and affiliates.

Permission is hereby granted, free of charge, to any person obtaining a copy
of this software and associated documentation files (the "Software"), to deal
in the Software without restriction, including without limitation the rights
to use, copy, modify, merge, publish, distribute, sublicense, and/or sell
copies of the Software, and to permit persons to whom the Software is
furnished to do so, subject to the following conditions:

The above copyright notice and this permission notice shall be included in all
copies or substantial portions of the Software.

THE SOFTWARE IS PROVIDED "AS IS", WITHOUT WARRANTY OF ANY KIND, EXPRESS OR
IMPLIED, INCLUDING BUT NOT LIMITED TO THE WARRANTIES OF MERCHANTABILITY,
FITNESS FOR A PARTICULAR PURPOSE AND NONINFRINGEMENT. IN NO EVENT SHALL THE
AUTHORS OR COPYRIGHT HOLDERS BE LIABLE FOR ANY CLAIM, DAMAGES OR OTHER
LIABILITY, WHETHER IN AN ACTION OF CONTRACT, TORT OR OTHERWISE, ARISING FROM,
OUT OF OR IN CONNECTION WITH THE SOFTWARE OR THE USE OR OTHER DEALINGS IN THE
SOFTWARE.
```

### Lucide React

```text
ISC License

Copyright (c) for portions of Lucide are held by Cole Bemis 2013-2022 as part of Feather (MIT). All other copyright (c) for Lucide are held by Lucide Contributors 2022.

Permission to use, copy, modify, and/or distribute this software for any
purpose with or without fee is hereby granted, provided that the above
copyright notice and this permission notice appear in all copies.

THE SOFTWARE IS PROVIDED "AS IS" AND THE AUTHOR DISCLAIMS ALL WARRANTIES
WITH REGARD TO THIS SOFTWARE INCLUDING ALL IMPLIED WARRANTIES OF
MERCHANTABILITY AND FITNESS. IN NO EVENT SHALL THE AUTHOR BE LIABLE FOR
ANY SPECIAL, DIRECT, INDIRECT, OR CONSEQUENTIAL DAMAGES OR ANY DAMAGES
WHATSOEVER RESULTING FROM LOSS OF USE, DATA OR PROFITS, WHETHER IN AN
ACTION OF CONTRACT, NEGLIGENCE OR OTHER TORTIOUS ACTION, ARISING OUT OF
OR IN CONNECTION WITH THE USE OR PERFORMANCE OF THIS SOFTWARE.
```

### Tailwind CSS

```text
MIT License

Copyright (c) Tailwind Labs, Inc.

Permission is hereby granted, free of charge, to any person obtaining a copy
of this software and associated documentation files (the "Software"), to deal
in the Software without restriction, including without limitation the rights
to use, copy, modify, merge, publish, distribute, sublicense, and/or sell
copies of the Software, and to permit persons to whom the Software is
furnished to do so, subject to the following conditions:

The above copyright notice and this permission notice shall be included in all
copies or substantial portions of the Software.

THE SOFTWARE IS PROVIDED "AS IS", WITHOUT WARRANTY OF ANY KIND, EXPRESS OR
IMPLIED, INCLUDING BUT NOT LIMITED TO THE WARRANTIES OF MERCHANTABILITY,
FITNESS FOR A PARTICULAR PURPOSE AND NONINFRINGEMENT. IN NO EVENT SHALL THE
AUTHORS OR COPYRIGHT HOLDERS BE LIABLE FOR ANY CLAIM, DAMAGES OR OTHER
LIABILITY, WHETHER IN AN ACTION OF CONTRACT, TORT OR OTHERWISE, ARISING FROM,
OUT OF OR IN CONNECTION WITH THE SOFTWARE OR THE USE OR OTHER DEALINGS IN THE
SOFTWARE.
```

### Vite runtime helpers

```text
MIT License

Copyright (c) 2019-present, VoidZero Inc. and Vite contributors

Permission is hereby granted, free of charge, to any person obtaining a copy
of this software and associated documentation files (the "Software"), to deal
in the Software without restriction, including without limitation the rights
to use, copy, modify, merge, publish, distribute, sublicense, and/or sell
copies of the Software, and to permit persons to whom the Software is
furnished to do so, subject to the following conditions:

The above copyright notice and this permission notice shall be included in all
copies or substantial portions of the Software.

THE SOFTWARE IS PROVIDED "AS IS", WITHOUT WARRANTY OF ANY KIND, EXPRESS OR
IMPLIED, INCLUDING BUT NOT LIMITED TO THE WARRANTIES OF MERCHANTABILITY,
FITNESS FOR A PARTICULAR PURPOSE AND NONINFRINGEMENT. IN NO EVENT SHALL THE
AUTHORS OR COPYRIGHT HOLDERS BE LIABLE FOR ANY CLAIM, DAMAGES OR OTHER
LIABILITY, WHETHER IN AN ACTION OF CONTRACT, TORT OR OTHERWISE, ARISING FROM,
OUT OF OR IN CONNECTION WITH THE SOFTWARE OR THE USE OR OTHER DEALINGS IN THE
SOFTWARE.
```

### Rolldown runtime helpers

```text
MIT License

Copyright (c) 2024-present VoidZero Inc. & Contributors

Permission is hereby granted, free of charge, to any person obtaining a copy
of this software and associated documentation files (the "Software"), to deal
in the Software without restriction, including without limitation the rights
to use, copy, modify, merge, publish, distribute, sublicense, and/or sell
copies of the Software, and to permit persons to whom the Software is
furnished to do so, subject to the following conditions:

The above copyright notice and this permission notice shall be included in all
copies or substantial portions of the Software.

THE SOFTWARE IS PROVIDED "AS IS", WITHOUT WARRANTY OF ANY KIND, EXPRESS OR
IMPLIED, INCLUDING BUT NOT LIMITED TO THE WARRANTIES OF MERCHANTABILITY,
FITNESS FOR A PARTICULAR PURPOSE AND NONINFRINGEMENT. IN NO EVENT SHALL THE
AUTHORS OR COPYRIGHT HOLDERS BE LIABLE FOR ANY CLAIM, DAMAGES OR OTHER
LIABILITY, WHETHER IN AN ACTION OF CONTRACT, TORT OR OTHERWISE, ARISING FROM,
OUT OF OR IN CONNECTION WITH THE SOFTWARE OR THE USE OR OTHER DEALINGS IN THE
SOFTWARE.

end of terms and conditions

The licenses of externally maintained libraries from which parts of the Software is derived are listed [here](https://github.com/rolldown/rolldown/blob/main/THIRD-PARTY-LICENSE).
```

## Contact

For questions about attribution, licensing, or commercial permissions, open an issue in `https://github.com/LinearBits/linear-browser-extension-oss` or contact **Ahmed Abdelmaaboud**.
