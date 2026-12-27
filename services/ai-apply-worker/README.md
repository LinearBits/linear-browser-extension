# Self-hosted AI Apply worker

This optional service runs [Job Companion](../../extensions/job-companion/README.md)'s AI Apply runner in a dedicated Chromium, for one account, on a machine you control. It claims queued jobs from a compatible Jobs API, fills the employer's application form and submits it. When it cannot finish safely, it stops and waits for you.

**A live worker can claim jobs and submit applications automatically.** Only connect an account you control, and enable only work you have authorized.

- [How it works](#how-it-works)
- [Test with synthetic data](#test-with-synthetic-data)
- [Connect one account](#connect-one-account)
- [Configuration](#configuration)
- [Run and review](#run-and-review)
- [Isolation model](#isolation-model)
- [Troubleshooting](#troubleshooting)
- [Update or remove the worker](#update-or-remove-the-worker)

## How it works

```mermaid
flowchart LR
  node["worker.mjs<br/>Node process"]
  proxy["egress-proxy.mjs<br/>127.0.0.1, random port"]
  subgraph chromium["Chromium, private profile"]
    sw["extension-worker.js<br/>service worker"]
    tab["Application tab"]
  end
  api["Jobs API<br/>/api/extension/v1/ai-apply"]
  site["Employer site"]
  node -- "control: tick, resume, stop" --> sw
  sw -- "injects ai-apply-page.js, fill.js" --> tab
  sw --> proxy
  tab --> proxy
  proxy --> api
  proxy --> site
```

`worker.mjs` reads the configuration, copies Job Companion's runner modules into a small generated extension, starts the egress proxy and launches Chromium with that extension loaded. Every five seconds it asks the extension's service worker for one tick. A tick checks the queue, claims at most one run and works through it with the same code the Chrome extension uses.

| File | Role |
| --- | --- |
| [`worker.mjs`](worker.mjs) | Configuration, profile binding, runner staging, Chromium launch, polling loop, backoff and shutdown |
| [`extension-worker.js`](extension-worker.js) | Service worker of the generated extension. Wraps `createAiApplyRunner` and reports status |
| [`egress-proxy.mjs`](egress-proxy.mjs) | Loopback proxy that blocks private and local network targets |
| [`worker.test.mjs`](worker.test.mjs) | Unit tests for configuration, isolation, the loop and the proxy |
| [`browser.test.mjs`](browser.test.mjs) | Real-Chromium test against a simulated API and employer |

The runner itself (`ai-apply.js`, `ai-apply-page.js`, `fill.js` and their local imports) stays in [`extensions/job-companion`](../../extensions/job-companion/). The worker never keeps a second copy in this repository. The HTTP contract is in [API.md](../../extensions/job-companion/API.md#ai-apply-runner).

## Test with synthetic data

You need Node.js `24.19.0`. The browser test also needs `openssl` to create a temporary certificate. Run these commands from the repository root. The worker has its own lockfile, so you can run them without installing the root workspace, building the Chrome packages or providing a connection token.

```sh
npm ci --prefix services/ai-apply-worker
npm --prefix services/ai-apply-worker test
npm --prefix services/ai-apply-worker run browser:install
npm --prefix services/ai-apply-worker run test:browser
```

`make test-worker-browser` installs what is missing and runs the browser test in one step.

The browser test starts a temporary Chromium profile, a local API and a simulated employer on loopback. It checks a synthetic submission, a pause for human review, recovery after a restart and delivery of a pending report. It sends no applications to real employers.

## Connect one account

Live operation requires a Jobs API that offers AI Apply and a connection token issued by that service.

1. In Linear Jobs, open **AI Apply → Setup**, enter a name and choose **Create connection key**. Keys made there allow AI Apply. The key is the connection token and is shown once.
2. Save the token, and nothing else, in a private text file outside the repository.
3. Choose a new, empty directory for the browser profile, also outside the repository.
4. Restrict the token file, the profile and any logs to the operating system user that runs the worker. On Unix, give the token file mode `0600`.
5. Set the three required variables and start one worker.

```sh
export AI_APPLY_API_URL=https://jobs.example.org
export AI_APPLY_TOKEN_FILE="$HOME/.config/ai-apply/token"
export AI_APPLY_PROFILE_DIR="$HOME/.local/share/ai-apply/profile"
npm --prefix services/ai-apply-worker start
```

The profile holds persistent browser state and can include signed-in employer sessions. Treat it like a password store. The worker creates the directory with mode `0700`.

## Configuration

| Variable | Required | Default | Purpose |
| --- | --- | --- | --- |
| `AI_APPLY_API_URL` | Yes | None | Origin of the service that issued the token, including its port if needed. Credentials, paths, queries and fragments are refused. HTTPS is required, except on `localhost` or `127.0.0.1` for local tests. |
| `AI_APPLY_TOKEN_FILE` | Yes | None | Path to a text file that contains only the connection token. Surrounding whitespace is ignored. |
| `AI_APPLY_PROFILE_DIR` | Yes | None | Path to a dedicated profile directory. Use a new directory for each origin and token. |
| `LINEARBITS_JOB_COMPANION_DIR` | No | Unset | Directory that contains Job Companion's source (`ai-apply.js`). Takes precedence over the next variable. |
| `LINEARBITS_BROWSER_EXTENSION_ROOT` | No | Unset | Root of a `linear-browser-extension` checkout. The worker reads `extensions/job-companion` inside it. |

Relative paths resolve against the process's working directory. `npm --prefix services/ai-apply-worker start` runs in the worker's directory, so prefer absolute paths.

When neither optional variable is set, the worker looks for Job Companion's source in this order:

1. `.release-deps/linear-browser-extension/extensions/job-companion` inside the worker directory (a staged deployment).
2. `../../extensions/job-companion` (this checkout).
3. `/linear-browser-extension/extensions/job-companion`.
4. An installed `@linearbits/extension-job-companion` package.

### Command-line flags

Pass flags after `--`, as in `npm --prefix services/ai-apply-worker start -- --headed`. Any other flag is an error.

| Flag | Effect |
| --- | --- |
| `--headed` | Shows the Chromium window. It needs a graphical session and still submits automatically. The default is headless. |
| `--once` | Runs one control cycle and exits. This can submit an application. The exit code is 1 when the cycle failed. |
| `--resume` | Acknowledges a review pause, closes the reviewed tab and lets work continue. Use it only after you have checked the affected application. |

## Run and review

Run one worker per profile. Stop it with Ctrl+C, `SIGTERM` or `SIGHUP`. The worker asks the runner to stop, waits up to 6 seconds, then closes Chromium. If Chromium has not closed after 5 more seconds, the worker ends it. Wait for the process to exit before you start another one on the same profile.

The worker prints one JSON line each time its status changes:

| Field | Meaning |
| --- | --- |
| `enabled` | The runner is on and may claim work |
| `busy` | A run is in progress |
| `halted` | A run needs your review, so nothing new is claimed |
| `outcome`, `reason`, `runId` | Result of the last run: `submitted`, `needs_user`, `failed`, `canceled` or `requeued`, with its reason code |
| `pauseReason` | Why claiming is paused, for example `credits`, `pro`, `pacing`, `scope`, `update` or `reconnect` |
| `message` | What to do next, in plain language. It can name the job and the employer |
| `error`, `tickError` | Last runner error, and an error from this cycle |

Reason codes are listed in [API.md](../../extensions/job-companion/API.md#post-ai-applyrunsidfinish).

### When a run needs you

- **`needs_user`** halts the worker. Its browser is not visible, so finish the application yourself from **Linear Jobs → AI Apply**, then restart the worker with `--resume`. A restart without the flag keeps the pause.
- **`uncertain-submit`** means Submit was clicked but no confirmation was seen. Check the employer's email or site before you retry anything.
- **`review-before-submit`** does not halt the worker. Approve the answers in Linear Jobs and the run continues on a later claim.
- **A pending report** is the result of a finished run that the API has not accepted yet. Restore the connection and keep the original profile. The worker delivers the report before it claims more work.

## Isolation model

**One account per profile.** The first start writes a SHA-256 hash of the API origin and token to `account-binding` in the profile directory (mode `0600`). Later starts compare it and refuse a different origin or token. This prevents one account from inheriting another account's employer sessions.

**The token stays off disk in the browser.** The worker reads the token file at startup and passes the token to the extension's session storage, which Chromium keeps in memory. The browser test checks that it never reaches local storage.

**A minimal extension.** The generated manifest requests `storage`, `tabs` and `scripting`, plus `https://*/*` and the API origin. It is rebuilt from source at every start in `runner-extension/` inside the profile directory. The popup, side panel, web page bridge and submit watcher are not included.

**Restricted network access.** Chromium sends its traffic through a proxy on `127.0.0.1` that listens on a random port. Only a loopback API configured for local tests bypasses it. The proxy:

- refuses plain HTTP, apart from that loopback API;
- refuses `localhost`, `.local`, `.localdomain` and `.internal` names, and names without a dot;
- resolves each host itself and refuses it when any address is private, loopback, link-local (including cloud metadata), carrier-grade NAT, benchmarking, multicast or an IPv6 equivalent;
- connects to the addresses it checked, so a second DNS answer cannot redirect the connection.

Chromium's built-in proxy bypass for loopback is turned off, and request routing applies the same URL rules a second time. When `AI_APPLY_API_URL` is a loopback address, only that exact host and port is reachable on the machine.

**Browser safeguards.** Chromium's sandbox stays on. Unexpected dialogs are dismissed, and leftover tabs are closed when the runner is idle and not halted. The worker never uploads proof screenshots.

**What the isolation does not cover.** The worker runs with the permissions of its operating system user, and that user can read the token file and the profile. Use a separate user or machine when you need a stronger boundary.

## Troubleshooting

The worker names a setup problem it recognizes. Any other failure gets one general message, because a browser error can contain text from an application form.

| Symptom | Cause | Fix |
| --- | --- | --- |
| `Set AI_APPLY_…`, `Unknown worker option: …` or `Cannot read the connection token file …` | A variable, a flag or the token file is missing or wrong | Correct what the message names. See [Configuration](#configuration) |
| `Playwright is not installed.` or `Chromium is not installed.` | The worker's dependencies are missing | Run the command in the message |
| `Another worker is using this browser profile.` | A second worker, or one that is still stopping, has the same profile open | Wait for it to exit, or use another profile directory |
| `Cannot use the profile directory …` | The path is a file, or this user cannot write to it | Set `AI_APPLY_PROFILE_DIR` to a writable directory |
| `--headed needs a graphical session.` | No display is available | Start the worker without `--headed` |
| `Other users on this machine can read the connection token.` | The token file's mode is too open. The worker still starts | Run the `chmod` command in the message |
| `The worker browser closed unexpectedly.` | Chromium crashed or was closed. The worker exits at once so a supervisor can restart it | Start it again with the same profile |
| `AI Apply worker stopped; …` | Chromium or the API failed in a way the worker does not recognize | Check that the API answers, then start again with `--headed` to watch the browser |
| `This browser profile belongs to another connection; …` | The profile was created with another origin or token | Set `AI_APPLY_PROFILE_DIR` to a new directory |
| `Invalid connection token file …` | The file is empty or holds anything besides one `ljx_` token | Save only the token in the file |
| `Unable to locate Job Companion runner sources …` | The worker was moved out of the checkout | Set `LINEARBITS_BROWSER_EXTENSION_ROOT` or `LINEARBITS_JOB_COMPANION_DIR` |
| `AI Apply worker transient disconnect (n/10); retrying.` | The browser or its service worker did not answer | The worker retries with a delay that grows from 1 to 60 seconds, and exits after 10 failures in a row |
| `pauseReason` is `reconnect` | The token expired or was revoked. The worker does not renew tokens | Create a new token, choose a new profile directory and restart |
| `pauseReason` is `scope` | The token does not allow AI Apply | Create a token with AI Apply, choose a new profile directory and restart |
| `pauseReason` is `update` | The API requires a newer runner than this worker's version | Update the checkout and restart |
| `The Chromium sandbox could not start.` | The Chromium sandbox does not run as root | Run the worker as an ordinary user |

## Update or remove the worker

To update, stop the worker, update the checkout, reinstall the locked dependencies and browser, then start it again with the same profile:

```sh
npm ci --prefix services/ai-apply-worker
npm --prefix services/ai-apply-worker run browser:install
npm --prefix services/ai-apply-worker start
```

The worker sends its [`package.json`](package.json) version with every request, and the API can refuse an older one. The runner code comes from the Job Companion source it finds, so keep both at the same revision.

To remove it, stop the worker, revoke its connection in Linear Jobs, then delete the token file and the profile directory.

This package is not an npm workspace. It keeps its own `package-lock.json` because the directory can be deployed on its own.
