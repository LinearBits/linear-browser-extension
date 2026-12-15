# Self-hosted AI Apply worker

This optional Chromium worker runs [Job Companion](../../extensions/job-companion/README.md) for one account. **A live worker can claim jobs and submit applications automatically.** Only connect an account you control and enable work you have authorized.

## Test with synthetic data

Use Node.js 24.19.0 and run these commands from the repository root. The worker has its own lockfile and uses the Job Companion source in this checkout. You can run these tests without building the Chrome packages, installing the host application or providing a connection token.

```sh
npm ci --prefix services/ai-apply-worker
npm --prefix services/ai-apply-worker test
npm --prefix services/ai-apply-worker run browser:install
npm --prefix services/ai-apply-worker run test:browser
```

The browser test starts a temporary Chromium profile, a local API and a simulated employer on loopback. It checks a synthetic submission, a pause for human review, recovery after restart and delivery of a pending report. It sends no applications to real employers.

## Connect one account

Live operation requires a compatible Jobs API with AI Apply and a connection token issued by that service. Keep the token, browser profile and logs outside the repository. Restrict them to the operating system user running the worker. The profile contains persistent browser state and can include signed-in sessions.

| Environment variable | Value |
| --- | --- |
| `AI_APPLY_API_URL` | The issuing service's HTTPS origin, including its port if needed. Omit credentials, paths, queries and fragments. The worker permits HTTP only on `localhost` or `127.0.0.1` for local tests. |
| `AI_APPLY_TOKEN_FILE` | Absolute path to a private text file containing only the connection token. On Unix, give the file mode `0600`. |
| `AI_APPLY_PROFILE_DIR` | Absolute path to a dedicated Chromium profile directory. Use a fresh directory for each origin and token, including after token rotation. |

The worker runs directly from the full checkout. For a separate worker installation, set `LINEARBITS_BROWSER_EXTENSION_ROOT` to this repository's root or `LINEARBITS_JOB_COMPANION_DIR` to the matching `extensions/job-companion` source directory. The latter takes precedence.

## Run and review

Once you have configured the three required variables and approved live work, start a single worker from the repository root.

```sh
npm --prefix services/ai-apply-worker start
```

The worker polls in headless mode. Use Ctrl+C or send SIGTERM to stop it. Wait for shutdown before restarting with the same profile. Pass flags after `--`, as in `npm --prefix services/ai-apply-worker start -- --headed`.

- `--headed` displays Chromium on a machine with a graphical session. It still permits automatic submission.
- `--once` runs one control cycle and exits. This can submit an application.
- `--resume` acknowledges a review pause and allows work to continue. Use it only after reviewing the affected application and resolving any required action. A restart alone preserves an outstanding review pause.

When the status reports `needs_user`, check the application and its status before resuming. If a completion report remains pending, restore the connection to the issuing service. Keep the original profile so the worker can retry delivery before claiming further work.
