# F6. De-duplication

Parent: [spec.md](../spec.md) (HOS-2799). Linear phase issue: `HOS-<F6>`.
Hard dependency: F0. Do not edit `apps/api/test/integration/{post,event,destination}`
until F4's PRs have merged (spec section 6.2).

## Goal

Replace families of near-identical tests with one table-driven or contract test per
behaviour. Every removed test maps to a row of the replacement, and the replacement is
proven able to fail. The candidate lists below are **estimates** from reports 03-05
(static regex, ±3%). Each task re-counts them on `origin/staging` first.

## Rationale (estimates, E, unless marked)

- **api per-route gate boilerplate.** About 1131 tests assert 401 guest / 403 without
  permission / 404 / 400 for each route, each through its own `initApp()` (report 03 B-1).
- **api twins.** Report 03 lists the media admin/protected twins, the options and
  schema-enforcement tests repeated per entity, the FAQ suites, and the
  accommodation/public overlaps.
- **service-core generic CRUD.** 180 files and 924 cases repeat
  `create`/`getById`/`list`/`softDelete`/`restore` per entity against the same
  `BaseCrudService` paths (report 05 A1). `scripts/check-getbyid-tests.sh` (SPEC-083)
  freezes the shape of getById tests, so it must be retargeted, not just left to break.
- **seed data-migrations.** 139 test files assert the same contract per migration
  (idempotency, ledger, dry-run); 165 migration modules exist (counted 2026-12-06)
  (report 05 B2).
- **admin.** Report 04 lists pairs A1-A12, where the same component is tested in two
  places (`test/` and colocated, or `*.test.tsx` and `*.rtl.test.tsx`).
- **web.** Report 04 lists pairs A13-A20.
- **Re-listed enums.** 70 files in `packages/schemas/test/enums` re-list enum literals
  (report 05 C3).
- **db.** Mock-chain tests assert that the builder is called in order (report 05 D1).

## Scope: files to touch

- `apps/api/src/routes/**` (read-only): the route manifest source.
- New `apps/api/test/routes/tier-gates.table.test.ts`.
- `apps/api/test/routes/**`.
- `packages/service-core/test/contracts/crud-contract.ts` (new) and the entity test files.
- `scripts/check-getbyid-tests.sh`.
- `packages/seed/test/data-migrations/contract.test.ts` (new).
- `apps/admin/test/**` and `apps/admin/src/**/*.test.tsx`; `apps/web/test/**`.
- `packages/schemas/test/enums/**`, `packages/db/test/**`.
- New `scripts/check-one-test-location.ts` (admin and web ratchet).

## Design

### T-6.1 Route manifest + tier-gate table

1. **Find the existing source of truth** for a route's tier and permission. Routes are
   built with `createSimpleRoute`, `createOpenApiRoute`, `createAdminListRoute` and
   `createProtectedRoute`, which carry `requiredPermissions`.
   - Search for an existing registry first (MEMORY: search for the existing guard):
     `rg -n "requiredPermissions" apps/api/src/utils/route-factory* apps/api/src/routes | head`,
     and look for an OpenAPI document generator that already enumerates routes.
2. **Build `getRouteManifest()`, test-only, under `apps/api/test/helpers/`.** It collects
   `{ method, path, tier, requiredPermissions }` from the built app, using the OpenAPI
   registry or Hono's `app.routes`. The tier comes from the URL prefix.
3. **`tier-gates.table.test.ts`** runs one `initApp()` in `beforeAll`. For every manifest
   row it asserts:
   - **public:** a guest does not get 401;
   - **protected:** a guest gets exactly 401;
   - **admin:** a guest gets 401, and a user without the permission gets 403 (the error
     contract order).
4. **Completeness.** A row count assertion fails if the manifest is empty or shrinks by
   more than a frozen tolerance. That catches a broken collector.
5. **Mutation checks**, recorded in the ledger:
   - drop `requiredPermissions` from one admin route → the test fails;
   - move one protected route under public → the test fails.

### T-6.2 Delete the per-route gate tests the table covers

- Per api route directory, delete the tests whose only assertion is a gate status (401,
  403, or 404 for "not found as a guest"), when the table covers that route and tier.
- Keep the gate tests that assert something the table cannot: ownership 404 versus 403
  on a foreign resource, `isGuestActor`, or field-level rules.
- One directory per PR, with the ledger mapping each test to its manifest row.

### T-6.3 service-core CRUD contract

- **`crud-contract.ts`** exports
  `runCrudContract({ name, makeService, makeValidInput, makeActor, permissions })`. It
  registers a `describe` with the generic cases: create validation, the permission
  denied path, getById found and not-found, list pagination, soft delete and restore.
- **Each entity registers one call** in `test/contracts/entities.contract.test.ts` (a
  registry), or in its own file.
- **Delete the generic cases** from the 180 entity files. Keep entity-specific tests:
  hooks, normalisers, custom permission rules.
- **`check-getbyid-tests.sh`:** retarget its 3 rules to the contract registry, so every
  service extending `BaseCrudService` must appear in the registry. Or retire it, if the
  registry completeness test asserts the same. Ask before retiring a SPEC-083 guard.
- **Mutation:** break `BaseCrudService.getById`'s not-found mapping; the contract must
  fail for every entity.

### T-6.4 seed data-migration contract

- **`contract.test.ts`** iterates the migration modules (dynamic import over
  `src/data-migrations/*.ts`) and asserts the common rules, for example:
  - `meta` is valid;
  - the id matches the filename;
  - `up` is idempotent against an in-memory fake;
  - `requiresColumns` is declared when the module reads a column (where checkable).
- **Per-migration test files** keep only migration-specific behaviour. Delete their
  generic cases.
- **Coordinate with the seed dual-write guard and `packages/seed/CLAUDE.md`.** Neither
  must require a per-migration test file. If one does, update the guard in the same PR.

#### T-6.4 record (branch `spec/HOS-2807-t64`, 2026-12-13)

- **Recount on `origin/staging` `ab43995d83`.** 149 migration modules
  (`src/data-migrations/NNNN-*.ts`). The 2026-12-06 report said 165; how it counted is
  not recorded (149 plus the 15 `.data.json` companions is 164). 120 numbered
  per-migration test files, 100 unit and 20 integration; the report said 139.
- **The contract** (`packages/seed/test/data-migrations/contract.test.ts`, 309 cases)
  iterates all 149 modules (floor 149, and the same set `discoverMigrationFiles`
  loads). Per module it checks a strict `meta` (unknown group or misspelt flag fails),
  `meta.name` equal to the filename stem, an exported `up`, `requiresColumns` as
  unique physical snake_case identifiers, and `destructive: true` on any module whose
  source deletes rows. It freezes the `example`, `destructive` and `contentOnly` sets.
  It runs `up` twice over an in-memory converged-database fake
  (`__helpers__/converged-database-fake.ts`) and requires the same result and the same
  calls. Seven modules refuse that fake by design (a missing plan or system user) and
  must reject with their declared message.
- **`requiresColumns`, reverse direction, is not checked.** "This module reads a column
  the schema may drop" cannot be read off the source without parsing SQL. Example:
  `0213` reads `segment_by` through an imported helper.
- **No per-migration test file is required.** Neither `scripts/check-seed-dual-write.sh`
  nor `packages/seed/CLAUDE.md` (nor `docs/guides/seed-data-migrations.md`) requires
  one, so neither changed.
- **AC-F6-4 mutations** (scratch, never committed). All 9 fail the contract.
  - `__fixtures__/contract/0001-malformed-meta.ts` (group `requird`, key
    `destrucitve`) is rejected, and so are the name-mismatch, undeclared-delete,
    camelCase-column and missing-`up` fixtures.
  - M1: `0128` group `requird` fails shape plus 3 classification cases.
  - M2: `0089` name drift fails shape and discovery.
  - M3: `0058` `destructive` true→false fails shape (deletion signal) and destructive.
  - M4: `0079` false→true fails destructive.
  - M5: `0029` group `example` fails the example group.
  - M6: `0207` `contentOnly` off fails content-only.
  - M7: `0128` random summary fails its re-run case.
  - M8: loader pattern matches nothing, so 11 failures, floor included.
  - M9: `z.object` instead of `z.strictObject` fails the malformed-meta fixture case.

### T-6.5 api twins

- **Media admin/protected twins:** one `describe.each([adminCtx, protectedCtx])`.
- **Options and schema-enforcement per entity:** one table keyed by entity.
- **FAQ suites:** `describe.each` over the entities that have FAQs.
- **accommodation/public overlaps:** merge, keeping the union of the asserts.

### T-6.6 admin and web pairs + single-location ratchet

- **Merge each pair** (A1-A12 admin, A13-A20 web) into one file, keeping the union of the
  assertions, with the location chosen by the app's convention: admin `test/` mirrors
  `src/`.
- **`scripts/check-one-test-location.ts`** fails when a component has tests in two
  locations. The rule: same basename under `src/**` colocated and under `test/**`.
  - It carries a frozen, shrink-only allowlist.
  - It is pre-commit eligible.

### T-6.7 Enum re-lists, schema contract helper, db mock chains

- **Enum files** that only re-list literals: replace them with one
  `enums.snapshot.test.ts` that iterates the exported enums and snapshot-asserts their
  values. A changed value then shows up as one reviewed snapshot diff.
  - Keep the tests that assert behaviour, for example the naming-convention guard.
- **Schema tests repeating the same create/update/partial patterns:** add a
  `runSchemaContract` helper.
- **db mock-chain tests** that only assert builder call order: delete those whose model
  method is covered by db integration tests. Name each covering test.

### T-6.8 Re-measure and close

Measure the unit shard medians and file counts per package, check coverage on demand
for every touched package, and complete the ledger.

## Acceptance criteria

- **AC-F6-1.** `tier-gates.table.test.ts` covers ≥ 95% of manifest routes (the rest are
  allowlisted with a reason). Both T-6.1 mutations fail it.
- **AC-F6-2.** Every deleted gate test has a ledger row naming its manifest row. api unit
  file and test counts drop, and api coverage stays within G-11.
- **AC-F6-3.** The CRUD contract runs for every `BaseCrudService` subclass, and the
  registry completeness test fails when one is missing (mutation). The getById mutation
  fails the contract.
- **AC-F6-4.** The data-migration contract iterates every module, and a malformed `meta`
  fixture fails it.
- **AC-F6-5.** `check-one-test-location` runs in CI and its allowlist only shrinks.
- **AC-F6-6.** Unit shard medians and coverage per package are re-measured and within
  G-11.

## Risks and mitigations

- **R-F6-1. The manifest collector silently returns fewer routes.**
  - Mitigation: a frozen minimum count, and the completeness assertion.
- **R-F6-2. A merged pair loses an assertion.**
  - Mitigation: the PR diff must show that the union was preserved; the reviewer checks
    the assertion count per merged pair.
- **R-F6-3. Retargeting `check-getbyid-tests.sh` weakens SPEC-083.**
  - Mitigation: an owner check before retiring it.

## Rollback

Per PR, restore the deleted files from git.

## Local-resource impact

Neutral to positive: fewer files, one `initApp` per table.

## Staging-mergeability

The table or contract lands first (additive), and the deletions follow in separate PRs.

## PR plan

1. `[HOS-<F6>] test(api): one tier-gate table from the route manifest` (T-6.1)
2. `[HOS-<F6>] test(api): drop per-route gate tests covered by the tier table` (T-6.2, N batches by directory)
3. `[HOS-<F6>] test(service-core): one CRUD contract for every BaseCrudService` (T-6.3)
4. `[HOS-<F6>] test(seed): one contract for data migrations` (T-6.4)
5. `[HOS-<F6>] test(api): table-drive media, options, schema and FAQ twins` (T-6.5)
6. `[HOS-<F6>] test(admin,web): merge duplicated test pairs and ratchet one location` (T-6.6)
7. `[HOS-<F6>] test(schemas,db): enum snapshot, schema contract, drop mock-chain tests` (T-6.7)
8. `[HOS-<F6>] chore(test): close de-duplication with measurements` (T-6.8). The last PR carries `Closes HOS-<F6>`.

## Tasks

| ID | Title | Est. | Deps |
|---|---|---|---|
| T-6.1 | Route manifest + tier-gate table | L | T-0.1 |
| T-6.2 | Delete covered per-route gate tests | L | T-6.1 |
| T-6.3 | service-core CRUD contract + getById guard retarget | L | — |
| T-6.4 | seed data-migration contract | M | — |
| T-6.5 | api twins → tables | M | — |
| T-6.6 | admin/web pairs + one-location ratchet | M | — |
| T-6.7 | Enum snapshot, schema contract, db mock chains | M | — |
| T-6.8 | Re-measure + coverage + ledger | S | T-6.2 to T-6.7 |

### Verification (targeted only)

| Task | Command |
|---|---|
| T-6.1 | `pnpm --filter hospeda-api exec vitest run test/routes/tier-gates.table.test.ts` |
| T-6.3 | `pnpm --filter @repo/service-core exec vitest run test/contracts` |
| T-6.4 | `pnpm --filter @repo/seed exec vitest run test/data-migrations/contract.test.ts` |
| T-6.6 | each merged file alone; `pnpm check:one-test-location` |
| T-6.7 | `pnpm --filter @repo/schemas exec vitest run test/enums/enums.snapshot.test.ts` |

**Definition of done for every task:** its ACs are met, its ledger rows have mutation
results, and the on-demand coverage run is posted.

## Measurements (fill during implementation)

| Package | Files before | After | Unit wall (summed shards) before | After | Coverage before | After |
|---|---|---|---|---|---|---|
| api | | | | | | |
| service-core | | | | | | |
| seed | | | | | | |
| admin | | | | | | |
| web | | | | | | |
| schemas | | | | | | |

## Deletion ledger

| Deleted / merged (path > test) | Category | Justification | Mutation check | PR |
|---|---|---|---|---|
| (added, T-6.1) `apps/api/test/routes/tier-gates.table.test.ts` | T | Additive: nothing deleted. 1278 manifest rows (public 140, protected 387, admin 712, tierless 39), 96.6% covered; the rest is allowlisted in the file with a reason per entry. T-6.2 deletes against it | M1 drop `requiredPermissions` from `attraction/admin/patch.ts` → FAIL (`admin: an admin-panel user lacking the declared permission gets 403` → 500; `admin: the routes whose gate declares no permission are frozen`; `collects a manifest…`). M2a `createProtectedRoute` → `createPublicRoute` in `user/protected/ai-usage.ts` → FAIL (`protected: a guest gets exactly 401` → 400). M2b mount `protectedFeatureFlagRoutes` under `/api/v1/public/feature-flags` → FAIL (`public: a guest is never answered 401` → 401). M3 collector drops POST rows → FAIL (`collects a manifest that did not shrink past the frozen floor`) | spec/HOS-2807-t61 |
| `0058-purge-seed-example-data.test.ts > meta > declares a name matching its filename`; `0059.data-migration.test.ts > meta > declares a name matching its filename`; `0089-hos-981-qr-code-permissions.test.ts > … meta > meta.name matches the file name, which is the ledger primary key` | D | covered by `packages/seed/test/data-migrations/contract.test.ts > data-migration contract: shape > <stem> has a valid meta named after its file…` and `… discovery > iterates exactly the modules the runner discovers` | `0089` name drift: shape + discovery FAIL; `0201` name drift: same | `spec/HOS-2807-t64` (`e2624f7dc3`, `9a529c1108`) |
| `` 0058-… > meta > is in the `required` group so the prod gate does not refuse it ``; `` 0059.data-migration.test.ts > meta > is in the `required` group… `` | D | covered by `packages/seed/test/data-migrations/contract.test.ts > data-migration contract: frozen classification > only the listed modules belong to the example group` | `0059` group→example: FAIL; `0029`, `0159` group→example: FAIL | `spec/HOS-2807-t64` (`e2624f7dc3`, `9a529c1108`) |
| `0058-… > meta > is marked destructive so it needs the explicit opt-in`; `0059.data-migration.test.ts > meta > is marked destructive…`; `0010.data-migration.test.ts > … > exports the expected destructive/required meta shape`; `0038-hos-374-cut-editor-panel-access.test.ts > … meta > exports the expected destructive/required meta shape`; `0215-hos-2766-client-manager-no-user-block.test.ts > … > is a required, destructive migration (it narrows access)` | D | covered by `packages/seed/test/data-migrations/contract.test.ts > data-migration contract: frozen classification > only the listed modules are destructive` + `… shape > <stem> … declares its deletions` (deletion signal) | `0058`, `0038`, `0215` destructive true→false: shape + destructive FAIL | `spec/HOS-2807-t64` (`e2624f7dc3`, `9a529c1108`) |
| Required + non-destructive (+ name) meta cases: `0029 > … meta > is a non-destructive required-group migration named after its file`; `0030 > declares itself non-destructive and part of the required group`; `0034.data-migration > should declare a non-destructive migration`; `0035`, `0070`, `0100`, `0134`, `0159`-`0165`, `0169 > is declared non-destructive and belongs to the required group`; `0039`, `0048`, `0054`, `0062.data-migration`, `0079.data-migration`, `0089 > exports the expected required/additive meta shape`; `0079.data-migration > is NOT marked destructive — every statement is an additive upsert`; `0067`, `0072 > keeps its ledger identity`; `0095`, `0097 > is required, non-destructive, and named after its file`; `0110 > is a required additive migration with the ledger name`; `0172 > declares itself non destructive`; `0180`, `0186 > is a required, non-destructive migration`; `0185 > is required and additive`; `0201`, `0210 > is a non-destructive required migration named after its file` | D | covered by `packages/seed/test/data-migrations/contract.test.ts > data-migration contract: shape > <stem> …` (name) + `… only the listed modules belong to the example group` (group) + `… only the listed modules are destructive` (destructive false) | `0079`, `0172` destructive false→true: FAIL; `0029`, `0159` group→example: FAIL; `0201` name drift: FAIL | `spec/HOS-2807-t64` (`e2624f7dc3`, `9a529c1108`) |
| Content-only meta cases: `0187`, `0191`, `0193`, `0194`, `0202 > is content-only, so a fresh database runs it instead of baseline-stamping it`; `0192 > is content-only so a baseline stamp never skips it`; `0207 > is required, non-destructive and content-only`; `0208`, `0212 > is content-only and non destructive` | D | covered by `packages/seed/test/data-migrations/contract.test.ts > data-migration contract: frozen classification > only the listed modules are content-only` (+ destructive list for `destructive: false`) | `0207`, `0187` contentOnly off: FAIL | `spec/HOS-2807-t64` (`e2624f7dc3`, `9a529c1108`) |
