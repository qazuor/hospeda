# F4. API integration diet

Parent: [spec.md](../spec.md) (HOS-2799). Linear phase issue: `HOS-<F4>`.
Hard dependency: F0. Soft dependency: F3, which leaves fewer files to classify.
F4 **owns** `apps/api/test/integration/{post,event,destination}` until its PRs merge (spec section 6.2).

## Goal

OQ-6 is decided: (a) delete the permissive mirrors and move the rest (owner, 2026-12-06).

Every file in the API integration job should need Postgres. To get there, take out the
~162 files that do not:

- delete the permissive mirror files and replace them with one exact-value table test;
- move the behavioural DB-free files to the unit suite.

Also make permissive status assertions strict, and add a ratchet so they cannot come back.

## Rationale

- **The include was widened to the whole tree.** HOS-1891 widened it
  (`apps/api/test/integration/integration-suite.ts`), and every one of the 528 files pays
  ~7.1 s of per-file overhead under `fileParallelism: false` (measured, report 01).
- **Re-counted 2026-12-06:** 178 of 528 integration files never reference
  `testDb`/`test-database`. Report 02 estimates ~162 of them are fully DB-free (E).
  - `post`: 53 files, 4 using testDb.
  - `event`: 43 files, 1 using testDb.
  - `destination`: 41 files, 6 using testDb.
  - `webhooks`: 10 files.
- **Status assertions accept several statuses.** Report 03 estimates (E):
  - 771 `expect([…]).toContain(res.status)` assertions, 347 of them as the test's only
    assertion;
  - 217 `if (res.status === 200) { …asserts… }` blocks.

  These pass on 200, 400, 401, 404 and 500 alike, so they cannot fail on the behaviour
  they name.
- **Estimated saving.** Moving ~162 files out of a 1-worker job at ~7.1 s each saves
  ~19 min of serial time across the 4 api shards, before F5 parallelism (E).

## Scope: files to touch

- `apps/api/test/integration/**`: the 178 classified files.
- `apps/api/test/integration/integration-suite.ts`.
- `apps/api/test/routes/**` (destination of moved files) and the new
  `apps/api/test/routes/http-contract.table.test.ts`.
- `scripts/check-permissive-status-asserts.ts` (new), its baseline JSON, and its test.
- Integration-suite tests that freeze counts (search `rg -n "integration-suite" apps/api/test scripts/__tests__`).
- `ci.yml` and `package.json` for the guard wiring.

## Design

### T-4.1 Classify the 178 files

- **Script.** `scripts/codemods/classify-api-integration.ts` is one-off, kept in the PR
  description and not committed. For each file under `apps/api/test/integration/**`, it
  records:
  - whether it uses `testDb`, `test-database`, `new Pool`, `HOSPEDA_TEST_DATABASE_URL`,
    `getDb(` or Redis;
  - its assertion profile: count of `toContain(res.status)`, of `toBe(<number>)` on
    status, and of body asserts.
- **Classes:**
  - **D (delete):** DB-free and only permissive asserts. The behaviour is either already
    covered by a unit route test, or it goes into the T-4.2 table.
  - **M (move):** DB-free with real asserts. Move it to `apps/api/test/routes/<area>/…`
    or `test/<area>/…` in the unit suite.
  - **K (keep):** uses the DB or Redis, directly or through a helper. It stays.
  - **T (table):** a 401/403/404/400 boilerplate case that the http-contract table
    covers.
- **Output.** A CSV committed under this phase doc's "Measurements" section as a
  collapsed list, and the per-class counts posted on `HOS-<F4>`.
- **Special cases:**
  - `test/integration/security/**`: e2e-nightly runs it (`e2e-nightly.yml:255`), so its
    files stay where they are, whatever their class. Only K/D apply. If a D is deleted,
    update the nightly coverage note.
  - Files that read DB env directly (`feature/vertical-filter.content`,
    `session-recording-purge.integration`, `conversation-guest-idor.integration`,
    `amenity/vertical-filter.content`, `cron/cron-lock`) are K.

### T-4.2 `http-contract.table.test.ts` (unit suite)

- **One table** of `{ method, path, actor: 'guest' | 'user' | 'admin-without-perm', body?, expectedStatus, expectedCode }`,
  run with `it.each` against `initApp()`, created once in `beforeAll`.
- **Assertions are exact:** `expect(res.status).toBe(expectedStatus)` and
  `expect(body.error.code).toBe(expectedCode)`, following the error contract
  (`apps/api/docs/error-contract.md`).
- **Rows come from the D and T files.** Each deleted assertion that names a real
  contract becomes a row. The ledger maps every deleted file to its row ids.
- **Mutation check:** remove one route's auth middleware in a scratch commit; the table
  must fail.

### T-4.3 Delete the post/event/destination mirrors

- Delete the D files of those three trees, one tree per PR.
- Each PR includes the matching table rows, the ledger, and re-measured shard durations.

### T-4.4 Move the M files

- Move them with `git mv` to keep history. Adjust imports:
  - `test/e2e/setup` imports usually disappear, because M files do not use the DB;
  - a file that still imports `env-setup` keeps it through the unit setupFile.
- Run each moved file alone in the unit config.
- Remove the moved paths from anything that freezes integration counts.

### T-4.5 Strict status assertions + ratchet guard

- **Guard.** `scripts/check-permissive-status-asserts.ts` counts, per file under
  `apps/api/test/**`, the pattern `toContain(res.status)` / `toContain(response.status)`
  and `if (res.status === 2xx)` guards. It compares the counts against
  `scripts/baselines/permissive-status-asserts.json`.
  - It fails if any file's count rises, or if a new file appears with a count > 0.
  - It prints the files whose count fell, so the baseline gets shrunk in the same PR.
  - It is its own Guards step, is in `check:guards`, and is pre-commit eligible
    (staged-scoped, < 1 s).
- **Fix the remaining K files in batches by directory.**
  - Replace each permissive assertion with the exact status the route returns. Read it
    from the route, not from a run.
  - Replace `if (status === 200) {asserts}` with `expect(status).toBe(200)` followed by
    the asserts.
- **Rule for a test that genuinely accepts several outcomes** (e.g. a race): it must use
  `expect.soft`-free explicit branching with a comment naming the reason. It stays in
  the baseline with a reason entry.
- **Guard landed (2026-12-10).** The baseline held 178 files and 1157 assertions when it landed (after the destination mirrors were deleted in #5093). The batch PRs (#5098, #5099, #5100 and the integration batch) took it to 1 file / 1 assertion: `test/middlewares/rate-limit.test.ts`, a genuine 200/429 race kept with a `reason`. The
  guard scans whole files (multi-line calls count) and counts `expect([<statuses>]).toContain(<any>)`,
  `toContain(<x>.status)`, `[<statuses>].includes(<x>.status)` and `if (<x>.status === 2xx)`. A count that FELL fails the guard, like a
  rise: run `pnpm check:permissive-status-asserts --update` in the same PR (it only
  shrinks and keeps `reason` entries). A genuine multi-outcome test is added to the
  baseline by hand with a `reason`. It also runs in pre-commit when an api test file or
  the baseline is staged.

### T-4.6 Remove pointless `clean()` calls

- Some K files call `testDb.clean()` in `beforeEach` while every test creates
  uniquely-named rows. That is ~1.1 s per test (measured band, report 01).
- For each file whose tests use only unique ids/slugs (`randomUUID`, `Date.now`
  suffixes) and assert nothing global (no counts over a whole table), move `clean()` to
  `beforeAll`/`afterAll`.
- List the candidates with the T-0.1 report: tests in the 800-1500 ms band, grouped by
  file.
- **This is about time, not coverage.** No test is deleted, so the ledger records
  "M (clean moved)" with n/a mutation.

### T-4.7 Update suite wiring and re-measure

- Update `integration-suite.ts` comments and any frozen counts.
- Shrink the exclusion list if anything became obsolete.
- Re-measure the 4 api shards over 5 runs and post the result.

## Acceptance criteria

- **AC-F4-1.** The classification CSV and per-class counts are posted. Every one of the
  178 files has a class.
- **AC-F4-2.** No file under `apps/api/test/integration/` is DB-free, except the
  `security/**` files kept for nightly, each listed with a reason. Verify by rerunning
  the T-4.1 script and getting 0 D/M outside the allowlist.
- **AC-F4-3.** `http-contract.table.test.ts` exists with exact asserts, and the T-4.2
  mutation fails it.
- **AC-F4-4.** `check-permissive-status-asserts` runs in CI, its baseline only shrinks,
  and a mutation (adding one `toContain(res.status)`) fails it. The baseline total is
  ≤ 50% of the T-4.1 count at phase close.
- **AC-F4-5.** The slowest api integration leg median (5 runs) is lower than the F0/F1
  baseline by at least the moved files' measured share. Record it.
- **AC-F4-6.** api unit shard medians grow by less than what integration lost.
- **AC-F4-7.** The ledger is complete. Coverage on demand for `apps/api` stays within G-11.

## Risks and mitigations

- **R-F4-1. A "DB-free" file reaches the DB through a helper the regex missed.**
  - Mitigation: a moved file runs alone in the unit config, where no DB is set, so it
    fails loudly instead of passing.
- **R-F4-2. Strict asserts reveal real bugs**: the route returns 500 where 404 is the
  contract.
  - Mitigation: fix the route in its own PR, under the error contract, with a regression
    test. Never encode the 500.
- **R-F4-3. Collisions with feature PRs in the same dirs.**
  - Mitigation: one directory per PR; rebase before merge.

## Rollback

Restore files from git. The guard can be relaxed by restoring the baseline JSON.

## Local-resource impact

Positive. Fewer files in the serial integration suite. The moved files run in the
capped unit pool.

## Staging-mergeability

Each PR is a directory batch, green on its own.

## PR plan

1. `[HOS-<F4>] test(api): add the exact-status http contract table` (T-4.2, with classification posted from T-4.1)
2. `[HOS-<F4>] test(api): drop DB-free post mirror tests from the integration suite` (T-4.3, post)
3. `[HOS-<F4>] test(api): drop DB-free event mirror tests` (T-4.3, event)
4. `[HOS-<F4>] test(api): drop DB-free destination mirror tests` (T-4.3, destination)
5. `[HOS-<F4>] test(api): move behavioural DB-free tests to the unit suite` (T-4.4)
6. `[HOS-<F4>] ci(guards): ratchet permissive status assertions` (T-4.5 guard), then N batch PRs `test(api): strict status asserts in <dir>`
7. `[HOS-<F4>] test(api): clean the integration DB once per file where tests are isolated by id` (T-4.6)
8. `[HOS-<F4>] test(api): update integration suite wiring` (T-4.7). The last PR carries `Closes HOS-<F4>`.

## Tasks

| ID | Title | Est. | Deps |
|---|---|---|---|
| T-4.1 | Classify the 178 DB-free candidates (D/M/K/T) | M | T-0.1 |
| T-4.2 | http-contract table test | M | T-4.1 |
| T-4.3 | Delete post/event/destination mirrors | M | T-4.2 |
| T-4.4 | Move behavioural DB-free files to unit | M | T-4.1 |
| T-4.5 | Strict status asserts + ratchet guard | L | T-4.1 |
| T-4.6 | Move `clean()` to per-file where safe | M | T-0.1 |
| T-4.7 | Suite wiring + re-measure | S | T-4.3, T-4.4 |

### Verification (targeted only)

| Task | Command |
|---|---|
| T-4.2 | `pnpm --filter hospeda-api exec vitest run test/routes/http-contract.table.test.ts` |
| T-4.3/4 | each moved file: `pnpm --filter hospeda-api exec vitest run <file>`; the integration suite runs in CI |
| T-4.5 | `pnpm check:permissive-status-asserts`; `pnpm exec vitest run --config scripts/vitest.config.ts __tests__/check-permissive-status-asserts.test.ts` |
| T-4.6 | each touched file alone with `vitest.config.integration.ts` and a namespaced DB (`HOSPEDA_TEST_DATABASE_NAME=hospeda_it_f4_<you>` until F5) |

**Definition of done for every task:** its AC rows are met and its ledger rows are filled.

## Measurements (fill during implementation)

| Metric | Before | After |
|---|---|---|
| api integration files | 528 | 399 (`*.test.ts` under `apps/api/test/integration`, staging `efdeb344b3`) |
| D / M / K / T counts | 538 files: n/a | D 135 / M 19 / K 378 / T 6 (T-4.1, see below) |
| api integration leg medians (4) | 1211 / 1479 / 1346 / 1047 s | 911 / 756 / 1038 / 1171 s |
| Slowest api integration leg, median of per-run max | 1520 s | 1171 s (−349 s, −23%) |
| Sum of the 4 api integration leg medians | 5083 s | 3876 s (−1207 s) |
| Unit shard medians (`Unit Tests (shard N/5)`, all packages) | 1052 / 1103 / 1096 / ~1082 / 1084 s | 1401 / 1228 / 1133 / 1250 / 1122 s |
| Permissive assert baseline total | 208 files / 1207 asserts (first baseline, `96ccc98653`) | 1 file / 1 assert (`middlewares/rate-limit.test.ts`, a documented 200/429 race) |

### T-4.7 measurement (2026-12-11)

Method: `ci.yml` push runs on `staging`, every leg uncached (≥ 120 s) and all four api
integration legs successful. `workflow_dispatch` reruns on the same SHA are turbo-cached
and were not used.

- **Before** (5 runs ahead of the first F4 merge): 48457782659, 48407247250, 48404729524,
  48375109613, 48353044291. One unit shard 4 value was missing, hence the `~`.
- **After** (5 runs after #5102, the last F4 code PR): 48737812407 (`efdeb344b3`),
  48734413911 (`69a5f333e7`), 48716014211 (`e228cbe613`), 48623269705 (`3104635785`),
  48616939433 (`88b8d654bd`).

**AC-F4-5: met.** The slowest-leg median fell from 1520 s to 1171 s.

**AC-F4-6: met, with a caveat.** The unit shards grew by 717 s in total (sum of
the shard medians, 5417 → 6134 s) and by 298 s on the slowest shard. Integration lost
1207 s in total (same measure) and 349 s on its slowest leg. F4 moved only 19 behavioural files into the
unit config, so most of that growth comes from other work merged into `staging` during the
same two days, plus runner noise. These numbers cannot separate the two.

**Consequence for the CI wall clock.** The unit shards are now the critical path: their
slowest median, 1401 s, is above the slowest integration leg, 1171 s. The run's long pole
dropped from about 1520 s to about 1400 s, not to 1171 s. Further integration savings
will not shorten CI until the unit shards shrink or are rebalanced.

**AC-F4-7: met.** The ledger is complete: every row has a PR. The on-demand coverage run
[48862401068](https://github.com/qazuor/hospeda/actions/runs/48862401068) on `staging`
`e85fe18a7d` passed, and `apps/api` lines went from **77.12%** (F0 baseline, run
47762261432) to **80.53%** (+3.41). Deleting mirrors removed duplicate coverage, not
unique coverage, and the files moved into the unit config still count.

That run took six fixes to go green. Each earlier attempt failed for a reason the slower
coverage path exposed, and none of the failures came from F4's deletions:

| PR | Fix |
|---|---|
| #5126 | Flag order (`--coverage` first). Guarded by predicate (d) of `check-vitest-shard-env`. |
| #5127 | Unit job cap raised to 50 min on the coverage path; a jsdom reload timer that leaked past teardown. |
| #5130 | A cold lazy import in `mi-cuenta-complementos`. |
| #5131 | The PhotoSection input-ready race. |
| #5136 | An explicit 120 s cap on the CPU-bound QR decode tests. |

**Outside F4: one package fails G-11.** `packages/media` fell from 95.44% to 94.30%
(−1.14 pt), past the 0.5 pt band. No media test was deleted since F0
(`7b86736f50..e85fe18a7d`). About 1.4k lines of new source landed instead:
HOS-2033 (MP4 video upload) and `c2f266a14c` (Cloudinary credit usage). The floor still
holds, because the Coverage Threshold job passed. This does not block F4, but it does block
AC-G3 at the end of the epic unless media coverage recovers. The other 16 packages are
within 0.5 pt of their baseline or above it.

### T-4.1 classification (2026-12-09, PR 1)

Classifier: one-off script, pasted collapsed in the PR description, not committed.
It walked 538 files under `apps/api/test/integration` (the 528 above has since grown by 10).
Class `R` (DB-free, hits the real app, no data mock, has non-permissive asserts) was
resolved by reading each of the 24 files: 12 D, 7 M, 5 T. After review, `health/health` moved from M to K and `event/admin-search-filters` from D to M, hence the counts below.

| Class | Files |
|---|---|
| D (delete) | 135 |
| M (move) | 19 |
| K (keep) | 378 |
| T (table) | 6 |
| Total | 538 |

Findings that change how to read the list:

- **Most post/event/destination mirrors never reached a route.** They call `app.request()`
  with no `user-agent`, so the request stops at the header gate with
  `400 MISSING_REQUIRED_HEADER`. Their permissive lists (`[200, 400]`, `[400, 404]`) all
  contain 400, and even the exact `toBe(400)` ones pass for that reason. With a
  user-agent, `POST|PUT|DELETE` on `/api/v1/public/{posts,events,destinations}` answer
  `404 NOT_FOUND` (the public tier has no write routes), and `/events/category/:category`
  is `404` too.
- **Disagreement with this doc's special cases:** `conversation-guest-idor.integration.test.ts`
  is listed above as K because it reads DB env, but it sets a fake URL and mocks
  `@repo/db`, so it is classified M.
- **`security/**` stays in place** whatever its class (nightly). `security/csrf.test.ts` and
  `security/soft-delete-access.test.ts` are M by content but do not move.
- `event/admin-search-filters.test.ts` is M after review (see its line in the list). Other `*/admin-search-filters.test.ts` D files mock the data layer with `if 2xx` bodies in the same style; check each for real param-parsing asserts before deleting it.
- Open questions settled: `post/draft-cache-leak`, `post/list`, `post/middleware-stack` and `post/performance-rate-limit` are K for a real reason. The first two import `getDb`/`posts` and `createTestUser`; the last two only use `testDb` for lifecycle, but they assert an exact 200 on the post list, which needs the database. `health/health` is K (see its line).

K rows by directory (57 directories, `health` added by the review): health 1, billing-subscription 80, listing-publication 57, partner-application 18, webhooks 16, accommodation 15, ai 15, auth 15, billing-refund 13, billing-addon 10, plan-publication 10, billing-permanent-grant 9, (root) 6, destination 6, partner-presence 6, trial 6, account-closure 5, attraction 5, billing-promo 5, event-location 5, event-organizer 5, billing-plan-migration 4, billing-reconciliation 4, comments 4, post 4, conversation 3, integration-machine 3, listing-featured 3, listing-translations 3, partner-billing-setup 3, sponsorship 3, billing-addon-product 2, billing-price 2, cron 2, listing-photos 2, outbox 2, owner-promotion 2, reviews 2, social 2, super-admin 2, whatsapp 2, accommodation-reviews 1, addon-catalog 1, amenity 1, billing-deadlines 1, calendar-export 1, destination-reviews 1, event 1, experience 1, feature 1, listing-location 1, user 1, utils 1, venue 1, venue-reviews 1, vertical-deadlines 1, whats-new 1.

The http-contract table (`apps/api/test/routes/http-contract.table.test.ts`, 119 rows)
covers the D and T files of post, event and destination. The mapping below is what the
T-4.3 deletion PRs cite. `none:` means no deterministic contract exists without a DB: the
case answers 500 through the unit db mock, and a 500 is never encoded.

<details>
<summary>Non-K files: file, class, reason, table rows (post/event/destination)</summary>

```text
accommodation-reviews/admin-search-filters.test.ts D DB-free; 4 permissive status assert(s), 4 `if 2xx` guard(s), 0 exact. Mocks the data layer.
accommodation-reviews/create.test.ts D DB-free; 1 permissive status assert(s), 0 `if 2xx` guard(s), 0 exact.
accommodation-reviews/list.test.ts D DB-free; 1 permissive status assert(s), 0 `if 2xx` guard(s), 0 exact.
accommodation/admin-search-filters.test.ts D DB-free; 5 permissive status assert(s), 4 `if 2xx` guard(s), 0 exact. Mocks the data layer.
ai/chat-owner-metered.test.ts M DB-free; 12 exact status assert(s), 41 other asserts. Mocks the data layer.
ai/chat-route.test.ts M DB-free; 30 exact status assert(s), 112 other asserts. Mocks the data layer.
ai/quota-enforcement.test.ts M Only reads source files (no app, no DB); behavioural guard, moves.
ai/translate-proper-name-prompt.test.ts M DB-free; 0 exact status assert(s), 6 other asserts. Mocks the data layer.
app.test.ts M Exact status and code asserts on /, /health/live and the header gates; DB-free; behaviour worth keeping.
attraction/get-by-id.test.ts D DB-free; 2 permissive status assert(s), 1 `if 2xx` guard(s), 0 exact.
attraction/get-by-slug.test.ts D DB-free; 3 permissive status assert(s), 1 `if 2xx` guard(s), 0 exact.
billing-routes.test.ts M Already an exact table (404 retired routes, 401 anonymous); DB-free; moves as is.
conversation-guest-idor.integration.test.ts M Sets a fake DB URL and mocks `@repo/db`, so it never reaches Postgres. The phase doc lists it as K (reads DB env); the classifier says M. Decision: M.
cross-cutting/lifecycle-admin-filter.test.ts D DB-free; 1 permissive status assert(s), 0 `if 2xx` guard(s), 0 exact. Mocks the data layer.
cross-cutting/lifecycle-public-endpoints.test.ts M DB-free; 11 exact status assert(s), 37 other asserts. Mocks the data layer.
destination-review/admin-list.test.ts M DB-free; 4 exact status assert(s), 9 other asserts. Mocks the data layer.
destination-reviews/create.test.ts D DB-free; 2 permissive status assert(s), 0 `if 2xx` guard(s), 0 exact.
destination-reviews/list.test.ts D DB-free; 1 permissive status assert(s), 0 `if 2xx` guard(s), 0 exact.
destination/accept-headers.test.ts D DB-free; 2 permissive status assert(s), 0 `if 2xx` guard(s), 0 exact. Table rows: destination-public-list-unsupported-accept.
destination/acceptance-scenarios.test.ts D Permissive statuses plus an `if (200)` block; chains two routes that need a DB. Table rows: none: the 200 / 404-by-id case needs a DB (through the unit db mock it answers 500, never encoded).
destination/auth-permissions.test.ts D DB-free; 2 permissive status assert(s), 0 `if 2xx` guard(s), 0 exact. Table rows: destination-admin-create-guest, destination-admin-update-guest, destination-public-create-not-mounted, destination-public-update-not-mounted.
destination/cache-headers.test.ts D DB-free; 2 permissive status assert(s), 0 `if 2xx` guard(s), 0 exact. Table rows: none: no M file asserts cache-control on public routes (middleware-stack and middleware-interactions assert only x-cache MISS/HIT); the original asserts are `if header` so they covered nothing either.
destination/content-negotiation.test.ts D DB-free; 2 permissive status assert(s), 0 `if 2xx` guard(s), 0 exact. Table rows: destination-public-list-unsupported-accept.
destination/create-invalid-payload.test.ts D DB-free; 3 permissive status assert(s), 0 `if 2xx` guard(s), 0 exact. Table rows: destination-admin-create-empty-body-with-perm, destination-admin-create-name-too-short-with-perm, destination-public-create-not-mounted. Summary-too-short case: none (not isolated: the 400 body also reports other missing fields).
destination/create-max-lengths.test.ts D DB-free; 4 permissive status assert(s), 0 `if 2xx` guard(s), 0 exact. Table rows: destination-admin-create-name-too-long-with-perm (name > 100). Summary > 200 and description > 2000: none. The create schema does not reject them (a body with those lengths and a valid destinationType passes validation and reaches the service), contrary to what the mirror claims. Boundary acceptance: none, needs a DB.
destination/create-wrong-content-type.test.ts D DB-free; 1 permissive status assert(s), 0 `if 2xx` guard(s), 0 exact. Table rows: destination-admin-create-wrong-content-type-guest, destination-admin-create-wrong-content-type-without-perm (the transport-header gate is global, so one route pins it for every entity; error-contract.md step 0).
destination/create.test.ts D DB-free; 1 permissive status assert(s), 0 `if 2xx` guard(s), 0 exact. Table rows: destination-admin-create-empty-body-with-perm, destination-admin-create-guest, destination-admin-create-without-perm, destination-public-create-not-mounted.
destination/delete-restore-success.test.ts D DB-free; 2 permissive status assert(s), 2 `if 2xx` guard(s), 0 exact. Table rows: destination-public-delete-not-mounted, destination-public-restore-not-mounted, destination-admin-delete-guest, destination-admin-delete-without-perm, destination-admin-restore-guest.
destination/etag-conditional-requests.test.ts D Permissive statuses; the 304 branch only runs on 200, which needs a DB. Table rows: none: no file asserts etag / If-None-Match (the old 304 branch only ran on a 200, which needs a DB). If the contract matters it needs its own test.
destination/filters.test.ts D DB-free; 3 permissive status assert(s), 0 `if 2xx` guard(s), 0 exact. Table rows: none: the 200 / 404-by-id case needs a DB (through the unit db mock it answers 500, never encoded).
destination/get-accommodations.test.ts D DB-free; 1 permissive status assert(s), 0 `if 2xx` guard(s), 0 exact. Table rows: none: the 200 / 404-by-id case needs a DB (through the unit db mock it answers 500, never encoded).
destination/get-by-id-success.test.ts D DB-free; 1 permissive status assert(s), 1 `if 2xx` guard(s), 0 exact. Table rows: none: the 200 / 404-by-id case needs a DB (through the unit db mock it answers 500, never encoded).
destination/get-by-id.test.ts D DB-free; 1 permissive status assert(s), 0 `if 2xx` guard(s), 0 exact. Table rows: destination-public-get-invalid-uuid.
destination/get-by-slug-success.test.ts D DB-free; 1 permissive status assert(s), 1 `if 2xx` guard(s), 0 exact. Table rows: none: the 200 / 404-by-id case needs a DB (through the unit db mock it answers 500, never encoded).
destination/get-by-slug.test.ts D DB-free; 1 permissive status assert(s), 0 `if 2xx` guard(s), 0 exact. Table rows: none: the 200 / 404-by-id case needs a DB (through the unit db mock it answers 500, never encoded).
destination/get-stats-schema.test.ts D DB-free; 1 permissive status assert(s), 1 `if 2xx` guard(s), 0 exact. Table rows: none: the 200 / 404-by-id case needs a DB (through the unit db mock it answers 500, never encoded).
destination/get-stats.test.ts D DB-free; 1 permissive status assert(s), 0 `if 2xx` guard(s), 0 exact. Table rows: none: the 200 / 404-by-id case needs a DB (through the unit db mock it answers 500, never encoded).
destination/get-summary-schema.test.ts D DB-free; 1 permissive status assert(s), 1 `if 2xx` guard(s), 0 exact. Table rows: none: the 200 / 404-by-id case needs a DB (through the unit db mock it answers 500, never encoded).
destination/get-summary.test.ts D DB-free; 1 permissive status assert(s), 0 `if 2xx` guard(s), 0 exact. Table rows: none: the 200 / 404-by-id case needs a DB (through the unit db mock it answers 500, never encoded).
destination/hard-delete.test.ts D DB-free; 1 permissive status assert(s), 0 `if 2xx` guard(s), 0 exact. Table rows: destination-public-hard-delete-not-mounted, destination-admin-hard-delete-guest, destination-admin-hard-delete-without-perm.
destination/headers-required.test.ts T One exact 400 (invalid uuid) plus one permissive list; both are table rows. Table rows: destination-public-get-invalid-uuid, destination-public-list-missing-user-agent.
destination/idempotency-delete-restore.test.ts D Permissive on routes that are not mounted on the public tier (really 404). Table rows: destination-public-delete-not-mounted, destination-public-restore-not-mounted.
destination/json-malformed.test.ts D DB-free; 2 permissive status assert(s), 0 `if 2xx` guard(s), 0 exact. Table rows: destination-admin-create-malformed-body-with-perm, destination-admin-create-malformed-body-guest, destination-admin-create-malformed-body-without-perm, destination-public-create-not-mounted, destination-public-update-not-mounted.
destination/not-found-cases.test.ts D DB-free; 6 permissive status assert(s), 0 `if 2xx` guard(s), 0 exact. Table rows: destination-public-delete-not-mounted, destination-public-restore-not-mounted, destination-public-hard-delete-not-mounted; existence 404 case: none: the 200 / 404-by-id case needs a DB (through the unit db mock it answers 500, never encoded).
destination/performance-rate-limit.test.ts D DB-free; 1 permissive status assert(s), 0 `if 2xx` guard(s), 0 exact. Table rows: none: the 200 / 404-by-id case needs a DB (through the unit db mock it answers 500, never encoded).
destination/restore.test.ts D DB-free; 1 permissive status assert(s), 0 `if 2xx` guard(s), 0 exact. Table rows: destination-public-restore-not-mounted, destination-admin-restore-guest.
destination/soft-delete.test.ts D DB-free; 1 permissive status assert(s), 0 `if 2xx` guard(s), 0 exact. Table rows: destination-public-delete-not-mounted, destination-admin-delete-guest, destination-admin-delete-without-perm.
destination/sorting-variants.test.ts D DB-free; 1 permissive status assert(s), 0 `if 2xx` guard(s), 0 exact. Table rows: none: 200 needs a DB; invalid value is destination-public-list-invalid-sort-order.
destination/update-invalid-payload.test.ts D DB-free; 2 permissive status assert(s), 0 `if 2xx` guard(s), 0 exact. Table rows: destination-admin-update-name-empty-with-perm (empty name), destination-public-update-not-mounted. Invalid slug case: none, a malformed slug passes the route schema and reaches the service (500 through the unit db mock).
destination/update-max-lengths.test.ts D DB-free; 2 permissive status assert(s), 0 `if 2xx` guard(s), 0 exact. Table rows: destination-admin-update-name-too-long-with-perm (name > 100). Boundary acceptance: none, needs a DB.
destination/update-wrong-content-type.test.ts D DB-free; 1 permissive status assert(s), 0 `if 2xx` guard(s), 0 exact. Table rows: destination-admin-create-wrong-content-type-guest, destination-admin-create-wrong-content-type-without-perm (the transport-header gate is global, so one route pins it for every entity; error-contract.md step 0).
destination/update.test.ts D DB-free; 1 permissive status assert(s), 0 `if 2xx` guard(s), 0 exact. Table rows: destination-admin-update-guest, destination-admin-update-without-perm, destination-public-update-not-mounted. Payload validation case (`slug: a`): none, it reaches the service (500 through the unit db mock).
destination/validation-errors.test.ts T Six exact 400s; 3 are real (get, stats, summary), 3 target unmounted routes (really 404). Table rows: destination-public-get-invalid-uuid, destination-public-stats-invalid-uuid, destination-public-summary-invalid-uuid, destination-public-delete-not-mounted, destination-public-restore-not-mounted, destination-public-hard-delete-not-mounted.
event-location/get-by-id.test.ts D DB-free; 2 permissive status assert(s), 1 `if 2xx` guard(s), 0 exact.
event-location/get-by-slug.test.ts D DB-free; 3 permissive status assert(s), 1 `if 2xx` guard(s), 0 exact.
event-organizer/get-by-id.test.ts D DB-free; 2 permissive status assert(s), 1 `if 2xx` guard(s), 0 exact.
event-organizer/get-by-slug.test.ts D DB-free; 3 permissive status assert(s), 1 `if 2xx` guard(s), 0 exact.
event/acceptance-scenarios.test.ts D Permissive statuses only. Table rows: none: the 200 / 404-by-id case needs a DB (through the unit db mock it answers 500, never encoded).
event/admin-search-filters.test.ts M Reclassified D to M. Classifier saw 3 permissive status asserts and 3 `if 2xx` guards, but the `if 200` bodies assert that the route parses startDateAfter/endDateBefore/startDateBefore into a Date for `EventService.adminList` (mocked), which is real behaviour no other file names. T-4.4 must tighten `[200, 400, 401, 403]` to the exact status and move it. Table rows: event-admin-list-guest (the 4xx guard only). The date-parsing behaviour has no table row: it stays as a moved test.
event/auth-permissions.test.ts D DB-free; 2 permissive status assert(s), 0 `if 2xx` guard(s), 0 exact. Table rows: event-admin-create-guest, event-admin-update-guest, event-public-create-not-mounted, event-public-update-not-mounted.
event/cache-headers-others.test.ts D DB-free; 2 permissive status assert(s), 0 `if 2xx` guard(s), 0 exact. Table rows: none: no M file asserts cache-control on public routes (middleware-stack and middleware-interactions assert only x-cache MISS/HIT); the original asserts are `if header` so they covered nothing either.
event/cache-headers.test.ts D DB-free; 1 permissive status assert(s), 0 `if 2xx` guard(s), 0 exact. Table rows: none: no M file asserts cache-control on public routes (middleware-stack and middleware-interactions assert only x-cache MISS/HIT); the original asserts are `if header` so they covered nothing either.
event/category-validation.test.ts T One exact 400 on /events/category/:category, a route that no longer exists (really 404). Table rows: none: /events/category/:category is not a route (really 404); POST category case: event-admin-create-guest, event-admin-create-without-perm, event-public-create-not-mounted.
event/content-negotiation-variants.test.ts D DB-free; 2 permissive status assert(s), 0 `if 2xx` guard(s), 0 exact. Table rows: event-public-list-unsupported-accept.
event/content-negotiation.test.ts D DB-free; 2 permissive status assert(s), 0 `if 2xx` guard(s), 0 exact. Table rows: event-public-list-unsupported-accept.
event/create-wrong-content-type.test.ts D DB-free; 1 permissive status assert(s), 0 `if 2xx` guard(s), 0 exact. Table rows: destination-admin-create-wrong-content-type-guest, destination-admin-create-wrong-content-type-without-perm (the transport-header gate is global, so one route pins it for every entity; error-contract.md step 0).
event/create.test.ts D DB-free; 2 permissive status assert(s), 0 `if 2xx` guard(s), 0 exact. Table rows: event-admin-create-empty-body-with-perm, event-admin-create-guest, event-admin-create-without-perm, event-public-create-not-mounted. Wrong content-type case: pinned by destination-admin-create-wrong-content-type-guest and -without-perm (global header gate, error-contract.md step 0).
event/etag-conditional-requests.test.ts D Permissive statuses; the 304 branch only runs on 200, which needs a DB. Table rows: none: no file asserts etag / If-None-Match (the old 304 branch only ran on a 200, which needs a DB). If the contract matters it needs its own test.
event/filters-combinations.test.ts D DB-free; 2 permissive status assert(s), 0 `if 2xx` guard(s), 0 exact. Table rows: none: the 200 / 404-by-id case needs a DB (through the unit db mock it answers 500, never encoded).
event/filters.test.ts D DB-free; 3 permissive status assert(s), 0 `if 2xx` guard(s), 0 exact. Table rows: none: the 200 / 404-by-id case needs a DB (through the unit db mock it answers 500, never encoded).
event/get-by-author.test.ts D DB-free; 1 permissive status assert(s), 0 `if 2xx` guard(s), 0 exact. Table rows: none: the 200 / 404-by-id case needs a DB (through the unit db mock it answers 500, never encoded).
event/get-by-category.test.ts D DB-free; 1 permissive status assert(s), 0 `if 2xx` guard(s), 0 exact. Table rows: none: the 200 / 404-by-id case needs a DB (through the unit db mock it answers 500, never encoded).
event/get-by-id-success.test.ts D DB-free; 1 permissive status assert(s), 1 `if 2xx` guard(s), 0 exact. Table rows: none: the 200 / 404-by-id case needs a DB (through the unit db mock it answers 500, never encoded).
event/get-by-id.test.ts D DB-free; 1 permissive status assert(s), 0 `if 2xx` guard(s), 0 exact. Table rows: event-public-get-invalid-uuid.
event/get-by-location.test.ts D DB-free; 1 permissive status assert(s), 0 `if 2xx` guard(s), 0 exact. Table rows: none: the 200 / 404-by-id case needs a DB (through the unit db mock it answers 500, never encoded).
event/get-by-organizer.test.ts D DB-free; 1 permissive status assert(s), 0 `if 2xx` guard(s), 0 exact. Table rows: none: the 200 / 404-by-id case needs a DB (through the unit db mock it answers 500, never encoded).
event/get-by-slug-success.test.ts D DB-free; 1 permissive status assert(s), 1 `if 2xx` guard(s), 0 exact. Table rows: none: the 200 / 404-by-id case needs a DB (through the unit db mock it answers 500, never encoded).
event/get-by-slug.test.ts D DB-free; 1 permissive status assert(s), 0 `if 2xx` guard(s), 0 exact. Table rows: none: the 200 / 404-by-id case needs a DB (through the unit db mock it answers 500, never encoded).
event/get-free.test.ts D DB-free; 1 permissive status assert(s), 0 `if 2xx` guard(s), 0 exact. Table rows: none: the 200 / 404-by-id case needs a DB (through the unit db mock it answers 500, never encoded).
event/get-summary.test.ts D DB-free; 1 permissive status assert(s), 0 `if 2xx` guard(s), 0 exact. Table rows: none: the 200 / 404-by-id case needs a DB (through the unit db mock it answers 500, never encoded).
event/get-upcoming.test.ts D DB-free; 1 permissive status assert(s), 0 `if 2xx` guard(s), 0 exact. Table rows: none: 200 needs a DB; the date-parameter cases are event-public-upcoming-unknown-from-date-param, event-public-upcoming-unknown-to-date-param (fromDate/toDate are unknown query parameters there).
event/hard-delete.test.ts D DB-free; 1 permissive status assert(s), 0 `if 2xx` guard(s), 0 exact. Table rows: event-public-hard-delete-not-mounted, event-admin-hard-delete-guest, event-admin-hard-delete-without-perm.
event/headers-required.test.ts T One exact 400 (invalid uuid) plus one permissive list; both are table rows. Table rows: event-public-get-invalid-uuid, event-public-list-missing-user-agent.
event/idempotency-delete-restore.test.ts D Permissive on routes that are not mounted on the public tier (really 404). Table rows: event-public-delete-not-mounted, event-public-restore-not-mounted.
event/json-malformed.test.ts D DB-free; 2 permissive status assert(s), 0 `if 2xx` guard(s), 0 exact. Table rows: event-admin-create-malformed-body-with-perm, event-admin-create-malformed-body-guest, event-admin-create-malformed-body-without-perm, event-public-create-not-mounted, event-public-update-not-mounted.
event/list-enhanced.test.ts D DB-free; 1 permissive status assert(s), 1 `if 2xx` guard(s), 0 exact. Table rows: none: the 200 / 404-by-id case needs a DB (through the unit db mock it answers 500, never encoded).
event/list-sorting-filters-combo.test.ts D DB-free; 1 permissive status assert(s), 1 `if 2xx` guard(s), 0 exact. Table rows: none: the 200 / 404-by-id case needs a DB (through the unit db mock it answers 500, never encoded).
event/not-found-cases.test.ts D DB-free; 2 permissive status assert(s), 0 `if 2xx` guard(s), 0 exact. Table rows: event-public-delete-not-mounted, event-public-restore-not-mounted, event-public-hard-delete-not-mounted; existence 404 case: none: the 200 / 404-by-id case needs a DB (through the unit db mock it answers 500, never encoded).
event/openapi-docs.test.ts D DB-free; 1 permissive status assert(s), 0 `if 2xx` guard(s), 0 exact. Table rows: none: /docs answers 302 in unit; covered by no contract row (not a status contract).
event/pagination-bounds.test.ts D DB-free; 1 permissive status assert(s), 0 `if 2xx` guard(s), 0 exact. Table rows: event-public-list-page-zero, event-public-list-page-size-too-high, event-public-list-page-size-negative.
event/performance-rate-limit.test.ts D DB-free; 1 permissive status assert(s), 0 `if 2xx` guard(s), 0 exact. Table rows: none: the 200 / 404-by-id case needs a DB (through the unit db mock it answers 500, never encoded).
event/restore.test.ts D DB-free; 1 permissive status assert(s), 0 `if 2xx` guard(s), 0 exact. Table rows: event-public-restore-not-mounted, event-admin-restore-guest, event-admin-restore-without-perm.
event/security-headers.test.ts D DB-free; 2 permissive status assert(s), 0 `if 2xx` guard(s), 0 exact. Table rows: none for the route; the global middleware is covered by the M file middleware-stack.test.ts (nosniff, SAMEORIGIN, x-xss-protection, referrer-policy).
event/soft-delete.test.ts D DB-free; 1 permissive status assert(s), 0 `if 2xx` guard(s), 0 exact. Table rows: event-public-delete-not-mounted, event-admin-delete-guest, event-admin-delete-without-perm.
event/sorting-variants.test.ts D DB-free; 2 permissive status assert(s), 0 `if 2xx` guard(s), 0 exact. Table rows: none: 200 needs a DB; invalid value is event-public-list-invalid-sort-order.
event/upcoming-invalid-dates.test.ts D DB-free; 2 permissive status assert(s), 0 `if 2xx` guard(s), 0 exact. Table rows: event-public-upcoming-unknown-from-date-param, event-public-upcoming-unknown-to-date-param (note: fromDate/toDate are unknown query parameters on /events/upcoming, so the 400 is "Unknown query parameters", not a date check).
event/update-wrong-content-type.test.ts D DB-free; 1 permissive status assert(s), 0 `if 2xx` guard(s), 0 exact. Table rows: destination-admin-create-wrong-content-type-guest, destination-admin-create-wrong-content-type-without-perm (the transport-header gate is global, so one route pins it for every entity; error-contract.md step 0).
event/update.test.ts D DB-free; 2 permissive status assert(s), 0 `if 2xx` guard(s), 0 exact. Table rows: event-admin-update-invalid-uuid-with-perm, event-admin-update-name-not-a-string-with-perm, event-admin-update-guest, event-admin-update-without-perm, event-public-update-not-mounted.
event/validation-errors.test.ts T Two exact 400s (list sortOrder, get uuid) plus one permissive update; table rows. Table rows: event-public-list-invalid-sort-order, event-public-get-invalid-uuid, event-admin-update-name-not-a-string-with-perm, event-public-update-not-mounted.
health/health.test.ts K Reclassified M to K. `GET /health/db` runs `SELECT 1` through `getDb()` (src/routes/health/db-health.ts) and the test accepts 200|503, so it needs Postgres. The `/health`, `/health/live` and `/health/ready` cases do not; split them out in T-4.4 if wanted (the file is not in the non-K movers otherwise).
middleware-interactions.test.ts M Exact CORS, cache, compression, security-header and request-id behaviour; DB-free.
middleware-rate-limit.test.ts M Exact 429 and ratelimit headers on the real app; DB-free.
middleware-stack.test.ts M Exact middleware-order and header asserts; DB-free.
owner-promotion/admin-crud.test.ts D DB-free; 16 permissive status assert(s), 0 `if 2xx` guard(s), 0 exact.
owner-promotion/admin-list.test.ts M DB-free; 4 exact status assert(s), 9 other asserts. Mocks the data layer.
post-sponsor/admin-crud.test.ts D DB-free; 18 permissive status assert(s), 0 `if 2xx` guard(s), 0 exact.
post/cache-headers-others.test.ts D DB-free; 1 permissive status assert(s), 0 `if 2xx` guard(s), 0 exact. Table rows: none: no M file asserts cache-control on public routes (middleware-stack and middleware-interactions assert only x-cache MISS/HIT); the original asserts are `if header` so they covered nothing either.
post/cache-headers.test.ts D DB-free; 1 permissive status assert(s), 0 `if 2xx` guard(s), 0 exact. Table rows: none: no M file asserts cache-control on public routes (middleware-stack and middleware-interactions assert only x-cache MISS/HIT); the original asserts are `if header` so they covered nothing either.
post/category-validation.test.ts D DB-free; 1 permissive status assert(s), 0 `if 2xx` guard(s), 0 exact. Claims POST /posts rejects an invalid category; the public route is not mounted (really 404), the real check is on the admin create. Table rows: post-admin-create-invalid-category-with-perm, post-public-create-not-mounted.
post/content-negotiation-variants.test.ts D DB-free; 2 permissive status assert(s), 0 `if 2xx` guard(s), 0 exact. Table rows: post-public-list-unsupported-accept.
post/content-negotiation.test.ts D DB-free; 2 permissive status assert(s), 1 `if 2xx` guard(s), 0 exact. Table rows: post-public-list-unsupported-accept.
post/create-validation-fields.test.ts D DB-free; 1 permissive status assert(s), 0 `if 2xx` guard(s), 0 exact. Table rows: post-admin-create-title-too-short-with-perm (title min length, authorized actor). Public path: post-public-create-not-mounted.
post/create-variants.test.ts D DB-free; 2 permissive status assert(s), 0 `if 2xx` guard(s), 0 exact. Table rows: none: claims a successful create (200), which needs a DB. Invalid shapes are post-admin-create-empty-body-with-perm.
post/create-wrong-content-type.test.ts D DB-free; 1 permissive status assert(s), 0 `if 2xx` guard(s), 0 exact. Table rows: destination-admin-create-wrong-content-type-guest, destination-admin-create-wrong-content-type-without-perm (the transport-header gate is global, so one route pins it for every entity; error-contract.md step 0).
post/create.test.ts D DB-free; 1 permissive status assert(s), 0 `if 2xx` guard(s), 0 exact. Table rows: post-admin-create-empty-body-with-perm, post-admin-create-guest, post-admin-create-without-perm, post-public-create-not-mounted. Success case: none, needs a DB.
post/etag-conditional-requests.test.ts D DB-free; 1 permissive status assert(s), 0 `if 2xx` guard(s), 0 exact. Table rows: none: no file asserts etag / If-None-Match (the old 304 branch only ran on a 200, which needs a DB). If the contract matters it needs its own test.
post/filters-combinations.test.ts D DB-free; 3 permissive status assert(s), 0 `if 2xx` guard(s), 0 exact. Table rows: none: the 200 / 404-by-id case needs a DB (through the unit db mock it answers 500, never encoded).
post/get-by-category.test.ts D DB-free; 1 permissive status assert(s), 0 `if 2xx` guard(s), 0 exact. Table rows: none: the 200 / 404-by-id case needs a DB (through the unit db mock it answers 500, never encoded).
post/get-by-id-success.test.ts D DB-free; 1 permissive status assert(s), 1 `if 2xx` guard(s), 0 exact. Table rows: none: the 200 / 404-by-id case needs a DB (through the unit db mock it answers 500, never encoded).
post/get-by-id.test.ts D DB-free; 1 permissive status assert(s), 0 `if 2xx` guard(s), 0 exact. Table rows: post-public-get-invalid-uuid.
post/get-by-related-accommodation-filters-combo.test.ts D DB-free; 1 permissive status assert(s), 0 `if 2xx` guard(s), 0 exact. Table rows: none: the 200 / 404-by-id case needs a DB (through the unit db mock it answers 500, never encoded).
post/get-by-related-accommodation.test.ts D DB-free; 1 permissive status assert(s), 0 `if 2xx` guard(s), 0 exact. Table rows: none: the 200 / 404-by-id case needs a DB (through the unit db mock it answers 500, never encoded).
post/get-by-related-destination-filters-combo.test.ts D DB-free; 1 permissive status assert(s), 0 `if 2xx` guard(s), 0 exact. Table rows: none: the 200 / 404-by-id case needs a DB (through the unit db mock it answers 500, never encoded).
post/get-by-related-destination.test.ts D DB-free; 1 permissive status assert(s), 0 `if 2xx` guard(s), 0 exact. Table rows: none: the 200 / 404-by-id case needs a DB (through the unit db mock it answers 500, never encoded).
post/get-by-related-event-filters-combo.test.ts D DB-free; 1 permissive status assert(s), 0 `if 2xx` guard(s), 0 exact. Table rows: none: the 200 / 404-by-id case needs a DB (through the unit db mock it answers 500, never encoded).
post/get-by-related-event.test.ts D DB-free; 1 permissive status assert(s), 0 `if 2xx` guard(s), 0 exact. Table rows: none: the 200 / 404-by-id case needs a DB (through the unit db mock it answers 500, never encoded).
post/get-by-slug-success.test.ts D DB-free; 1 permissive status assert(s), 1 `if 2xx` guard(s), 0 exact. Table rows: none: the 200 / 404-by-id case needs a DB (through the unit db mock it answers 500, never encoded).
post/get-by-slug.test.ts D DB-free; 1 permissive status assert(s), 0 `if 2xx` guard(s), 0 exact. Table rows: none: the 200 / 404-by-id case needs a DB (through the unit db mock it answers 500, never encoded).
post/get-featured.test.ts D DB-free; 1 permissive status assert(s), 0 `if 2xx` guard(s), 0 exact. Table rows: none: the 200 / 404-by-id case needs a DB (through the unit db mock it answers 500, never encoded).
post/get-news.test.ts D DB-free; 1 permissive status assert(s), 0 `if 2xx` guard(s), 0 exact. Table rows: none: the 200 / 404-by-id case needs a DB (through the unit db mock it answers 500, never encoded).
post/get-stats.test.ts D DB-free; 1 permissive status assert(s), 0 `if 2xx` guard(s), 0 exact. Table rows: none: the 200 / 404-by-id case needs a DB (through the unit db mock it answers 500, never encoded).
post/get-summary.test.ts D DB-free; 1 permissive status assert(s), 0 `if 2xx` guard(s), 0 exact. Table rows: none: the 200 / 404-by-id case needs a DB (through the unit db mock it answers 500, never encoded).
post/hard-delete.test.ts D DB-free; 1 permissive status assert(s), 0 `if 2xx` guard(s), 0 exact. Table rows: post-public-hard-delete-not-mounted, post-admin-hard-delete-guest, post-admin-hard-delete-without-perm.
post/headers-required.test.ts D Only asserts x-request-id; already covered by middleware-interactions (request id consistency). Table rows: none: x-request-id is asserted by the M file middleware-interactions.test.ts.
post/idempotency-delete-restore.test.ts D Permissive on routes that are not mounted on the public tier (really 404). Table rows: post-public-delete-not-mounted, post-public-restore-not-mounted.
post/json-malformed.test.ts D DB-free; 1 permissive status assert(s), 0 `if 2xx` guard(s), 0 exact. Table rows: post-admin-create-malformed-body-with-perm, post-admin-create-malformed-body-guest, post-admin-create-malformed-body-without-perm, post-public-create-not-mounted.
post/like-unlike-sequence.test.ts D Permissive; like and unlike are not mounted on the public tier (really 404). Table rows: post-public-like-not-mounted, post-public-unlike-not-mounted.
post/like.test.ts D DB-free; 1 permissive status assert(s), 0 `if 2xx` guard(s), 0 exact. Table rows: post-public-like-not-mounted.
post/list-enhanced.test.ts D DB-free; 2 permissive status assert(s), 1 `if 2xx` guard(s), 0 exact. Table rows: none: the 200 / 404-by-id case needs a DB (through the unit db mock it answers 500, never encoded).
post/list-sorting-filters-combo.test.ts D DB-free; 1 permissive status assert(s), 0 `if 2xx` guard(s), 0 exact. Table rows: none: the 200 / 404-by-id case needs a DB (through the unit db mock it answers 500, never encoded).
post/media-validation.test.ts D DB-free; 2 permissive status assert(s), 0 `if 2xx` guard(s), 0 exact. Table rows: post-admin-create-invalid-featured-image-with-perm, post-admin-update-invalid-media-with-perm.
post/middleware-interactions.test.ts D Only asserts x-request-id; duplicate of middleware-interactions.test.ts. Table rows: none: x-request-id is asserted by the M file middleware-interactions.test.ts.
post/news-featured-dates.test.ts D DB-free; 2 permissive status assert(s), 0 `if 2xx` guard(s), 0 exact. Table rows: none: fromDate/toDate are not supported query parameters (400 Unknown query parameters); no 200 contract without a DB.
post/not-found-cases.test.ts D DB-free; 2 permissive status assert(s), 0 `if 2xx` guard(s), 0 exact. Table rows: post-public-delete-not-mounted, post-public-restore-not-mounted, post-public-hard-delete-not-mounted; existence 404 case: none: the 200 / 404-by-id case needs a DB (through the unit db mock it answers 500, never encoded).
post/openapi-docs.test.ts D DB-free; 1 permissive status assert(s), 0 `if 2xx` guard(s), 0 exact. Table rows: none: /docs answers 302 in unit; covered by no contract row (not a status contract).
post/pagination-bounds.test.ts D DB-free; 2 permissive status assert(s), 0 `if 2xx` guard(s), 0 exact. Table rows: post-public-list-page-zero, post-public-list-page-size-too-high.
post/real-user-scenarios.test.ts D Permissive three-step walk; no exact claim. Table rows: post-public-like-not-mounted.
post/restore.test.ts D DB-free; 1 permissive status assert(s), 0 `if 2xx` guard(s), 0 exact. Table rows: post-public-restore-not-mounted, post-admin-restore-guest, post-admin-restore-without-perm.
post/security-headers.test.ts D Asserts nosniff and x-frame-options on the post list; the global middleware is covered by the M file middleware-stack.test.ts (Security Headers Integration), not per route. Table rows: none for the route.
post/soft-delete.test.ts D DB-free; 1 permissive status assert(s), 0 `if 2xx` guard(s), 0 exact. Table rows: post-public-delete-not-mounted, post-admin-delete-guest, post-admin-delete-without-perm.
post/unlike.test.ts D DB-free; 1 permissive status assert(s), 0 `if 2xx` guard(s), 0 exact. Table rows: post-public-unlike-not-mounted.
post/update-wrong-content-type.test.ts D DB-free; 1 permissive status assert(s), 0 `if 2xx` guard(s), 0 exact. Table rows: destination-admin-create-wrong-content-type-guest, destination-admin-create-wrong-content-type-without-perm (the transport-header gate is global, so one route pins it for every entity; error-contract.md step 0).
post/update.test.ts D DB-free; 1 permissive status assert(s), 0 `if 2xx` guard(s), 0 exact. Table rows: post-admin-update-title-not-a-string-with-perm, post-admin-update-guest, post-admin-update-without-perm, post-public-update-not-mounted. Success case: none, needs a DB.
post/validation-errors.test.ts T POST {} and PUT bad body; the claimed 400 passes only because the request has no user-agent (400 MISSING_REQUIRED_HEADER). Real public answer is 404; table rows pin it. Table rows: post-admin-create-empty-body-with-perm, post-admin-update-title-not-a-string-with-perm, post-public-create-not-mounted, post-public-update-not-mounted.
post/visibility-validation.test.ts D DB-free; 1 permissive status assert(s), 0 `if 2xx` guard(s), 0 exact. Table rows: post-public-featured-unknown-visibility-param (note: `visibility` is an unknown query parameter on /posts/featured, so the 400 is "Unknown query parameters", not a value check).
reviews/permission-boundaries.test.ts M DB-free; 1 exact status assert(s), 5 other asserts. Mocks the data layer.
security/csrf.test.ts M Own Hono app over the real origin middleware; DB-free. Stays under security/** (nightly), so it does not move.
security/soft-delete-access.test.ts M DB-free; 5 exact status assert(s), 15 other asserts. Mocks the data layer. Under security/**: stays for nightly.
sponsorship/admin-search-filters.test.ts M DB-free; 2 exact status assert(s), 18 other asserts. Mocks the data layer.
user/admin-search-filters.test.ts D DB-free; 7 permissive status assert(s), 7 `if 2xx` guard(s), 0 exact. Mocks the data layer.
venue-reviews/admin-list.test.ts M DB-free; 4 exact status assert(s), 7 other asserts. Mocks the data layer.
```

</details>

### T-4.4 moves

17 of the 19 M files moved from `apps/api/test/integration/` to the unit suite with `git mv`
(`security/csrf` and `security/soft-delete-access` stay for the nightly run). Each file was run
alone with `vitest.config.ts`. Paths are relative to `apps/api/test/`.

| Old path (`integration/`) | New path |
|---|---|
| `ai/chat-owner-metered.test.ts` | `routes/ai/chat-owner-metered.test.ts` |
| `ai/chat-route.test.ts` | `routes/ai/chat-route.test.ts` |
| `ai/quota-enforcement.test.ts` | `routes/ai/quota-enforcement.test.ts` |
| `ai/translate-proper-name-prompt.test.ts` | `routes/ai/translate-proper-name-prompt.test.ts` |
| `app.test.ts` | `routes/app.test.ts` |
| `billing-routes.test.ts` | `routes/billing-routes.test.ts` |
| `conversation-guest-idor.integration.test.ts` | `routes/conversations/conversation-guest-idor.integration.test.ts` |
| `cross-cutting/lifecycle-public-endpoints.test.ts` | `routes/cross-cutting/lifecycle-public-endpoints.test.ts` |
| `destination-review/admin-list.test.ts` | `routes/destination-reviews/admin-list.test.ts` |
| `event/admin-search-filters.test.ts` | `routes/event/admin/admin-search-filters.test.ts` |
| `middleware-interactions.test.ts` | `middlewares/middleware-interactions.test.ts` |
| `middleware-rate-limit.test.ts` | `middlewares/middleware-rate-limit.test.ts` |
| `middleware-stack.test.ts` | `middlewares/middleware-stack.test.ts` |
| `owner-promotion/admin-list.test.ts` | `routes/owner-promotion/admin-list.test.ts` |
| `reviews/permission-boundaries.test.ts` | `routes/reviews/permission-boundaries.test.ts` |
| `sponsorship/admin-search-filters.test.ts` | `routes/sponsorship/admin-search-filters.test.ts` |
| `venue-reviews/admin-list.test.ts` | `routes/venue-reviews/admin-list.test.ts` |

What the move needed beyond the path:

- The unit config resolves `@repo/service-core` and `@repo/service-core/types` to two copies of
  `ServiceError`, so a refusal thrown by a handler failed `instanceof` and became a 500. The two
  chat files now use the alignment mock already used in
  `routes/listing-translations/listing-translation-routes.test.ts`.
- The unit config's `@repo/db` entry does not re-export table objects, so the `@repo/db` mocks of
  `chat-route` and `lifecycle-public-endpoints` load the tables they need from the schema files.
- `event/admin-search-filters`: the admin actor lacked `ACCESS_PANEL_ADMIN` and `ACCESS_API_ADMIN`,
  so every request answered 403 and the `if (res.status === 200)` bodies never ran. The permissive
  `[200, 400, 401, 403]` lists are now exact: 200 for the three date-parsing cases, 400 for an
  invalid date, 401 for a request with a user-agent and no actor. The year check uses
  `getUTCFullYear` (it was timezone-dependent).
- `scripts/guards/venue-retired-word.json`: one exemption key moved path and the ledger
  fingerprint was regenerated.

## Deletion ledger

| Deleted / merged (path > test) | Category | Justification | Mutation check | PR |
|---|---|---|---|---|
| apps/api/test/integration/post/cache-headers-others.test.ts (all) | D | DB-free, permissive asserts that never reached the route (no user-agent) or need a DB for the 200 path; no deterministic contract without a DB. no M file asserts cache-control on public routes (middleware-stack and middleware-interactions assert only x-cache MISS/HIT); the original asserts are `if header` so they covered nothing either. | n/a (vacuous) | #5076 |
| apps/api/test/integration/post/cache-headers.test.ts (all) | D | DB-free, permissive asserts that never reached the route (no user-agent) or need a DB for the 200 path; no deterministic contract without a DB. no M file asserts cache-control on public routes (middleware-stack and middleware-interactions assert only x-cache MISS/HIT); the original asserts are `if header` so they covered nothing either. | n/a (vacuous) | #5076 |
| apps/api/test/integration/post/category-validation.test.ts (all) | D | DB-free, permissive asserts that never reached the route (no user-agent, 400 from the header gate); real status contract pinned exactly in http-contract.table.test.ts | post-admin-create-invalid-category-with-perm, post-public-create-not-mounted | #5076 |
| apps/api/test/integration/post/content-negotiation-variants.test.ts (all) | D | DB-free, permissive asserts that never reached the route (no user-agent, 400 from the header gate); real status contract pinned exactly in http-contract.table.test.ts | post-public-list-unsupported-accept | #5076 |
| apps/api/test/integration/post/content-negotiation.test.ts (all) | D | DB-free, permissive asserts that never reached the route (no user-agent, 400 from the header gate); real status contract pinned exactly in http-contract.table.test.ts | post-public-list-unsupported-accept | #5076 |
| apps/api/test/integration/post/create-validation-fields.test.ts (all) | D | DB-free, permissive asserts that never reached the route (no user-agent, 400 from the header gate); real status contract pinned exactly in http-contract.table.test.ts | post-admin-create-title-too-short-with-perm, post-public-create-not-mounted | #5076 |
| apps/api/test/integration/post/create-variants.test.ts (all) | D | DB-free, permissive asserts that never reached the route (no user-agent, 400 from the header gate); real status contract pinned exactly in http-contract.table.test.ts | post-admin-create-empty-body-with-perm | #5076 |
| apps/api/test/integration/post/create-wrong-content-type.test.ts (all) | D | DB-free, permissive asserts that never reached the route (no user-agent, 400 from the header gate); the transport-header gate answers 400 before auth/permission for every entity (error-contract.md step 0), pinned exactly in http-contract.table.test.ts | destination-admin-create-wrong-content-type-guest, destination-admin-create-wrong-content-type-without-perm | #5076 |
| apps/api/test/integration/post/create.test.ts (all) | D | DB-free, permissive asserts that never reached the route (no user-agent, 400 from the header gate); real status contract pinned exactly in http-contract.table.test.ts | post-admin-create-empty-body-with-perm, post-admin-create-guest, post-admin-create-without-perm, post-public-create-not-mounted | #5076 |
| apps/api/test/integration/post/etag-conditional-requests.test.ts (all) | D | DB-free, permissive asserts that never reached the route (no user-agent) or need a DB for the 200 path; no deterministic contract without a DB. no file asserts etag / If-None-Match (the old 304 branch only ran on a 200, which needs a DB). If the contract matters it needs its own test. | n/a (vacuous) | #5076 |
| apps/api/test/integration/post/filters-combinations.test.ts (all) | D | DB-free, permissive asserts that never reached the route (no user-agent) or need a DB for the 200 path; no deterministic contract without a DB. the 200 / 404-by-id case needs a DB (through the unit db mock it answers 500, never encoded). | n/a (vacuous) | #5076 |
| apps/api/test/integration/post/get-by-category.test.ts (all) | D | DB-free, permissive asserts that never reached the route (no user-agent) or need a DB for the 200 path; no deterministic contract without a DB. the 200 / 404-by-id case needs a DB (through the unit db mock it answers 500, never encoded). | n/a (vacuous) | #5076 |
| apps/api/test/integration/post/get-by-id-success.test.ts (all) | D | DB-free, permissive asserts that never reached the route (no user-agent) or need a DB for the 200 path; no deterministic contract without a DB. the 200 / 404-by-id case needs a DB (through the unit db mock it answers 500, never encoded). | n/a (vacuous) | #5076 |
| apps/api/test/integration/post/get-by-id.test.ts (all) | D | DB-free, permissive asserts that never reached the route (no user-agent, 400 from the header gate); real status contract pinned exactly in http-contract.table.test.ts | post-public-get-invalid-uuid | #5076 |
| apps/api/test/integration/post/get-by-related-accommodation-filters-combo.test.ts (all) | D | DB-free, permissive asserts that never reached the route (no user-agent) or need a DB for the 200 path; no deterministic contract without a DB. the 200 / 404-by-id case needs a DB (through the unit db mock it answers 500, never encoded). | n/a (vacuous) | #5076 |
| apps/api/test/integration/post/get-by-related-accommodation.test.ts (all) | D | DB-free, permissive asserts that never reached the route (no user-agent) or need a DB for the 200 path; no deterministic contract without a DB. the 200 / 404-by-id case needs a DB (through the unit db mock it answers 500, never encoded). | n/a (vacuous) | #5076 |
| apps/api/test/integration/post/get-by-related-destination-filters-combo.test.ts (all) | D | DB-free, permissive asserts that never reached the route (no user-agent) or need a DB for the 200 path; no deterministic contract without a DB. the 200 / 404-by-id case needs a DB (through the unit db mock it answers 500, never encoded). | n/a (vacuous) | #5076 |
| apps/api/test/integration/post/get-by-related-destination.test.ts (all) | D | DB-free, permissive asserts that never reached the route (no user-agent) or need a DB for the 200 path; no deterministic contract without a DB. the 200 / 404-by-id case needs a DB (through the unit db mock it answers 500, never encoded). | n/a (vacuous) | #5076 |
| apps/api/test/integration/post/get-by-related-event-filters-combo.test.ts (all) | D | DB-free, permissive asserts that never reached the route (no user-agent) or need a DB for the 200 path; no deterministic contract without a DB. the 200 / 404-by-id case needs a DB (through the unit db mock it answers 500, never encoded). | n/a (vacuous) | #5076 |
| apps/api/test/integration/post/get-by-related-event.test.ts (all) | D | DB-free, permissive asserts that never reached the route (no user-agent) or need a DB for the 200 path; no deterministic contract without a DB. the 200 / 404-by-id case needs a DB (through the unit db mock it answers 500, never encoded). | n/a (vacuous) | #5076 |
| apps/api/test/integration/post/get-by-slug-success.test.ts (all) | D | DB-free, permissive asserts that never reached the route (no user-agent) or need a DB for the 200 path; no deterministic contract without a DB. the 200 / 404-by-id case needs a DB (through the unit db mock it answers 500, never encoded). | n/a (vacuous) | #5076 |
| apps/api/test/integration/post/get-by-slug.test.ts (all) | D | DB-free, permissive asserts that never reached the route (no user-agent) or need a DB for the 200 path; no deterministic contract without a DB. the 200 / 404-by-id case needs a DB (through the unit db mock it answers 500, never encoded). | n/a (vacuous) | #5076 |
| apps/api/test/integration/post/get-featured.test.ts (all) | D | DB-free, permissive asserts that never reached the route (no user-agent) or need a DB for the 200 path; no deterministic contract without a DB. the 200 / 404-by-id case needs a DB (through the unit db mock it answers 500, never encoded). | n/a (vacuous) | #5076 |
| apps/api/test/integration/post/get-news.test.ts (all) | D | DB-free, permissive asserts that never reached the route (no user-agent) or need a DB for the 200 path; no deterministic contract without a DB. the 200 / 404-by-id case needs a DB (through the unit db mock it answers 500, never encoded). | n/a (vacuous) | #5076 |
| apps/api/test/integration/post/get-stats.test.ts (all) | D | DB-free, permissive asserts that never reached the route (no user-agent) or need a DB for the 200 path; no deterministic contract without a DB. the 200 / 404-by-id case needs a DB (through the unit db mock it answers 500, never encoded). | n/a (vacuous) | #5076 |
| apps/api/test/integration/post/get-summary.test.ts (all) | D | DB-free, permissive asserts that never reached the route (no user-agent) or need a DB for the 200 path; no deterministic contract without a DB. the 200 / 404-by-id case needs a DB (through the unit db mock it answers 500, never encoded). | n/a (vacuous) | #5076 |
| apps/api/test/integration/post/hard-delete.test.ts (all) | D | DB-free, permissive asserts that never reached the route (no user-agent, 400 from the header gate); real status contract pinned exactly in http-contract.table.test.ts | post-public-hard-delete-not-mounted, post-admin-hard-delete-guest, post-admin-hard-delete-without-perm | #5076 |
| apps/api/test/integration/post/headers-required.test.ts (all) | D | DB-free, permissive asserts that never reached the route (no user-agent) or need a DB for the 200 path; no deterministic contract without a DB. x-request-id is asserted by the M file middleware-interactions.test.ts. | n/a (vacuous) | #5076 |
| apps/api/test/integration/post/idempotency-delete-restore.test.ts (all) | D | DB-free, permissive asserts that never reached the route (no user-agent, 400 from the header gate); real status contract pinned exactly in http-contract.table.test.ts | post-public-delete-not-mounted, post-public-restore-not-mounted | #5076 |
| apps/api/test/integration/post/json-malformed.test.ts (all) | D | DB-free, permissive asserts that never reached the route (no user-agent, 400 from the header gate); real status contract pinned exactly in http-contract.table.test.ts | post-admin-create-malformed-body-with-perm, post-admin-create-malformed-body-guest, post-admin-create-malformed-body-without-perm, post-public-create-not-mounted | #5076 |
| apps/api/test/integration/post/like-unlike-sequence.test.ts (all) | D | DB-free, permissive asserts that never reached the route (no user-agent, 400 from the header gate); real status contract pinned exactly in http-contract.table.test.ts | post-public-like-not-mounted, post-public-unlike-not-mounted | #5076 |
| apps/api/test/integration/post/like.test.ts (all) | D | DB-free, permissive asserts that never reached the route (no user-agent, 400 from the header gate); real status contract pinned exactly in http-contract.table.test.ts | post-public-like-not-mounted | #5076 |
| apps/api/test/integration/post/list-enhanced.test.ts (all) | D | DB-free, permissive asserts that never reached the route (no user-agent) or need a DB for the 200 path; no deterministic contract without a DB. the 200 / 404-by-id case needs a DB (through the unit db mock it answers 500, never encoded). | n/a (vacuous) | #5076 |
| apps/api/test/integration/post/list-sorting-filters-combo.test.ts (all) | D | DB-free, permissive asserts that never reached the route (no user-agent) or need a DB for the 200 path; no deterministic contract without a DB. the 200 / 404-by-id case needs a DB (through the unit db mock it answers 500, never encoded). | n/a (vacuous) | #5076 |
| apps/api/test/integration/post/media-validation.test.ts (all) | D | DB-free, permissive asserts that never reached the route (no user-agent, 400 from the header gate); real status contract pinned exactly in http-contract.table.test.ts | post-admin-create-invalid-featured-image-with-perm, post-admin-update-invalid-media-with-perm | #5076 |
| apps/api/test/integration/post/middleware-interactions.test.ts (all) | D | DB-free, permissive asserts that never reached the route (no user-agent) or need a DB for the 200 path; no deterministic contract without a DB. x-request-id is asserted by the M file middleware-interactions.test.ts. | n/a (vacuous) | #5076 |
| apps/api/test/integration/post/news-featured-dates.test.ts (all) | D | DB-free, permissive asserts that never reached the route (no user-agent) or need a DB for the 200 path; no deterministic contract without a DB. fromDate/toDate are not supported query parameters (400 Unknown query parameters); no 200 contract without a DB. | n/a (vacuous) | #5076 |
| apps/api/test/integration/post/not-found-cases.test.ts (all) | D | DB-free, permissive asserts that never reached the route (no user-agent, 400 from the header gate); real status contract pinned exactly in http-contract.table.test.ts | post-public-delete-not-mounted, post-public-restore-not-mounted, post-public-hard-delete-not-mounted | #5076 |
| apps/api/test/integration/post/openapi-docs.test.ts (all) | D | DB-free, permissive asserts that never reached the route (no user-agent) or need a DB for the 200 path; no deterministic contract without a DB. /docs answers 302 in unit; covered by no contract row (not a status contract). | n/a (vacuous) | #5076 |
| apps/api/test/integration/post/pagination-bounds.test.ts (all) | D | DB-free, permissive asserts that never reached the route (no user-agent, 400 from the header gate); real status contract pinned exactly in http-contract.table.test.ts | post-public-list-page-zero, post-public-list-page-size-too-high | #5076 |
| apps/api/test/integration/post/real-user-scenarios.test.ts (all) | D | DB-free, permissive asserts that never reached the route (no user-agent, 400 from the header gate); real status contract pinned exactly in http-contract.table.test.ts | post-public-like-not-mounted | #5076 |
| apps/api/test/integration/post/restore.test.ts (all) | D | DB-free, permissive asserts that never reached the route (no user-agent, 400 from the header gate); real status contract pinned exactly in http-contract.table.test.ts | post-public-restore-not-mounted, post-admin-restore-guest, post-admin-restore-without-perm | #5076 |
| apps/api/test/integration/post/security-headers.test.ts (all) | D | DB-free, permissive asserts that never reached the route (no user-agent) or need a DB for the 200 path; no deterministic contract without a DB. none for the route. | n/a (vacuous) | #5076 |
| apps/api/test/integration/post/soft-delete.test.ts (all) | D | DB-free, permissive asserts that never reached the route (no user-agent, 400 from the header gate); real status contract pinned exactly in http-contract.table.test.ts | post-public-delete-not-mounted, post-admin-delete-guest, post-admin-delete-without-perm | #5076 |
| apps/api/test/integration/post/unlike.test.ts (all) | D | DB-free, permissive asserts that never reached the route (no user-agent, 400 from the header gate); real status contract pinned exactly in http-contract.table.test.ts | post-public-unlike-not-mounted | #5076 |
| apps/api/test/integration/post/update-wrong-content-type.test.ts (all) | D | DB-free, permissive asserts that never reached the route (no user-agent, 400 from the header gate); the transport-header gate answers 400 before auth/permission for every entity (error-contract.md step 0), pinned exactly in http-contract.table.test.ts | destination-admin-create-wrong-content-type-guest, destination-admin-create-wrong-content-type-without-perm | #5076 |
| apps/api/test/integration/post/update.test.ts (all) | D | DB-free, permissive asserts that never reached the route (no user-agent, 400 from the header gate); real status contract pinned exactly in http-contract.table.test.ts | post-admin-update-title-not-a-string-with-perm, post-admin-update-guest, post-admin-update-without-perm, post-public-update-not-mounted | #5076 |
| apps/api/test/integration/post/validation-errors.test.ts (all) | T | DB-free, permissive asserts that never reached the route (no user-agent, 400 from the header gate); real status contract pinned exactly in http-contract.table.test.ts | post-admin-create-empty-body-with-perm, post-admin-update-title-not-a-string-with-perm, post-public-create-not-mounted, post-public-update-not-mounted | #5076 |
| apps/api/test/integration/post/visibility-validation.test.ts (all) | D | DB-free, permissive asserts that never reached the route (no user-agent, 400 from the header gate); real status contract pinned exactly in http-contract.table.test.ts | post-public-featured-unknown-visibility-param | #5076 |
| apps/api/test/integration/event/acceptance-scenarios.test.ts (all) | D | DB-free, permissive asserts that never reached the route (no user-agent) or need a DB for the 200 path; no deterministic contract without a DB. the 200 / 404-by-id case needs a DB (through the unit db mock it answers 500, never encoded). | n/a (vacuous) | #5081 |
| apps/api/test/integration/event/auth-permissions.test.ts (all) | D | DB-free, permissive asserts that never reached the route (no user-agent, 400 from the header gate); real status contract pinned exactly in http-contract.table.test.ts | event-admin-create-guest, event-admin-update-guest, event-public-create-not-mounted, event-public-update-not-mounted | #5081 |
| apps/api/test/integration/event/cache-headers-others.test.ts (all) | D | DB-free, permissive asserts that never reached the route (no user-agent) or need a DB for the 200 path; no deterministic contract without a DB. no M file asserts cache-control on public routes (middleware-stack and middleware-interactions assert only x-cache MISS/HIT); the original asserts are `if header` so they covered nothing either. | n/a (vacuous) | #5081 |
| apps/api/test/integration/event/cache-headers.test.ts (all) | D | DB-free, permissive asserts that never reached the route (no user-agent) or need a DB for the 200 path; no deterministic contract without a DB. no M file asserts cache-control on public routes (middleware-stack and middleware-interactions assert only x-cache MISS/HIT); the original asserts are `if header` so they covered nothing either. | n/a (vacuous) | #5081 |
| apps/api/test/integration/event/category-validation.test.ts (all) | T | DB-free, permissive asserts that never reached the route (no user-agent, 400 from the header gate); real status contract pinned exactly in http-contract.table.test.ts | event-admin-create-guest, event-admin-create-without-perm, event-public-create-not-mounted | #5081 |
| apps/api/test/integration/event/content-negotiation-variants.test.ts (all) | D | DB-free, permissive asserts that never reached the route (no user-agent, 400 from the header gate); real status contract pinned exactly in http-contract.table.test.ts | event-public-list-unsupported-accept | #5081 |
| apps/api/test/integration/event/content-negotiation.test.ts (all) | D | DB-free, permissive asserts that never reached the route (no user-agent, 400 from the header gate); real status contract pinned exactly in http-contract.table.test.ts | event-public-list-unsupported-accept | #5081 |
| apps/api/test/integration/event/create-wrong-content-type.test.ts (all) | D | DB-free, permissive asserts that never reached the route (no user-agent, 400 from the header gate); the transport-header gate answers 400 before auth/permission for every entity (error-contract.md step 0), pinned exactly in http-contract.table.test.ts | destination-admin-create-wrong-content-type-guest, destination-admin-create-wrong-content-type-without-perm | #5081 |
| apps/api/test/integration/event/create.test.ts (all) | D | DB-free, permissive asserts that never reached the route (no user-agent, 400 from the header gate); real status contract pinned exactly in http-contract.table.test.ts | event-admin-create-empty-body-with-perm, event-admin-create-guest, event-admin-create-without-perm, event-public-create-not-mounted | #5081 |
| apps/api/test/integration/event/etag-conditional-requests.test.ts (all) | D | DB-free, permissive asserts that never reached the route (no user-agent) or need a DB for the 200 path; no deterministic contract without a DB. no file asserts etag / If-None-Match (the old 304 branch only ran on a 200, which needs a DB). If the contract matters it needs its own test. | n/a (vacuous) | #5081 |
| apps/api/test/integration/event/filters-combinations.test.ts (all) | D | DB-free, permissive asserts that never reached the route (no user-agent) or need a DB for the 200 path; no deterministic contract without a DB. the 200 / 404-by-id case needs a DB (through the unit db mock it answers 500, never encoded). | n/a (vacuous) | #5081 |
| apps/api/test/integration/event/filters.test.ts (all) | D | DB-free, permissive asserts that never reached the route (no user-agent) or need a DB for the 200 path; no deterministic contract without a DB. the 200 / 404-by-id case needs a DB (through the unit db mock it answers 500, never encoded). | n/a (vacuous) | #5081 |
| apps/api/test/integration/event/get-by-author.test.ts (all) | D | DB-free, permissive asserts that never reached the route (no user-agent) or need a DB for the 200 path; no deterministic contract without a DB. the 200 / 404-by-id case needs a DB (through the unit db mock it answers 500, never encoded). | n/a (vacuous) | #5081 |
| apps/api/test/integration/event/get-by-category.test.ts (all) | D | DB-free, permissive asserts that never reached the route (no user-agent) or need a DB for the 200 path; no deterministic contract without a DB. the 200 / 404-by-id case needs a DB (through the unit db mock it answers 500, never encoded). | n/a (vacuous) | #5081 |
| apps/api/test/integration/event/get-by-id-success.test.ts (all) | D | DB-free, permissive asserts that never reached the route (no user-agent) or need a DB for the 200 path; no deterministic contract without a DB. the 200 / 404-by-id case needs a DB (through the unit db mock it answers 500, never encoded). | n/a (vacuous) | #5081 |
| apps/api/test/integration/event/get-by-id.test.ts (all) | D | DB-free, permissive asserts that never reached the route (no user-agent, 400 from the header gate); real status contract pinned exactly in http-contract.table.test.ts | event-public-get-invalid-uuid | #5081 |
| apps/api/test/integration/event/get-by-location.test.ts (all) | D | DB-free, permissive asserts that never reached the route (no user-agent) or need a DB for the 200 path; no deterministic contract without a DB. the 200 / 404-by-id case needs a DB (through the unit db mock it answers 500, never encoded). | n/a (vacuous) | #5081 |
| apps/api/test/integration/event/get-by-organizer.test.ts (all) | D | DB-free, permissive asserts that never reached the route (no user-agent) or need a DB for the 200 path; no deterministic contract without a DB. the 200 / 404-by-id case needs a DB (through the unit db mock it answers 500, never encoded). | n/a (vacuous) | #5081 |
| apps/api/test/integration/event/get-by-slug-success.test.ts (all) | D | DB-free, permissive asserts that never reached the route (no user-agent) or need a DB for the 200 path; no deterministic contract without a DB. the 200 / 404-by-id case needs a DB (through the unit db mock it answers 500, never encoded). | n/a (vacuous) | #5081 |
| apps/api/test/integration/event/get-by-slug.test.ts (all) | D | DB-free, permissive asserts that never reached the route (no user-agent) or need a DB for the 200 path; no deterministic contract without a DB. the 200 / 404-by-id case needs a DB (through the unit db mock it answers 500, never encoded). | n/a (vacuous) | #5081 |
| apps/api/test/integration/event/get-free.test.ts (all) | D | DB-free, permissive asserts that never reached the route (no user-agent) or need a DB for the 200 path; no deterministic contract without a DB. the 200 / 404-by-id case needs a DB (through the unit db mock it answers 500, never encoded). | n/a (vacuous) | #5081 |
| apps/api/test/integration/event/get-summary.test.ts (all) | D | DB-free, permissive asserts that never reached the route (no user-agent) or need a DB for the 200 path; no deterministic contract without a DB. the 200 / 404-by-id case needs a DB (through the unit db mock it answers 500, never encoded). | n/a (vacuous) | #5081 |
| apps/api/test/integration/event/get-upcoming.test.ts (all) | D | DB-free, permissive asserts that never reached the route (no user-agent, 400 from the header gate); real status contract pinned exactly in http-contract.table.test.ts | event-public-upcoming-unknown-from-date-param, event-public-upcoming-unknown-to-date-param | #5081 |
| apps/api/test/integration/event/hard-delete.test.ts (all) | D | DB-free, permissive asserts that never reached the route (no user-agent, 400 from the header gate); real status contract pinned exactly in http-contract.table.test.ts | event-public-hard-delete-not-mounted, event-admin-hard-delete-guest, event-admin-hard-delete-without-perm | #5081 |
| apps/api/test/integration/event/headers-required.test.ts (all) | T | DB-free, permissive asserts that never reached the route (no user-agent, 400 from the header gate); real status contract pinned exactly in http-contract.table.test.ts | event-public-get-invalid-uuid, event-public-list-missing-user-agent | #5081 |
| apps/api/test/integration/event/idempotency-delete-restore.test.ts (all) | D | DB-free, permissive asserts that never reached the route (no user-agent, 400 from the header gate); real status contract pinned exactly in http-contract.table.test.ts | event-public-delete-not-mounted, event-public-restore-not-mounted | #5081 |
| apps/api/test/integration/event/json-malformed.test.ts (all) | D | DB-free, permissive asserts that never reached the route (no user-agent, 400 from the header gate); real status contract pinned exactly in http-contract.table.test.ts | event-admin-create-malformed-body-with-perm, event-admin-create-malformed-body-guest, event-admin-create-malformed-body-without-perm, event-public-create-not-mounted, event-public-update-not-mounted | #5081 |
| apps/api/test/integration/event/list-enhanced.test.ts (all) | D | DB-free, permissive asserts that never reached the route (no user-agent) or need a DB for the 200 path; no deterministic contract without a DB. the 200 / 404-by-id case needs a DB (through the unit db mock it answers 500, never encoded). | n/a (vacuous) | #5081 |
| apps/api/test/integration/event/list-sorting-filters-combo.test.ts (all) | D | DB-free, permissive asserts that never reached the route (no user-agent) or need a DB for the 200 path; no deterministic contract without a DB. the 200 / 404-by-id case needs a DB (through the unit db mock it answers 500, never encoded). | n/a (vacuous) | #5081 |
| apps/api/test/integration/event/not-found-cases.test.ts (all) | D | DB-free, permissive asserts that never reached the route (no user-agent, 400 from the header gate); real status contract pinned exactly in http-contract.table.test.ts | event-public-delete-not-mounted, event-public-restore-not-mounted, event-public-hard-delete-not-mounted | #5081 |
| apps/api/test/integration/event/openapi-docs.test.ts (all) | D | DB-free, permissive asserts that never reached the route (no user-agent) or need a DB for the 200 path; no deterministic contract without a DB. /docs answers 302 in unit; covered by no contract row (not a status contract). | n/a (vacuous) | #5081 |
| apps/api/test/integration/event/pagination-bounds.test.ts (all) | D | DB-free, permissive asserts that never reached the route (no user-agent, 400 from the header gate); real status contract pinned exactly in http-contract.table.test.ts | event-public-list-page-zero, event-public-list-page-size-too-high, event-public-list-page-size-negative | #5081 |
| apps/api/test/integration/event/performance-rate-limit.test.ts (all) | D | DB-free, permissive asserts that never reached the route (no user-agent) or need a DB for the 200 path; no deterministic contract without a DB. the 200 / 404-by-id case needs a DB (through the unit db mock it answers 500, never encoded). | n/a (vacuous) | #5081 |
| apps/api/test/integration/event/restore.test.ts (all) | D | DB-free, permissive asserts that never reached the route (no user-agent, 400 from the header gate); real status contract pinned exactly in http-contract.table.test.ts | event-public-restore-not-mounted, event-admin-restore-guest, event-admin-restore-without-perm | #5081 |
| apps/api/test/integration/event/security-headers.test.ts (all) | D | DB-free, permissive asserts that never reached the route (no user-agent) or need a DB for the 200 path; no deterministic contract without a DB. none for the route; the global middleware is covered by the M file middleware-stack.test.ts (nosniff, SAMEORIGIN, x-xss-protection, referrer-policy). | n/a (vacuous) | #5081 |
| apps/api/test/integration/event/soft-delete.test.ts (all) | D | DB-free, permissive asserts that never reached the route (no user-agent, 400 from the header gate); real status contract pinned exactly in http-contract.table.test.ts | event-public-delete-not-mounted, event-admin-delete-guest, event-admin-delete-without-perm | #5081 |
| apps/api/test/integration/event/sorting-variants.test.ts (all) | D | DB-free, permissive asserts that never reached the route (no user-agent, 400 from the header gate); real status contract pinned exactly in http-contract.table.test.ts | event-public-list-invalid-sort-order | #5081 |
| apps/api/test/integration/event/upcoming-invalid-dates.test.ts (all) | D | DB-free, permissive asserts that never reached the route (no user-agent, 400 from the header gate); real status contract pinned exactly in http-contract.table.test.ts | event-public-upcoming-unknown-from-date-param, event-public-upcoming-unknown-to-date-param | #5081 |
| apps/api/test/integration/event/update-wrong-content-type.test.ts (all) | D | DB-free, permissive asserts that never reached the route (no user-agent, 400 from the header gate); the transport-header gate answers 400 before auth/permission for every entity (error-contract.md step 0), pinned exactly in http-contract.table.test.ts | destination-admin-create-wrong-content-type-guest, destination-admin-create-wrong-content-type-without-perm | #5081 |
| apps/api/test/integration/event/update.test.ts (all) | D | DB-free, permissive asserts that never reached the route (no user-agent, 400 from the header gate); real status contract pinned exactly in http-contract.table.test.ts | event-admin-update-invalid-uuid-with-perm, event-admin-update-name-not-a-string-with-perm, event-admin-update-guest, event-admin-update-without-perm, event-public-update-not-mounted | #5081 |
| apps/api/test/integration/event/validation-errors.test.ts (all) | T | DB-free, permissive asserts that never reached the route (no user-agent, 400 from the header gate); real status contract pinned exactly in http-contract.table.test.ts | event-public-list-invalid-sort-order, event-public-get-invalid-uuid, event-admin-update-name-not-a-string-with-perm, event-public-update-not-mounted | #5081 |
| apps/api/test/integration/destination/accept-headers.test.ts (all) | D | DB-free, permissive asserts that never reached the route (no user-agent, 400 from the header gate); real status contract pinned exactly in http-contract.table.test.ts | destination-public-list-unsupported-accept | #5093 |
| apps/api/test/integration/destination/acceptance-scenarios.test.ts (all) | D | DB-free, permissive asserts that never reached the route (no user-agent) or need a DB for the 200 path; no deterministic contract without a DB. the 200 / 404-by-id case needs a DB (through the unit db mock it answers 500, never encoded). | n/a (vacuous) | #5093 |
| apps/api/test/integration/destination/auth-permissions.test.ts (all) | D | DB-free, permissive asserts that never reached the route (no user-agent, 400 from the header gate); real status contract pinned exactly in http-contract.table.test.ts | destination-admin-create-guest, destination-admin-update-guest, destination-public-create-not-mounted, destination-public-update-not-mounted | #5093 |
| apps/api/test/integration/destination/cache-headers.test.ts (all) | D | DB-free, permissive asserts that never reached the route (no user-agent) or need a DB for the 200 path; no deterministic contract without a DB. no M file asserts cache-control on public routes (middleware-stack and middleware-interactions assert only x-cache MISS/HIT); the original asserts are `if header` so they covered nothing either. | n/a (vacuous) | #5093 |
| apps/api/test/integration/destination/content-negotiation.test.ts (all) | D | DB-free, permissive asserts that never reached the route (no user-agent, 400 from the header gate); real status contract pinned exactly in http-contract.table.test.ts | destination-public-list-unsupported-accept | #5093 |
| apps/api/test/integration/destination/create-invalid-payload.test.ts (all) | D | DB-free, permissive asserts that never reached the route (no user-agent, 400 from the header gate); real status contract pinned exactly in http-contract.table.test.ts | destination-admin-create-empty-body-with-perm, destination-admin-create-name-too-short-with-perm, destination-public-create-not-mounted | #5093 |
| apps/api/test/integration/destination/create-max-lengths.test.ts (all) | D | DB-free, permissive asserts that never reached the route (no user-agent, 400 from the header gate); real status contract pinned exactly in http-contract.table.test.ts | destination-admin-create-name-too-long-with-perm | #5093 |
| apps/api/test/integration/destination/create-wrong-content-type.test.ts (all) | D | DB-free, permissive asserts that never reached the route (no user-agent, 400 from the header gate); the transport-header gate answers 400 before auth/permission for every entity (error-contract.md step 0), pinned exactly in http-contract.table.test.ts | destination-admin-create-wrong-content-type-guest, destination-admin-create-wrong-content-type-without-perm | #5093 |
| apps/api/test/integration/destination/create.test.ts (all) | D | DB-free, permissive asserts that never reached the route (no user-agent, 400 from the header gate); real status contract pinned exactly in http-contract.table.test.ts | destination-admin-create-empty-body-with-perm, destination-admin-create-guest, destination-admin-create-without-perm, destination-public-create-not-mounted | #5093 |
| apps/api/test/integration/destination/delete-restore-success.test.ts (all) | D | DB-free, permissive asserts that never reached the route (no user-agent, 400 from the header gate); real status contract pinned exactly in http-contract.table.test.ts | destination-public-delete-not-mounted, destination-public-restore-not-mounted, destination-admin-delete-guest, destination-admin-delete-without-perm, destination-admin-restore-guest | #5093 |
| apps/api/test/integration/destination/etag-conditional-requests.test.ts (all) | D | DB-free, permissive asserts that never reached the route (no user-agent) or need a DB for the 200 path; no deterministic contract without a DB. no file asserts etag / If-None-Match (the old 304 branch only ran on a 200, which needs a DB). If the contract matters it needs its own test. | n/a (vacuous) | #5093 |
| apps/api/test/integration/destination/filters.test.ts (all) | D | DB-free, permissive asserts that never reached the route (no user-agent) or need a DB for the 200 path; no deterministic contract without a DB. the 200 / 404-by-id case needs a DB (through the unit db mock it answers 500, never encoded). | n/a (vacuous) | #5093 |
| apps/api/test/integration/destination/get-accommodations.test.ts (all) | D | DB-free, permissive asserts that never reached the route (no user-agent) or need a DB for the 200 path; no deterministic contract without a DB. the 200 / 404-by-id case needs a DB (through the unit db mock it answers 500, never encoded). | n/a (vacuous) | #5093 |
| apps/api/test/integration/destination/get-by-id-success.test.ts (all) | D | DB-free, permissive asserts that never reached the route (no user-agent) or need a DB for the 200 path; no deterministic contract without a DB. the 200 / 404-by-id case needs a DB (through the unit db mock it answers 500, never encoded). | n/a (vacuous) | #5093 |
| apps/api/test/integration/destination/get-by-id.test.ts (all) | D | DB-free, permissive asserts that never reached the route (no user-agent, 400 from the header gate); real status contract pinned exactly in http-contract.table.test.ts | destination-public-get-invalid-uuid | #5093 |
| apps/api/test/integration/destination/get-by-slug-success.test.ts (all) | D | DB-free, permissive asserts that never reached the route (no user-agent) or need a DB for the 200 path; no deterministic contract without a DB. the 200 / 404-by-id case needs a DB (through the unit db mock it answers 500, never encoded). | n/a (vacuous) | #5093 |
| apps/api/test/integration/destination/get-by-slug.test.ts (all) | D | DB-free, permissive asserts that never reached the route (no user-agent) or need a DB for the 200 path; no deterministic contract without a DB. the 200 / 404-by-id case needs a DB (through the unit db mock it answers 500, never encoded). | n/a (vacuous) | #5093 |
| apps/api/test/integration/destination/get-stats-schema.test.ts (all) | D | DB-free, permissive asserts that never reached the route (no user-agent) or need a DB for the 200 path; no deterministic contract without a DB. the 200 / 404-by-id case needs a DB (through the unit db mock it answers 500, never encoded). | n/a (vacuous) | #5093 |
| apps/api/test/integration/destination/get-stats.test.ts (all) | D | DB-free, permissive asserts that never reached the route (no user-agent) or need a DB for the 200 path; no deterministic contract without a DB. the 200 / 404-by-id case needs a DB (through the unit db mock it answers 500, never encoded). | n/a (vacuous) | #5093 |
| apps/api/test/integration/destination/get-summary-schema.test.ts (all) | D | DB-free, permissive asserts that never reached the route (no user-agent) or need a DB for the 200 path; no deterministic contract without a DB. the 200 / 404-by-id case needs a DB (through the unit db mock it answers 500, never encoded). | n/a (vacuous) | #5093 |
| apps/api/test/integration/destination/get-summary.test.ts (all) | D | DB-free, permissive asserts that never reached the route (no user-agent) or need a DB for the 200 path; no deterministic contract without a DB. the 200 / 404-by-id case needs a DB (through the unit db mock it answers 500, never encoded). | n/a (vacuous) | #5093 |
| apps/api/test/integration/destination/hard-delete.test.ts (all) | D | DB-free, permissive asserts that never reached the route (no user-agent, 400 from the header gate); real status contract pinned exactly in http-contract.table.test.ts | destination-public-hard-delete-not-mounted, destination-admin-hard-delete-guest, destination-admin-hard-delete-without-perm | #5093 |
| apps/api/test/integration/destination/headers-required.test.ts (all) | T | DB-free, permissive asserts that never reached the route (no user-agent, 400 from the header gate); real status contract pinned exactly in http-contract.table.test.ts | destination-public-get-invalid-uuid, destination-public-list-missing-user-agent | #5093 |
| apps/api/test/integration/destination/idempotency-delete-restore.test.ts (all) | D | DB-free, permissive asserts that never reached the route (no user-agent, 400 from the header gate); real status contract pinned exactly in http-contract.table.test.ts | destination-public-delete-not-mounted, destination-public-restore-not-mounted | #5093 |
| apps/api/test/integration/destination/json-malformed.test.ts (all) | D | DB-free, permissive asserts that never reached the route (no user-agent, 400 from the header gate); real status contract pinned exactly in http-contract.table.test.ts | destination-admin-create-malformed-body-with-perm, destination-admin-create-malformed-body-guest, destination-admin-create-malformed-body-without-perm, destination-public-create-not-mounted, destination-public-update-not-mounted | #5093 |
| apps/api/test/integration/destination/not-found-cases.test.ts (all) | D | DB-free, permissive asserts that never reached the route (no user-agent, 400 from the header gate); real status contract pinned exactly in http-contract.table.test.ts | destination-public-delete-not-mounted, destination-public-restore-not-mounted, destination-public-hard-delete-not-mounted | #5093 |
| apps/api/test/integration/destination/performance-rate-limit.test.ts (all) | D | DB-free, permissive asserts that never reached the route (no user-agent) or need a DB for the 200 path; no deterministic contract without a DB. the 200 / 404-by-id case needs a DB (through the unit db mock it answers 500, never encoded). | n/a (vacuous) | #5093 |
| apps/api/test/integration/destination/restore.test.ts (all) | D | DB-free, permissive asserts that never reached the route (no user-agent, 400 from the header gate); real status contract pinned exactly in http-contract.table.test.ts | destination-public-restore-not-mounted, destination-admin-restore-guest | #5093 |
| apps/api/test/integration/destination/soft-delete.test.ts (all) | D | DB-free, permissive asserts that never reached the route (no user-agent, 400 from the header gate); real status contract pinned exactly in http-contract.table.test.ts | destination-public-delete-not-mounted, destination-admin-delete-guest, destination-admin-delete-without-perm | #5093 |
| apps/api/test/integration/destination/sorting-variants.test.ts (all) | D | DB-free, permissive asserts that never reached the route (no user-agent, 400 from the header gate); real status contract pinned exactly in http-contract.table.test.ts | destination-public-list-invalid-sort-order | #5093 |
| apps/api/test/integration/destination/update-invalid-payload.test.ts (all) | D | DB-free, permissive asserts that never reached the route (no user-agent, 400 from the header gate); real status contract pinned exactly in http-contract.table.test.ts | destination-admin-update-name-empty-with-perm, destination-public-update-not-mounted | #5093 |
| apps/api/test/integration/destination/update-max-lengths.test.ts (all) | D | DB-free, permissive asserts that never reached the route (no user-agent, 400 from the header gate); real status contract pinned exactly in http-contract.table.test.ts | destination-admin-update-name-too-long-with-perm | #5093 |
| apps/api/test/integration/destination/update-wrong-content-type.test.ts (all) | D | DB-free, permissive asserts that never reached the route (no user-agent, 400 from the header gate); the transport-header gate answers 400 before auth/permission for every entity (error-contract.md step 0), pinned exactly in http-contract.table.test.ts | destination-admin-create-wrong-content-type-guest, destination-admin-create-wrong-content-type-without-perm | #5093 |
| apps/api/test/integration/destination/update.test.ts (all) | D | DB-free, permissive asserts that never reached the route (no user-agent, 400 from the header gate); real status contract pinned exactly in http-contract.table.test.ts | destination-admin-update-guest, destination-admin-update-without-perm, destination-public-update-not-mounted | #5093 |
| apps/api/test/integration/destination/validation-errors.test.ts (all) | T | DB-free, permissive asserts that never reached the route (no user-agent, 400 from the header gate); real status contract pinned exactly in http-contract.table.test.ts | destination-public-get-invalid-uuid, destination-public-stats-invalid-uuid, destination-public-summary-invalid-uuid, destination-public-delete-not-mounted, destination-public-restore-not-mounted, destination-public-hard-delete-not-mounted | #5093 |
| apps/api/test/integration/accommodation/put-faq.test.ts (clean moved) | M | unique ids per test, no global asserts; whole-file run 22.4s→17.0s | n/a | #5102 |
| apps/api/test/integration/accommodation/post-faq.test.ts (clean moved) | M | unique ids per test, no global asserts; whole-file run 21.1s→16.9s | n/a | #5102 |
| apps/api/test/integration/accommodation/get-faqs.test.ts (clean moved) | M | unique ids per test, no global asserts; whole-file run 21.1s→16.6s | n/a | #5102 |
| apps/api/test/integration/accommodation/delete-faq.test.ts (clean moved) | M | unique ids per test, no global asserts; whole-file run 20.6s→16.9s | n/a | #5102 |
| apps/api/test/integration/accommodation/update.test.ts (clean moved) | M | unique ids per test, no global asserts; whole-file run 19.7s→16.9s | n/a | #5102 |
| apps/api/test/integration/accommodation/get-by-id.test.ts (clean moved) | M | unique ids per test, no global asserts; whole-file run 17.4s→16.4s | n/a | #5102 |
| apps/api/test/integration/accommodation/get-by-slug.test.ts (clean moved) | M | unique ids per test, no global asserts; whole-file run 17.0s→16.4s | n/a | #5102 |
| apps/api/test/integration/accommodation/get-summary.test.ts (clean moved) | M | unique ids per test, no global asserts; whole-file run 21.4s→16.8s | n/a | #5102 |
| apps/api/test/integration/event-organizer/patch.test.ts (clean moved) | M | unique ids per test, no global asserts; whole-file run 20.1s→16.3s | n/a | #5102 |
| apps/api/test/integration/event-organizer/hard-delete.test.ts (clean moved) | M | unique ids per test, no global asserts; whole-file run 19.6s→16.3s | n/a | #5102 |
| apps/api/test/integration/event-organizer/restore.test.ts (clean moved) | M | unique ids per test, no global asserts; whole-file run 18.9s→16.3s | n/a | #5102 |
| apps/api/test/integration/event-organizer/get-by-slug.test.ts (clean moved) | M | unique ids per test, no global asserts; whole-file run 17.1s→15.8s | n/a | #5102 |
| apps/api/test/integration/event-organizer/get-by-id.test.ts (clean moved) | M | unique ids per test, no global asserts; whole-file run 17.1s→15.7s | n/a | #5102 |
| apps/api/test/integration/event-location/patch.test.ts (clean moved) | M | unique ids per test, no global asserts; whole-file run 19.7s→16.7s | n/a | #5102 |
| apps/api/test/integration/event-location/hard-delete.test.ts (clean moved) | M | unique ids per test, no global asserts; whole-file run 19.8s→16.7s | n/a | #5102 |
| apps/api/test/integration/event-location/restore.test.ts (clean moved) | M | unique ids per test, no global asserts; whole-file run 19.2s→16.6s | n/a | #5102 |
| apps/api/test/integration/event-location/get-by-id.test.ts (clean moved) | M | unique ids per test, no global asserts; whole-file run 17.0s→16.0s | n/a | #5102 |
| apps/api/test/integration/event-location/get-by-slug.test.ts (clean moved) | M | unique ids per test, no global asserts; whole-file run 16.9s→16.1s | n/a | #5102 |
| apps/api/test/integration/attraction/patch.test.ts (clean moved) | M | unique ids per test, no global asserts; whole-file run 20.2s→16.7s | n/a | #5102 |
| apps/api/test/integration/attraction/hard-delete.test.ts (clean moved) | M | unique ids per test, no global asserts; whole-file run 20.1s→16.9s | n/a | #5102 |
| apps/api/test/integration/attraction/restore.test.ts (clean moved) | M | unique ids per test, no global asserts; whole-file run 20.0s→16.1s | n/a | #5102 |
| apps/api/test/integration/attraction/get-by-slug.test.ts (clean moved) | M | unique ids per test, no global asserts; whole-file run 18.6s→15.5s | n/a | #5102 |
| apps/api/test/integration/attraction/get-by-id.test.ts (clean moved) | M | unique ids per test, no global asserts; whole-file run 18.9s→15.5s | n/a | #5102 |
| apps/api/test/integration/accommodation-reviews/admin-crud.test.ts (clean moved) | M | unique ids per test, no global asserts; whole-file run 30.3s→16.6s | n/a | #5102 |
| apps/api/test/integration/destination-reviews/admin-crud.test.ts (clean moved) | M | unique ids per test, no global asserts; whole-file run 30.8s→16.2s | n/a | #5102 |
| apps/api/test/integration/post/draft-cache-leak.test.ts (clean moved) | M | unique ids per test, no global asserts; whole-file run 19.9s→16.0s | n/a | #5102 |
| apps/api/test/integration/destination/hierarchy.test.ts (clean moved) | M | unique ids per test, no global asserts; whole-file run 30.9s→16.1s | n/a | #5102 |
| apps/api/test/integration/listing-publication/venue-experience-publish-route.test.ts (clean moved) | M | unique ids per test, no global asserts; whole-file run 34.1s→19.0s | n/a | #5102 |
| apps/api/test/integration/listing-publication/venue-experience-unpublish-route.test.ts (clean moved) | M | unique ids per test, no global asserts; whole-file run 23.6s→16.9s | n/a | #5102 |
| apps/api/test/integration/listing-publication/reactivate-route.test.ts (clean moved) | M | unique ids per test, no global asserts; whole-file run 21.9s→16.7s | n/a | #5102 |
| apps/api/test/integration/user/tour-progress.test.ts (clean moved) | M | unique ids per test, no global asserts; whole-file run 19.5s→16.0s | n/a | #5102 |
| apps/api/test/integration/whats-new/whats-new.test.ts (clean moved) | M | unique ids per test, no global asserts; whole-file run 19.9s→16.0s | n/a | #5102 |
| apps/api/test/integration/trial/admin-extend.test.ts (clean moved) | M | unique ids per test, no global asserts; whole-file run 22.9s→16.2s | n/a | #5102 |
