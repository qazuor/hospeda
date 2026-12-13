# F3. Delete dead and pointless tests

Parent: [spec.md](../spec.md) (HOS-2799). Linear phase issue: `HOS-<F3>`.
Hard dependency: F0, because T-0.7's allowlist exists to shrink and T-0.8 provides
coverage on demand.

## Goal

Remove tests that cannot fail, never run, are always skipped, or only record
programme-closure evidence. Make skipped-for-missing-DB suites fail loud. Every removal
follows spec section 6.3, and the phase ends with an empty allowlist in
`check-no-disabled-tests`.

## Rationale (verified against code 2026-12-06 unless marked E)

- **`apps/api/test/e2e/**` is never run by CI.**
  - It holds 12 test files, ~119 cases (E), ~4.3k lines.
  - The unit config excludes it (`apps/api/vitest.config.ts:54`); no `ci.yml` job runs
    `test:e2e`. `e2e-nightly.yml:255` runs `vitest.config.e2e.ts` only over
    `test/integration/security`.
  - `flows/owner/registration-trial.test.ts` cannot even load. It imports
    `src/services/trial.service.js`, which does not exist (line 24), and calls
    `getQZPayBilling()` 19 times.
  - **But** `test/e2e/setup/**` is the integration suite's setupFiles
    (`vitest.config.integration.ts:65-68`), and 357 integration files import it.
    `test/e2e/helpers/**` is imported by 8 integration files.
- **Always-skipped or hard-skipped tests:**
  - `apps/api/test/routes/feedback/submit.test.ts:593,642,675` (`it.skipIf(true)`).
  - The 4 `.tsx` hard skips allowlisted in T-0.7. The user-bookmark "describe.skipIf(true)"
    named in report 03 does not exist; only a stale comment remains, at
    `checkBulkAndNotesAndCount.test.ts:556-558`.
- **`expect(true).toBe(true)` appears in 8 files** (spec section 12.1, item 6).
- **Admin tests that test nothing of Hospeda:**
  - `apps/admin/test/examples/{api-mocking.test.ts,component-testing.test.tsx,hooks-testing.test.tsx}`
    and `apps/admin/test/basic.test.tsx` test MSW and RTL against components defined
    inside the test files.
  - `apps/admin/test/smoke/*.smoke.test.tsx` is 12 files. Its assertions are mostly
    `textContent?.length > 0` (counted per file: events 17, content 12, access 8, …).
    `accommodations` and `dashboard` assert real text.
- **Per-ticket enum value tests.** 22 `packages/schemas/test/enums/permission-hos<n>.test.ts`
  files, plus `packages/schemas/test/enums/host-trade-hos376.permissions.test.ts` and
  `packages/seed/test/required/host-trade-hos376-permissions.test.ts`. They assert enum
  string literals.
- **Two stub files with no assertion:** `packages/service-core/test/services/amenity/amenity.helpers.test.ts`
  and `amenity.normalizers.test.ts` (report 05 C1; re-verify).
- **343 service-core integration files wrap tests in `skipIf(!isServiceTestDbAvailable())`.**
  - That helper returns `Boolean(process.env.HOSPEDA_TEST_DATABASE_URL)`
    (`packages/service-core/test/integration/services/helpers.ts:62-64`), and
    globalSetup always sets the variable. So the wrapper never fires in CI.
  - It only turns "no DB" into a silent green, which is a known hazard
    (MEMORY: `isDbAvailable()` skips integration silently).
  - `packages/db/test/integration/helpers.ts:175` `isDbAvailable()` does the same
    for 3-4 files that run in the UNIT job, where the variable comes from a GitHub
    secret that is empty on Dependabot and fork runs.
- **21 `scripts/__tests__/*-exit-ci-wiring.test.ts` files.**
  - 20 of them re-implement `jobBlock()`. They encode HOS-1352 sub-piece closure
    clauses (`LISTA:B10 clause …`).
  - Report 05 D2 estimates 242 cases and 7,388 lines (E).
- **HOS-1352 cutover tests.** The cutover ran in prod on 2026-10-30. The tests are:
  - `scripts/__tests__/cutover/` (18 test files);
  - `scripts/__tests__/cutover-db/` (5);
  - `apps/api/test/integration/cutover-v6/` (5);
  - `apps/api/test/scripts/cutover-*` (5; 15-20 s each in the unit job, `appendix.md` C1).

  They are deleted (OQ-1 = delete, T-3.8).

## Scope: files to touch

See the tasks. Everything is under `apps/api/test`, `apps/admin/test`, `apps/web/test`,
`packages/{schemas,seed,service-core,db,feedback}/test` and `scripts/__tests__`, plus:

- `apps/api/vitest.config.e2e.ts` (narrow its include);
- `apps/api/package.json` (`test:e2e*` scripts);
- `scripts/check-no-disabled-tests.ts` (shrink the allowlist);
- `.github/workflows/ci.yml` (remove the two cutover steps, T-3.8);
- `scripts/cutover*`, `apps/api/scripts/cutover-*`, `apps/api/src/services/cutover-*`,
  `packages/service-core/src/services/trial/cutover-v6-trials.ts` (deleted, T-3.8);
- the new `scripts/check-ci-guard-wiring.ts`.

## Design

### T-3.1 Retire the API e2e test files (absorbs HOS-2155, corrected)

1. **Delete `flows/owner/registration-trial.test.ts` immediately.** It cannot load, so
   the justification is (b) never runs.
2. **Triage the other 10 test files and `setup.test.ts`, per file.**
   - Find an integration test that exercises the same route and behaviour:
     `rg -l "<route path>" apps/api/test/integration`.
   - If one exists, delete the e2e file. Justification: (b) never runs, and name the
     covering test anyway.
   - If none exists and the behaviour is live, **port** the file into
     `test/integration/<area>/`, where CI runs it.
     - Expect `comments/*` (4 files), `flows/tour-progress`, `flows/whats-new` and
       `flows/billing/exchange-rate-cron` to need a check.
     - Ported files drop their `skipIf(!dbAvailable)` wrappers.
3. **Keep `test/e2e/setup/**` and `test/e2e/helpers/**` in place.**
   - Moving them to `test/integration/setup/` would touch 357+ files and collide with
     in-flight PRs.
   - Add a header to `test/e2e/README.md`: "this directory now holds only the shared
     setup of the integration suite".
   - The rename is optional. A follow-up issue is linked, not done here.
4. **`vitest.config.e2e.ts`.** Narrow its `include` to `test/integration/security/**`,
   the only thing nightly runs, and update its header.
5. **`apps/api/package.json`.** `test:e2e`, `test:e2e:ci` and `test:e2e:single` keep
   working against the narrowed config, or get removed if unused.
   - Check usage first: `rg -n "test:e2e" .github scripts docs`.
6. **Close HOS-2155** with a comment that cites spec section 12.1, item 4.

### T-3.2 Always-skipped tests

- Delete the 3 `it.skipIf(true)` tests in `feedback/submit.test.ts`. First read why
  they were skipped. If the comment says "re-enable when X" and X shipped, re-enable
  them instead and make them pass.
- Delete the stale comment in `checkBulkAndNotesAndCount.test.ts:556-558`.
- For each of the 4 allowlisted `.tsx` files, either re-author against current code or
  delete it with a covering test named:
  - `FeedbackFAB.test.tsx` (2 blocks);
  - `fab-minimize.test.tsx` (3 blocks);
  - `admin/test/smoke/accommodations.smoke.test.tsx:202`;
  - `web/test/components/shared/cards/ReviewCard.react.test.tsx`.

  Then empty the allowlist in `scripts/check-no-disabled-tests.ts`.

### T-3.3 Trivial assertions

For each of the 8 files: if the `expect(true)` is the test's only assertion, either
assert the real outcome or delete the test (a). If it is a placeholder next to real
assertions, delete the line. Files under `test/e2e` are handled by T-3.1.

### T-3.4 Admin examples, basic and smoke

- Delete `test/examples/*.test.*` and `test/basic.test.tsx`. Keep `test/examples/README.md`
  as documentation, or fold it into `apps/admin/CLAUDE.md`.
- Delete 10 of the 12 smoke files. Keep `accommodations.smoke` and `dashboard.smoke`,
  but replace their `waitFor(…, {timeout: 5000})` with `findBy*`.
  - Justification per file: (a) cannot fail except on a thrown mount error.
  - Mount errors of those pages remain covered by the route tests that import the same
    modules. Name them per file in the ledger, using
    `rg -l "<route module>" apps/admin/test apps/admin/src`.
  - When no route test imports the module, keep one parametrised
    `routes-mount.test.tsx` over those modules: one render per module, asserting a
    page-specific testid.

### T-3.5 Per-ticket permission tests and stubs

- **Verify what already exists.** `packages/schemas/test/enums/permission-naming-convention.guard.test.ts`
  exists (CLAUDE.md). Check whether a test already asserts that every `PermissionEnum`
  member has a category. If none does, add `permission-catalog-completeness.test.ts`,
  which asserts that:
  - every member maps to a category;
  - the category map has no stray keys;
  - the naming guard stays.
- **Delete** the 22 `permission-hos<n>.test.ts` files and the 2 `host-trade-hos376`
  permission tests.
  - Justification: the literal values are a change detector. They are covered by the
    DB `role_permission` seed tests and by the completeness test.
  - Mutation check: rename one enum value, so the completeness or seed test fails.
- **Delete the 2 amenity stub files**: (a), no assertion.

### T-3.6 Fail loud when the DB is missing

- **Codemod over the 343 service-core integration files:**
  - `it.skipIf(!isServiceTestDbAvailable())(` → `it(`
  - `describe.skipIf(!isServiceTestDbAvailable())(` → `describe(`
  - `const skip = !isServiceTestDbAvailable()` with `skipIf(skip)` → removed.
- **Replace `isServiceTestDbAvailable()`** with `requireServiceTestDb()`. It throws with
  a clear message if the variable is missing, and runs once, from the integration
  setupFile.
- **The codemod** is a one-off script in the PR (`scripts/codemods/remove-db-skipif.ts`).
  It is deleted after use, or kept in `scripts/codemods/` if that folder exists.
- **db `isDbAvailable()` users:** `db/test/migrations/event-destination-fk.test.ts`,
  `user-settings-merge`, `list-public-authors` (re-count with
  `rg -l isDbAvailable packages/db/test`).
  - If they need a DB, move them under `packages/db/test/integration/`, which is
    provisioned and fails loud.
  - Otherwise, remove the guard.
- **Add a guard rule** to `check-no-disabled-tests`: reject `skipIf(!is…Available())`
  patterns in integration directories.

### T-3.7 Collapse `*-exit-ci-wiring` into one wiring guard (OQ-9)

- **New `scripts/check-ci-guard-wiring.ts`**, asserting the invariants that still matter:
  1. every `pnpm check:<x>` invoked in `check:guards` is also a step in a Guards job,
     and the reverse, unless the guard is allowlisted with a reason (e.g. CI-only);
  2. `CI Pass` needs every non-optional job;
  3. `test-integration` legs include every package with a `test:integration` script.
- It parses `ci.yml` with the `yaml` package, not by indentation.
- **Delete the 21 `*-exit-ci-wiring.test.ts` files** (OQ-9 = a, owner, 2026-12-06).
- **Ledger:** for each file, list which of its assertions maps to invariant 1-3, or is
  justified (e) as closure evidence for a closed HOS-1352 clause.

### T-3.8 Delete the HOS-1352 cutover tooling and its tests (OQ-1 = delete)

Owner decision 2026-12-06: the cutover ran in prod on 2026-10-30 and there will be no
rollback, so the tooling is retired, not gated.

- **Delete the tests:** `scripts/__tests__/cutover/**`, `scripts/__tests__/cutover-db/**`,
  `scripts/__tests__/cutover-v6/**`, `apps/api/test/integration/cutover-v6/**`,
  `apps/api/test/integration/billing-permanent-grant/cutover-step-3b.test.ts`,
  `apps/api/test/scripts/cutover-*`, `apps/api/test/services/cutover-v6/**`,
  `apps/api/test/services/cutover-b9a/**`,
  `packages/service-core/test/integration/services/cutover-v6-trials.test.ts`.
- **Delete the code they cover:** `scripts/cutover*`, `apps/api/scripts/cutover-*.ts`,
  `apps/api/src/services/cutover-v6/**`, `apps/api/src/services/cutover-b9a/**`,
  `packages/service-core/src/services/trial/cutover-v6-trials.ts`. Before deleting,
  `rg -n "cutover" apps packages scripts` and confirm no production path imports them;
  anything that does is moved, not deleted, and recorded in the ledger.
- **Remove the wiring:** the `Fetch the pre-cutover main commit…` and
  `Cutover script database tests (U3)` steps in `ci.yml`, the `test:cutover-db` script,
  any `cutover*` package.json scripts, and their entries in exclusion lists,
  allowlists and frozen counts (update the frozen counts in the same PR).
- **db `*-over-data` / `*-from-empty` tests for migrations already in prod** (report 05
  E1 list, including `cutover-passage-table-from-empty` and `b3-schema-over-data`):
  delete them. The migrations stay; every integration run still applies them from
  scratch in `globalSetup`.
- **Linear:** HOS-2365 and HOS-2115 only mattered for a rerun of step 3. Cancel them as
  obsolete when this PR merges, citing it.
- **Ledger:** justification (e) retired, citing HOS-1352 and this owner decision.

## Acceptance criteria

- **AC-F3-1.** `registration-trial.test.ts` is gone. Every other `apps/api/test/e2e/**/*.test.ts`
  is deleted (with its covering test named) or ported into `test/integration/` and green
  there. `test/e2e/setup` and `test/e2e/helpers` still exist. The integration suite and
  nightly security job are green.
- **AC-F3-2.** `check-no-disabled-tests`' allowlist is empty, and `rg -n "skipIf\(true\)" apps packages`
  returns nothing.
- **AC-F3-3.** `rg -l "expect\(true\)\.toBe\(true\)" apps packages scripts` returns nothing.
- **AC-F3-4.** Admin has no `test/examples/*.test.*`, no `test/basic.test.tsx`, and at most
  2 smoke files (or 1 parametrised mount test). Admin coverage stays within G-11
  (on-demand coverage run).
- **AC-F3-5.** There are no `permission-hos<digits>` test files. The completeness test
  exists, and the mutation (renaming one value) fails it.
- **AC-F3-6.** `rg -c "isServiceTestDbAvailable" packages/service-core/test` returns 0.
  Running the service-core integration config without `HOSPEDA_TEST_DATABASE_URL`
  fails with the `requireServiceTestDb` message. Verify by loading the config with
  `--dry`-like `vitest list` on one file, which executes no tests.
- **AC-F3-7.** `check-ci-guard-wiring` runs as its own Guards step, is in `check:guards`,
  and fails when a `check:*` is removed from `ci.yml` but left in `check:guards`
  (mutation). The 21 wiring tests are gone.
- **AC-F3-8.** `git ls-files | rg -i cutover` lists no test, script or service of the
  HOS-1352 cutover (migrations are untouched). `ci.yml` has no cutover step and no
  `git fetch` of the pre-cutover commit. Typecheck and the full CI run are green.
- **AC-F3-9.** The deletion ledger is complete. `test:scripts` and the unit and
  integration medians are re-measured and posted.

## Risks and mitigations

- **R-F3-1. A ported e2e flow turns out broken** (it never ran).
  - Mitigation: port it, fix it, or delete it with a justification. It is never kept
    excluded.
- **R-F3-2. Removing the skipIf wrappers changes semantics on machines without a DB.**
  - That is intended: fail loud. Document it in the guide.
- **R-F3-3. Some production path imports cutover code.**
  - Mitigation: the `rg` sweep in T-3.8 before deleting, plus typecheck. Anything still
    used is moved, not deleted.

## Rollback

Deleted tests can be restored from git. The codemod revert is one commit. The cutover
tooling is restorable from git if ever needed.

## Local-resource impact

Positive: fewer files, and no silent-skip paths that make local runs look green
without a DB.

## Staging-mergeability

Each task is one PR, green on its own. No owner decision blocks any task (OQ-1 and
OQ-9 are decided).

## PR plan

1. `[HOS-<F3>] test(api): retire the dead API e2e test files, keeping the shared setup` (T-3.1), with `Closes HOS-2155`
2. `[HOS-<F3>] test: remove always-skipped tests and empty the disabled-test allowlist` (T-3.2)
3. `[HOS-<F3>] test: remove tautological assertions` (T-3.3)
4. `[HOS-<F3>] test(admin): drop example, basic and mount-only smoke tests` (T-3.4)
5. `[HOS-<F3>] test(schemas): replace per-ticket permission tests with one completeness test` (T-3.5)
6. `[HOS-<F3>] test(service-core): fail loud when the integration DB is missing` (T-3.6)
7. `[HOS-<F3>] ci(guards): one CI-wiring guard replaces the HOS-1352 exit-wiring tests` (T-3.7)
8. `[HOS-<F3>] del(cutover): retire the HOS-1352 cutover tooling and its tests` (T-3.8). The last PR carries `Closes HOS-<F3>`.

## Tasks

| ID | Title | Est. | Deps |
|---|---|---|---|
| T-3.1 | Retire api e2e test files (keep setup/helpers) | M | — |
| T-3.2 | Always-skipped tests, empty allowlist | M | T-0.7 |
| T-3.3 | Tautological assertions | S | — |
| T-3.4 | Admin examples, basic, smoke | S | T-0.8 |
| T-3.5 | Permission per-ticket tests → completeness test; stubs | S | — |
| T-3.6 | Fail loud on missing DB (codemod) | M | — |
| T-3.7 | CI-wiring guard replaces 21 exit-wiring tests | M | — |
| T-3.8 | Delete the cutover tooling and tests | M | — |

### Verification (targeted only)

| Task | Command |
|---|---|
| T-3.1 | `pnpm --filter hospeda-api exec vitest run --config vitest.config.integration.ts test/integration/<ported dir>`, one ported dir at a time, with the local DB namespaced via `HOSPEDA_TEST_DATABASE_NAME=hospeda_it_f3_<you>` until F5 |
| T-3.2 | `pnpm check:no-disabled-tests`; run each re-authored file alone |
| T-3.3 | each touched file alone |
| T-3.4 | `pnpm --filter admin exec vitest run test/smoke` (2 files) |
| T-3.5 | `pnpm --filter @repo/schemas exec vitest run test/enums/permission-catalog-completeness.test.ts` |
| T-3.6 | `pnpm --filter @repo/service-core exec vitest list --config vitest.integration.config.ts test/integration/services/<one file>`, with and without the variable |
| T-3.7 | `pnpm check:ci-guard-wiring`; `pnpm exec vitest run --config scripts/vitest.config.ts __tests__/check-ci-guard-wiring.test.ts` |
| T-3.8 | `rg -n cutover apps packages scripts`; `pnpm typecheck` for api and service-core; one CI run |

**Definition of done for every task:** its ACs are met and its ledger rows are filled.

## Measurements (fill during implementation)

| Metric | Before | After |
|---|---|---|
| `test:scripts` step duration | 98 s | 99 s (median of 5) |
| api unit files (count) | 1342 (parent of #5044) | 1372 on staging 2026-12-10; includes the 17 files F4 moved in from integration (#5085) and unrelated staging growth |
| admin files (count) | 592 (603 at the parent of #5044) | 591 (#5044 removed 12 net) |
| packages leg median | | 96 s (median of the 3 uncached runs) |
| unit: slowest shard / sum of shards | | 1565 s / 5826 s (median of the 3 uncached runs) |
| integration: api slowest shard / service-core slowest shard | | 1488 s / 597 s (median of the 3 uncached runs) |

After = the 5 green `ci.yml` push runs on `staging` created after 2026-12-09T21:15Z: 48482809094, 48471928871, 48457782659, 48439160019, 48422448179. Two of them (48439160019, 48422448179) hit the turbo cache (unit max shard 73-78 s, api integration 96-98 s), so every leg except `test:scripts` uses the 3 uncached runs. F3 removes dead and change-detector tests; it was not expected to move `test:scripts`, and it did not.

## Deletion ledger

| Deleted / merged (path > test) | Category | Justification | Mutation check | PR |
|---|---|---|---|---|
| apps/api/test/e2e/flows/owner/registration-trial.test.ts (all) | D | (b) never runs; cannot load (missing `trial.service.js`, undefined `getQZPayBilling`) | n/a (b) | #5042 |
| apps/admin/test/examples/{api-mocking.test.ts,component-testing.test.tsx,hooks-testing.test.tsx} | D | (a) tutorial examples of MSW, hook and component testing; they exercise the test helpers, not product code | n/a (a) | #5044 |
| apps/admin/test/basic.test.tsx | D | (a) renders a trivial element; cannot fail on product code | n/a (a) | #5044 |
| apps/admin/test/smoke/access.smoke.test.tsx (8 modules under routes/_authed/access) | D | (a) asserts `body.textContent.length > 0`. Moved to `apps/admin/test/routes-mount.test.tsx` (heading marker per page); no other route test imports these modules | marker mutated in routes-mount (access/roles): test fails | #5044 |
| apps/admin/test/smoke/account.smoke.test.tsx (account/preferences, account/profile, change-password, me/accommodations) | D | (a) same. Moved to `routes-mount.test.tsx`; `test/routes/account-preferences.test.ts` and `account-profile.test.ts` also touch the first two | same | #5044 |
| apps/admin/test/smoke/content.smoke.test.tsx (12 modules under content/) | D | (a) same. Moved to `routes-mount.test.tsx` | same | #5044 |
| apps/admin/test/smoke/destinations.smoke.test.tsx | D | (a) same. `$id_.edit` is covered by `test/routes/_authed/destinations/$id_.edit.test.tsx`; the other 6 modules are in `routes-mount.test.tsx` | same | #5044 |
| apps/admin/test/smoke/events.smoke.test.tsx | D | (a) same. `events/$id_.edit` by `test/routes/_authed/events/$id_.edit.test.tsx`, `organizers/$id_.edit` by `test/routes/_authed/events/organizers/edit-logo-upload.test.tsx`; the other 15 modules are in `routes-mount.test.tsx` | same | #5044 |
| apps/admin/test/smoke/platform.smoke.test.tsx | D | (a) same. `platform/critical/index` by `test/routes/platform-critical.test.ts`; `platform/configuration/seo` is in `routes-mount.test.tsx` | same | #5044 |
| apps/admin/test/smoke/posts.smoke.test.tsx | D | (a) same. `posts/$id_.edit` by `test/routes/_authed/posts/$id_.edit.test.tsx`; the other 5 modules are in `routes-mount.test.tsx` | same | #5044 |
| apps/admin/test/smoke/sponsors.smoke.test.tsx | D | (a) same. `sponsors/$id_.edit` by `test/routes/_authed/sponsors/edit-logo-upload.test.tsx`; the other 6 modules are in `routes-mount.test.tsx` | same | #5044 |
| apps/admin/test/smoke/system.smoke.test.tsx | D | (a) same. `notifications` and `platform/cache/revalidation/index` are in `routes-mount.test.tsx` | same | #5044 |
| apps/admin/test/smoke/analytics-views.smoke.test.tsx > test/routes/_authed/analytics/views.test.tsx | M | MOVED, not deleted: it has 11 real assertions (summary tiles, top-10 tables, chart), so the smoke justification (a) does not apply | n/a (moved) | #5044 |
| packages/schemas/test/enums/permission-hos{1445,1457,1460,1475,1484,1487,1489,1493,1494,1498,1515,1540,1541,1543,1551,1580,1591,1595,1612,1697,2347,2519}.test.ts (22 files) | D | change detector on literal enum values. Category coverage: `test/utils/permission-grouping.test.ts` and new `test/enums/permission-catalog-completeness.test.ts`; naming: `permission-naming-convention.guard.test.ts` | duplicate value injected: completeness fails (unique-value test). renaming `accommodation.viewAll` fails the frozen-values check in completeness (`permission-values.frozen.json`, 702 values); without it neither completeness nor the seed audit caught a rename | #5044 |
| packages/schemas/test/enums/host-trade-hos376.permissions.test.ts | D | same; HOST_TRADE category still covered by `src/enums/__tests__/permission-host-trade.test.ts` and `permission-grouping.test.ts` | same | #5044 |
| packages/seed/test/required/host-trade-hos376-permissions.test.ts | D | same; role seeding covered by `rolePermissions.seed.test.ts` and `role-permission-audit.test.ts` | same | #5044 |
| packages/service-core/test/services/amenity/{amenity.helpers.test.ts,amenity.normalizers.test.ts} | D | (a) re-verified: each holds one empty `it` with a TODO and no assertion | n/a (a) | #5044 |
| scripts/**tests**/cutover/** (19 files incl. fake-provider.ts) | D | (e) retired: HOS-1352 cutover ran in prod 2026-10-30, no rollback (owner decision 2026-12-06) | n/a (e) | #5051 |
| scripts/**tests**/cutover-db/** (6 files incl. scratch-db.ts), scripts/**tests**/cutover-v6/step-6-repo.test.ts | D | (e) retired: HOS-1352 cutover ran in prod 2026-10-30, no rollback (owner decision 2026-12-06); the `Cutover script database tests (U3)` CI step and `test:cutover-db` go with them | n/a (e) | #5051 |
| apps/api/test/integration/cutover-v6/** (5), billing-permanent-grant/cutover-step-3b.test.ts | D | (e) retired: HOS-1352 cutover ran in prod 2026-10-30, no rollback (owner decision 2026-12-06) | n/a (e) | #5051 |
| apps/api/test/scripts/cutover-* (5), apps/api/test/services/cutover-v6/**(9), cutover-b9a/** (3) | D | (e) retired: HOS-1352 cutover ran in prod 2026-10-30, no rollback (owner decision 2026-12-06) | n/a (e) | #5051 |
| packages/service-core/test/integration/services/cutover-v6-trials.test.ts | D | (e) retired: HOS-1352 cutover ran in prod 2026-10-30, no rollback (owner decision 2026-12-06) | n/a (e) | #5051 |
| scripts/server-tools/test/cutover-*.test.ts (5), typed-confirmation.test.ts > `--confirm-phrase parsing` block | D | (e) retired: HOS-1352 cutover ran in prod 2026-10-30, no rollback (owner decision 2026-12-06); the block only exercised the removed cutover parsers | n/a (e) | #5051 |
| packages/db/test/integration/cutover-passage-table-from-empty.test.ts | D | (e) retired: HOS-1352 cutover ran in prod 2026-10-30, no rollback (owner decision 2026-12-06); the passage table `cutover_v6_deleted_listing` stays in migration 0148, only its test goes | n/a (e) | #5051 |
| packages/db/test/integration/*-over-data /*-from-empty (38 files: addon-version-constraints, b10, b12, b3-from-empty, b43, b8a, b8b, b9a, b9b, billing-deadline-version, billing-option, cuota-ventana, cut-migration-not-null, cut-migration-over-data, cut-migration-menu-assets, hos1612-permission, legacy-schema-migration-from-empty and over-data, listing-policies, listing-publication-model, moderation-kind-check, night-info, old-billing-untangle, old-grouping-from-empty and over-data, partner-application, partners-v7 from-empty and over-data, payments-absorbs-no-table, plan-catalog, production-catalog, provider-notification, reconciliation-summary-window, retire-user-impersonate, set-updated-at-trigger, subscription-ownerless, trial, trial-machine-read-columns, vertical-deadline-version) + support/cut-migration.ts | D | (e) retired: every migration they test is on origin/main (prod); `globalSetup` still applies the whole chain from scratch. Kept because they cover a migration only on staging (0263-0280) or walk the whole schema: b3-schema-over-data, b5, catalog-key-fk, reconciliation-mark, vertical-catalog, purged-closed-list | n/a (e) | #5051 |
| packages/service-core/src/services/trial/cutover-v6-trials.ts, apps/api/{scripts,src/services}/cutover-*, scripts/cutover*, scripts/server-tools cutover-* commands (code) | D | (e) retired: HOS-1352 cutover ran in prod 2026-10-30, no rollback (owner decision 2026-12-06); `readCheckoutSha` moved to server-tools `migrate-commit-guard.ts` (db-migrate uses it) | n/a (e) | #5051 |
| scripts/**tests**/b3-exit-ci-wiring.test.ts (all) | M + D | Wiring assertions map to invariant 1 (e1, e2, e5: B3 guards in check:guards and a Guards step, chain ends in check:fake-lies) of `scripts/check-ci-guard-wiring.ts` (CI step `Check ci.yml wires every guard...`). The rest ((a)-(d), (f), (g) title scanner, cut map, e2e in P0, UNKNOWN rows) is (e) closure evidence for a closed HOS-1352 clause, retired by owner decision OQ-9 = a (2026-12-06). | `scripts/__tests__/check-ci-guard-wiring.test.ts > the real tree`: 3 mutations fail (step removed, CI Pass need removed, service-core step removed); CLI mutation on `ci.yml` exit 1 | #5046 |
| scripts/**tests**/b4-exit-ci-wiring.test.ts (all) | M + D | Wiring assertions map to invariant 1 ((e) guards in chain and Guards job), 2 and 3 ((f) CI Pass waits, integration config collects the suite) of `scripts/check-ci-guard-wiring.ts` (CI step `Check ci.yml wires every guard...`). The rest ((a)-(d) clause-to-TEST titles, B9a real set, TEST:B4 files) is (e) closure evidence for a closed HOS-1352 clause, retired by owner decision OQ-9 = a (2026-12-06). | `scripts/__tests__/check-ci-guard-wiring.test.ts > the real tree`: 3 mutations fail (step removed, CI Pass need removed, service-core step removed); CLI mutation on `ci.yml` exit 1 | #5046 |
| scripts/**tests**/b5-exit-ci-wiring.test.ts (all) | M + D | Wiring assertions map to invariant 1 ((e) G-R1-F in chain and job; chain ends in check:fake-lies), 2 and 3 ((g) ci-pass needs, integration collected) of `scripts/check-ci-guard-wiring.ts` (CI step `Check ci.yml wires every guard...`). The rest ((a)-(d) scanner, clause titles, schema from empty, cut ids; (f) P0 tag) is (e) closure evidence for a closed HOS-1352 clause, retired by owner decision OQ-9 = a (2026-12-06). | `scripts/__tests__/check-ci-guard-wiring.test.ts > the real tree`: 3 mutations fail (step removed, CI Pass need removed, service-core step removed); CLI mutation on `ci.yml` exit 1 | #5046 |
| scripts/**tests**/b6-exit-ci-wiring.test.ts (all) | M + D | Wiring assertions map to invariant 2 and 3 ((g) ci-pass needs guards, test-unit, test-integration; suite collected) of `scripts/check-ci-guard-wiring.ts` (CI step `Check ci.yml wires every guard...`). The rest ((a)-(f) scanner, clause titles, index from empty, B11 sweep deferral, fake-provider lies) is (e) closure evidence for a closed HOS-1352 clause, retired by owner decision OQ-9 = a (2026-12-06). | `scripts/__tests__/check-ci-guard-wiring.test.ts > the real tree`: 3 mutations fail (step removed, CI Pass need removed, service-core step removed); CLI mutation on `ci.yml` exit 1 | #5046 |
| scripts/**tests**/b7-exit-ci-wiring.test.ts (all) | M + D | Wiring assertions map to invariant 1 ((d) G-R1-D and G15 in chain and job; ends in check:fake-lies), 2 and 3 ((h) ci-pass needs, integration collected) of `scripts/check-ci-guard-wiring.ts` (CI step `Check ci.yml wires every guard...`). The rest ((a)-(c), (e)-(g) titles, fake rules, UNKNOWN rows, grace e2e tags) is (e) closure evidence for a closed HOS-1352 clause, retired by owner decision OQ-9 = a (2026-12-06). | `scripts/__tests__/check-ci-guard-wiring.test.ts > the real tree`: 3 mutations fail (step removed, CI Pass need removed, service-core step removed); CLI mutation on `ci.yml` exit 1 | #5046 |
| scripts/**tests**/b8a-exit-ci-wiring.test.ts (all) | M + D | Wiring assertions map to invariant 2 and 3 ((i) ci-pass needs, integration suites collected) of `scripts/check-ci-guard-wiring.ts` (CI step `Check ci.yml wires every guard...`). The rest ((a)-(h) titles, CORTE_MAP, transition corpus, rule 1 wiring) is (e) closure evidence for a closed HOS-1352 clause, retired by owner decision OQ-9 = a (2026-12-06). | `scripts/__tests__/check-ci-guard-wiring.test.ts > the real tree`: 3 mutations fail (step removed, CI Pass need removed, service-core step removed); CLI mutation on `ci.yml` exit 1 | #5046 |
| scripts/**tests**/b8b-exit-ci-wiring.test.ts (all) | M + D | Wiring assertions map to invariant 1 (G-R1-C and additive-migrations are chain entries and Guards steps) of `scripts/check-ci-guard-wiring.ts` (CI step `Check ci.yml wires every guard...`). The rest (clause maps, TEST:B8b titles, AU keys gone, S18/S31/S38 evidence, P0 specs, integration files collected) is (e) closure evidence for a closed HOS-1352 clause, retired by owner decision OQ-9 = a (2026-12-06). | `scripts/__tests__/check-ci-guard-wiring.test.ts > the real tree`: 3 mutations fail (step removed, CI Pass need removed, service-core step removed); CLI mutation on `ci.yml` exit 1 | #5046 |
| scripts/**tests**/b9a-exit-ci-wiring.test.ts (all) | M + D | Wiring assertions map to invariant 2 and 3 ((e) guards run the scripts suite, CI Pass waits, suite collected) of `scripts/check-ci-guard-wiring.ts` (CI step `Check ci.yml wires every guard...`). The rest ((a)-(d) scanner, clause titles, schema from empty, deferred BL) is (e) closure evidence for a closed HOS-1352 clause, retired by owner decision OQ-9 = a (2026-12-06). | `scripts/__tests__/check-ci-guard-wiring.test.ts > the real tree`: 3 mutations fail (step removed, CI Pass need removed, service-core step removed); CLI mutation on `ci.yml` exit 1 | #5046 |
| scripts/**tests**/b9b-exit-ci-wiring.test.ts (all) | M + D | Wiring assertions map to invariant 1 ((f) additive migrations wired; (c)/(g) freeze script in check:guards), 2 and 3 ((g) CI Pass, integration configs) of `scripts/check-ci-guard-wiring.ts` (CI step `Check ci.yml wires every guard...`). The rest ((a)-(e), (h) titles, P0 selection, retention job registered) is (e) closure evidence for a closed HOS-1352 clause, retired by owner decision OQ-9 = a (2026-12-06). | `scripts/__tests__/check-ci-guard-wiring.test.ts > the real tree`: 3 mutations fail (step removed, CI Pass need removed, service-core step removed); CLI mutation on `ci.yml` exit 1 | #5046 |
| scripts/**tests**/b10-exit-ci-wiring.test.ts (all) | M + D | Wiring assertions map to invariant 1 (additive-migrations guard in chain and Guards job), 3 (integration configs and CI collect B10 evidence) of `scripts/check-ci-guard-wiring.ts` (CI step `Check ci.yml wires every guard...`). The rest (LISTA:B10 clauses, retired ids, ACC_20, K-9, P0 specs) is (e) closure evidence for a closed HOS-1352 clause, retired by owner decision OQ-9 = a (2026-12-06). | `scripts/__tests__/check-ci-guard-wiring.test.ts > the real tree`: 3 mutations fail (step removed, CI Pass need removed, service-core step removed); CLI mutation on `ci.yml` exit 1 | #5046 |
| scripts/**tests**/b11-exit-ci-wiring.test.ts (all) | M + D | Wiring assertions map to invariant 1 (chain ends in check:fake-lies; B11 guards), 2 and 3 (integration run as a CI gate, ci-pass needs it) of `scripts/check-ci-guard-wiring.ts` (CI step `Check ci.yml wires every guard...`). The rest (clauses 1-21 cut or deferred, game cases, reconciliation sweep registry, templates) is (e) closure evidence for a closed HOS-1352 clause, retired by owner decision OQ-9 = a (2026-12-06). | `scripts/__tests__/check-ci-guard-wiring.test.ts > the real tree`: 3 mutations fail (step removed, CI Pass need removed, service-core step removed); CLI mutation on `ci.yml` exit 1 | #5046 |
| scripts/**tests**/b13a-exit-ci-wiring.test.ts (all) | M + D | Wiring assertions map to invariant 2 and 3 ((j) CI runs script and integration suites, both required by ci-pass) of `scripts/check-ci-guard-wiring.ts` (CI step `Check ci.yml wires every guard...`). The rest ((a)-(i) clause map, deferred clauses, e2e gating, staging checklist; (h) lists four sibling wiring files, deleted together) is (e) closure evidence for a closed HOS-1352 clause, retired by owner decision OQ-9 = a (2026-12-06). | `scripts/__tests__/check-ci-guard-wiring.test.ts > the real tree`: 3 mutations fail (step removed, CI Pass need removed, service-core step removed); CLI mutation on `ci.yml` exit 1 | #5046 |
| scripts/**tests**/b13b-exit-ci-wiring.test.ts (all) | M + D | Wiring assertions map to invariant none (the e2e-p0 job runs e2e:test:p0 is not one of the three invariants) of `scripts/check-ci-guard-wiring.ts` (CI step `Check ci.yml wires every guard...`). The rest (all of it: @p0 titles, B13b retained evidence, S22/P13 smoke notes) is (e) closure evidence for a closed HOS-1352 clause, retired by owner decision OQ-9 = a (2026-12-06). | `scripts/__tests__/check-ci-guard-wiring.test.ts > the real tree`: 3 mutations fail (step removed, CI Pass need removed, service-core step removed); CLI mutation on `ci.yml` exit 1 | #5046 |
| scripts/**tests**/u1-exit-ci-wiring.test.ts (all) | M + D | Wiring assertions map to invariant 1 (G8 in chain and a Guards step), 2 (CI Pass needs guards and test-integration) of `scripts/check-ci-guard-wiring.ts` (CI step `Check ci.yml wires every guard...`). The rest (PR e2e suite (TEST:U1:23)) is (e) closure evidence for a closed HOS-1352 clause, retired by owner decision OQ-9 = a (2026-12-06). | `scripts/__tests__/check-ci-guard-wiring.test.ts > the real tree`: 3 mutations fail (step removed, CI Pass need removed, service-core step removed); CLI mutation on `ci.yml` exit 1 | #5046 |
| scripts/**tests**/v4-exit-ci-wiring.test.ts (all) | M + D | Wiring assertions map to invariant 1 ((a), (b) four guards in chain and Guards job), 2 ((d) CI Pass waits) of `scripts/check-ci-guard-wiring.ts` (CI step `Check ci.yml wires every guard...`). The rest ((c) breaking each guard on purpose is each guard's own test file; (e) TEST ids have files; (f) V4 e2e under @clock) is (e) closure evidence for a closed HOS-1352 clause, retired by owner decision OQ-9 = a (2026-12-06). | `scripts/__tests__/check-ci-guard-wiring.test.ts > the real tree`: 3 mutations fail (step removed, CI Pass need removed, service-core step removed); CLI mutation on `ci.yml` exit 1 | #5046 |
| scripts/**tests**/v5-exit-ci-wiring.test.ts (all) | M + D | Wiring assertions map to invariant 1 ((d) six guards in chain and job; chain ends in check:fake-lies), 2 and 3 ((f) integration suites included, ci-pass waits) of `scripts/check-ci-guard-wiring.ts` (CI step `Check ci.yml wires every guard...`). The rest ((a)-(c), (e) titles, cut map, nightly admin e2e tags) is (e) closure evidence for a closed HOS-1352 clause, retired by owner decision OQ-9 = a (2026-12-06). | `scripts/__tests__/check-ci-guard-wiring.test.ts > the real tree`: 3 mutations fail (step removed, CI Pass need removed, service-core step removed); CLI mutation on `ci.yml` exit 1 | #5046 |
| scripts/**tests**/v6-exit-ci-wiring.test.ts (all) | M + D | Wiring assertions map to invariant 1 ((a), (b) three guards in chain and job), 2 ((d) CI Pass waits) of `scripts/check-ci-guard-wiring.ts` (CI step `Check ci.yml wires every guard...`). The rest ((c) per-guard mutation, (e) TEST ids have files) is (e) closure evidence for a closed HOS-1352 clause, retired by owner decision OQ-9 = a (2026-12-06). | `scripts/__tests__/check-ci-guard-wiring.test.ts > the real tree`: 3 mutations fail (step removed, CI Pass need removed, service-core step removed); CLI mutation on `ci.yml` exit 1 | #5046 |
| scripts/**tests**/v7-exit-ci-wiring.test.ts (all) | M + D | Wiring assertions map to invariant 1 and 2 (the phase drift guard runs in a Guards job; ci-pass depends on guards) of `scripts/check-ci-guard-wiring.ts` (CI step `Check ci.yml wires every guard...`). The rest (drift script cases (the script's own tests), migration journal entries, TEST:V7 titles, e2e tags) is (e) closure evidence for a closed HOS-1352 clause, retired by owner decision OQ-9 = a (2026-12-06). | `scripts/__tests__/check-ci-guard-wiring.test.ts > the real tree`: 3 mutations fail (step removed, CI Pass need removed, service-core step removed); CLI mutation on `ci.yml` exit 1 | #5046 |
| scripts/**tests**/v8a-exit-ci-wiring.test.ts (all) | M + D | Wiring assertions map to invariant 2 and 3 ((e) integration suite included, CI Pass needs guards, test-unit, test-integration) of `scripts/check-ci-guard-wiring.ts` (CI step `Check ci.yml wires every guard...`). The rest ((a)-(d), (f), (g) titles, AC:V8a:6 rows, PR and nightly e2e collection) is (e) closure evidence for a closed HOS-1352 clause, retired by owner decision OQ-9 = a (2026-12-06). | `scripts/__tests__/check-ci-guard-wiring.test.ts > the real tree`: 3 mutations fail (step removed, CI Pass need removed, service-core step removed); CLI mutation on `ci.yml` exit 1 | #5046 |
| scripts/**tests**/v8b-exit-ci-wiring.test.ts (all) | M + D | Wiring assertions map to invariant 1 and 2 (additive-migrations a separate Guards step and chain entry; ci-pass needs guards-1 and guards-2) of `scripts/check-ci-guard-wiring.ts` (CI step `Check ci.yml wires every guard...`). The rest (TEST:V8b titles, claim-link cases, e2e tags, ACC_25 permission, migration guard rules) is (e) closure evidence for a closed HOS-1352 clause, retired by owner decision OQ-9 = a (2026-12-06). | `scripts/__tests__/check-ci-guard-wiring.test.ts > the real tree`: 3 mutations fail (step removed, CI Pass need removed, service-core step removed); CLI mutation on `ci.yml` exit 1 | #5046 |
| scripts/**tests**/v9b-exit-ci-wiring.test.ts (all) | M + D | Wiring assertions map to invariant 1 ((e) PB4/PB5 freeze script in chain), 2 and 3 ((g) integration configs and CI Pass) of `scripts/check-ci-guard-wiring.ts` (CI step `Check ci.yml wires every guard...`). The rest ((a)-(d), (f), (h) titles, daily retention job registered, neighbor evidence) is (e) closure evidence for a closed HOS-1352 clause, retired by owner decision OQ-9 = a (2026-12-06). | `scripts/__tests__/check-ci-guard-wiring.test.ts > the real tree`: 3 mutations fail (step removed, CI Pass need removed, service-core step removed); CLI mutation on `ci.yml` exit 1 | #5046 |
| scripts/**tests**/helpers/api-integration-collection.ts (all) | D | Helper whose only importers were the 21 deleted tests; nothing else reads it | n/a (dead code) | #5046 |
| apps/api/test/e2e/setup.test.ts > E2E Setup Verification (3 tests) | D | (b) never runs (excluded by the unit config, no CI job runs `test:e2e`); its last test asserts `expect(true).toBe(true)` (a). The DB connection, transaction and `clean()` it checks are exercised by every integration file through `setupFiles`, e.g. `apps/api/test/integration/event-organizer/admin-crud-flow.test.ts` (`testDb.setup()`, `testDb.clean()`) | n/a (a), (b) | #5042 |
| apps/api/test/e2e/comments/{admin,counter-integrity,protected,public}-comments.test.ts (all) | V | Moved to `apps/api/test/integration/comments/` (same names). No integration test covered the comment routes. Same tests, CI now runs them. Nothing deleted | n/a (moved; ran green: 4 files) | #5042 |
| apps/api/test/e2e/comments/protected-comments.test.ts > AC-14: 6th POST within 60s returns 429 | D | (b) `it.skipIf(!rateLimitEnabled)` is always skipped: the limiter is bypassed under NODE_ENV=test unless `HOSPEDA_TESTING_RATE_LIMIT=true`, which no config sets. Limiter itself covered by `apps/api/test/middlewares/sliding-window-rate-limit.test.ts` | n/a (b) | #5042 |
| apps/api/test/e2e/flows/billing/exchange-rate-cron.test.ts (3 tests) | V | Moved to `apps/api/test/integration/cron/exchange-rate-cron.test.ts`. `test/cron/exchange-rate-fetch.test.ts` mocks service-core, so nothing else persisted rates to the real DB | n/a (moved; ran green) | #5042 |
| apps/api/test/e2e/flows/tour-progress/tour-progress.integration.test.ts (all) | V | Moved to `apps/api/test/integration/user/tour-progress.test.ts`; `skipIf(!dbAvailable)` wrappers removed. `test/routes/user/tourProgress.test.ts` is a mocked route test, so the real-DB JSONB persistence has no other cover | n/a (moved; ran green) | #5042 |
| apps/api/test/e2e/flows/whats-new/whats-new.integration.test.ts (all) | V | Moved to `apps/api/test/integration/whats-new/whats-new.test.ts`; `skipIf(!dbAvailable)` wrappers removed. Five tests were failing for a time bomb: entries dated 2030 and 2099 are excluded by the route's future filter (HOS-1216) since 2026-12. Fixture dates changed to past dates (2025-06-01, 2026-01-01). `test/routes/whats-new/getWhatsNew.test.ts` is a mocked route test | n/a (moved; ran green) | #5042 |
| apps/api/test/e2e/flows/attraction/scenario-1-complete-flow.test.ts (16 tests) | V | Every call hit `/api/v1/attractions`, a path that no longer exists (404, all failing). Rewritten as `apps/api/test/integration/attraction/admin-crud-flow.test.ts` against `/api/v1/admin/attractions` (create, get, list, update, soft delete, validation, search, featured filter). Admin create/update/delete had no HTTP cover; `test/integration/attraction/{patch,restore,hard-delete}.test.ts` cover only those three | n/a (ported; 14 tests green) | #5042 |
| apps/api/test/e2e/flows/attraction/scenario-1-complete-flow.test.ts > should filter attractions by destination; should link attraction to destination | D | (e) behaviour retired: `AttractionAdminSearchSchema` has no `destinationId` filter and the admin create/patch response no longer carries `destinationId` | n/a (e) | #5042 |
| apps/api/test/e2e/flows/event-location/scenario-1-complete-flow.test.ts (13 tests) | V | Dead `/api/v1/event-locations` path (404). Rewritten as `apps/api/test/integration/event-location/admin-crud-flow.test.ts` against the admin routes with the current contract (required `slug` and `destinationId`, `placeName`/`street`/`number`). `test/integration/event-location/{patch,restore,hard-delete,list,get-*}.test.ts` do not cover create, update, soft delete or validation | n/a (ported; 10 tests green) | #5042 |
| apps/api/test/e2e/flows/event-location/scenario-1-complete-flow.test.ts > filter by city; filter by state; update location coordinates; reject invalid city; reject invalid coordinates | D | (e) behaviour retired: the location address no longer has `city`, `state` or `zipCode` columns (`EventLocationAddressSchema`; they derive from the destination); coordinates are validated by `CoordinatesSchema`, covered in `packages/schemas`. Replaced by the create-with-coordinates, missing-destination and short-place-name cases | n/a (e) | #5042 |
| apps/api/test/e2e/flows/event-organizer/scenario-1-complete-flow.test.ts (14 tests) | V | Dead `/api/v1/event-organizers` path (404). Rewritten as `apps/api/test/integration/event-organizer/admin-crud-flow.test.ts` against the admin routes (required `slug`, nested `contactInfo` / `socialNetworks`; the service also demands `EVENT_ORGANIZER_MANAGE`). `test/integration/event-organizer/*.test.ts` do not cover create, update, soft delete or validation | n/a (ported; 12 tests green) | #5042 |
| apps/api/test/e2e/flows/event-organizer/scenario-1-complete-flow.test.ts > should reject creation with invalid email; update organizer contact info; update organizer social media links | M | Merged into the create-with-contact-and-social, update and invalid-contact-email cases of the ported file; the top-level `email`/`phone`/`instagram` fields they used no longer exist | n/a (ported) | #5042 |
| apps/api/test/routes/feedback/submit.test.ts > Rate limiting > 3 tests (sequential within limit, X-RateLimit headers, 429) | D | (b) always skipped (`it.skipIf(true)`); the skip reason says they belong in the rate-limit middleware suite, which covers 429 and limit headers: apps/api/test/middlewares/rate-limit.test.ts and apps/api/test/middlewares/sliding-window-rate-limit.test.ts | n/a (b) | #5043 |
| apps/api/test/routes/user-bookmark/checkBulkAndNotesAndCount.test.ts > TC16 > stale comment (lines 557-559) | D | comment only, no test; it described a `describe.skipIf(true)` that no longer exists | n/a (comment) | #5043 |
| packages/seed/test/utils/seed-resolve-environment.test.ts > 2 Vercel env tests | D | (b) always skipped, and (e) behaviour retired: `VERCEL_ENV` is no longer read by `resolveEnvironment` (SPEC-103 3.B VPS migration); the remaining tests in the file cover the live branches | n/a (b) | #5043 |
| packages/notifications/test/integration/feedback-notification.test.ts > ResendEmailTransport - attachments pass-through (5 tests) | D | (b) `describe.skipIf(true)`, written against the Resend SDK mock the transport no longer uses; attachments are covered by packages/notifications/test/transports/resend-transport.test.ts > 'should pass attachments converting Buffer content to base64' | n/a (b) | #5043 |
| packages/feedback/test/components/FeedbackFAB.test.tsx (all, 2 describe.skip) | D | (b) always skipped; (e) tested `readMinimizedFromStorage`/`writeMinimizedToStorage` and the minimized dot, removed from `FeedbackFAB.tsx` (only a legacy-key cleanup remains); render, click, shortcut, `feedback:open`, timers and props are covered by packages/feedback/test/components/FeedbackFAB.rtl.test.tsx | n/a (b) | #5043 |
| packages/feedback/test/e2e/fab-minimize.test.tsx > 3 describe.skip localStorage suites | D | (b) always skipped; (e) localStorage persistence of the minimized state was removed from `FeedbackFAB.tsx`. The un-skipped state-machine suite stays (it simulates the state machine locally and does not import the component) | n/a (b) | #5043 |
| apps/web/test/components/shared/cards/ReviewCard.react.test.tsx > describe.skip Badge migration | R (re-authored) | re-enabled and rewritten against the current entity header (type label + linked name); 4 of 7 old tests failed on current markup | apps/web/src/components/shared/cards/ReviewCard.tsx: `/alojamientos/` -> `/alojamientoX/` made 1 test fail; reverted | #5043 |
| apps/admin/test/smoke/accommodations.smoke.test.tsx > it.skip gallery page | R (re-enabled) | the stale reason (page hangs in jsdom) no longer holds; the test passes 9/9, run 3 times | n/a (re-enabled, not deleted) | #5043 |
| apps/api/test/integration/cross-cutting/lifecycle-public-endpoints.test.ts > OwnerPromotion public list (reference) | D | (a) `expect(true)` only; real coverage: apps/api/test/integration/owner-promotion/public-endpoint.test.ts | n/a (a) | #5043 |
| apps/api/test/routes/media/admin/search-stock.test.ts > provider configuration guard > returns 503 when provider keys are missing | D | (a) `expect(true)` only; the test body says it cannot be exercised | n/a (a) | #5043 |
| apps/api/test/routes/exchange-rates/convert.test.ts > should return 404 when rate not found | D | (a) `expect(true)` only, no request made | n/a (a) | #5043 |
| packages/service-core/test/services/userBookmark/userBookmark.helpers.test.ts > userBookmark.helpers > should have helpers (placeholder) | D | (a) `expect(true)` only; the file's real tests stay | n/a (a) | #5043 |
| apps/api/test/lib/mcp/bind-tool.test.ts > ToolDefinition write-tool typing | line removed | `expect(true)` placeholder next to compile-time `@ts-expect-error` checks enforced by `pnpm typecheck`; test kept | n/a (c) | #5043 |
| packages/feedback/test/hooks/useFeedbackSubmit.rtl.test.tsx > AbortController cleanup on unmount | R (assertion made real) | `expect(true)` replaced by `signal.aborted` false before and true after unmount | useFeedbackSubmit.ts: removed `abortControllerRef.current?.abort()` -> 4 tests failed; reverted | #5043 |
