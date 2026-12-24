# Pro features in Job Companion

How Companion knows what a plan includes, how to add a Pro feature, and what could come next.

## Rules

1. **Linear Jobs decides.** Each Pro route checks the plan on the server. Companion shows the answer it was given and never works out a plan by itself.
2. **What is free today stays free.** Job sites, ordering, searches, rounds, the reminder, must-haves, comparing, skipping, saving, autofill and tracking have no plan check.
3. **No dead ends.** A Pro feature appears only when the server says `granted` or `upgrade`. Nothing is shown for `unavailable`, `signin`, `unknown` or an older server.
4. **One place for plans.** The Plan row in Settings lists what is included and links to the plans page. Other screens show no offers, badges or locks until a member picks a feature that needs Pro.

## How it works

| Part | Where |
| --- | --- |
| Which features exist, their tier and server flag | `COMPANION_FEATURES` in [`companion-kit-plan.js`](companion-kit-plan.js) |
| The member's access | `features` in `GET /bootstrap`. See [API.md](API.md#plan-access-and-skipped-companies) |
| Checking it | `LinearJobKit.canUse(id, access)` and `featureState(id, access)` |
| Showing it | `renderPlan` in [`popup-decide.js`](popup-decide.js) |

## Add a Pro feature

1. In Linear Jobs, add the flag to `jobsFeatures` in `backend/jobs/access_api.go`, grant it to a plan, and check it in the route with `access.Require`.
2. Add one entry to `COMPANION_FEATURES` with `tier: 'pro'`, the same `flag`, and a short `about`.
3. Before the feature starts, call `canUse`. On `upgrade`, name the feature and link to the plans page. Handle a `402` from the route the same way, because a plan can end between the two.
4. Test all five states in `tests/jobSites.test.mjs`, and the route's `402` in Linear Jobs.

## In place today

| Feature | Flag |
| --- | --- |
| AI Apply | `auto_apply` |
| Résumé tailoring | `ai_resume` |

## Ideas, not promises

Each of these costs money to run, or saves the member a lot of work, which is why it could be Pro. Prices and plans are the owner's decision.

| Idea | What it adds | Needs first |
| --- | --- | --- |
| Search alerts | Linear Jobs runs a saved search in its own catalog and tells the member about new matches | Saved searches kept on the server |
| Same sites on every computer | Order, own sites and searches follow the account | A small settings route |
| Fit for every open job | The match and must-haves for each open job page at once, ranked | A batch route for job fit |
| Tailor from Home | A résumé version for the job on this page in one step | The tailoring route that exists today |
| Company brief | Pay range, interview reports and open roles for the company on this page | The company pages in Linear Jobs |
| Interview questions | Likely questions from the posting, saved to interview prep | An AI route with a daily limit |

Only build one when the server part exists, and add it here to **In place today** when it ships.
