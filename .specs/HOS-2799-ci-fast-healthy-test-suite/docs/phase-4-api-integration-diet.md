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
| api integration files | 528 | |
| D / M / K / T counts | | |
| api integration leg medians (4) | | |
| api unit shard medians | | |
| Permissive assert baseline total | | |

## Deletion ledger

| Deleted / merged (path > test) | Category | Justification | Mutation check | PR |
|---|---|---|---|---|
| | | | | |
