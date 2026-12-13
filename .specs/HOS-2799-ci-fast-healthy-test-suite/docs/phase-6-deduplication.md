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
| `packages/service-core/test/services/amenity/getById.test.ts` (whole file):<br>`should return an amenity by id (success)` → `test/contracts/entities.contract.test.ts > CRUD contract: AmenityService > getById > returns the row through the exact SPEC-083 read path`<br>`should return NOT_FOUND error if amenity does not exist` → `test/contracts/entities.contract.test.ts > CRUD contract: AmenityService > getById > maps a missing row to NOT_FOUND`<br>`should return INTERNAL_ERROR if model throws` → `test/contracts/entities.contract.test.ts > CRUD contract: AmenityService > getById > maps a model failure to INTERNAL_ERROR` | D | Same behaviour asserted by the named contract case for `AmenityService`, with its registry permissions (HOS-2861) | M-getbyid-notfound, M-getbyid-path, M-internal-error (see T-6.3 mutation evidence) | branch `spec/HOS-2807-t63` (PR not opened yet) |
| `packages/service-core/test/services/amenity/list.test.ts` (whole file):<br>`should return a paginated list of amenities (success)` → `test/contracts/entities.contract.test.ts > CRUD contract: AmenityService > list > forwards page and pageSize to the exact model read and returns its page`<br>`should succeed even if actor lacks AMENITY_CREATE permission (public list)` → `test/contracts/entities.contract.test.ts > CRUD contract: AmenityService > list > forwards page and pageSize to the exact model read and returns its page`<br>`should return INTERNAL_ERROR if model throws` → `test/contracts/entities.contract.test.ts > CRUD contract: AmenityService > list > maps a model failure to INTERNAL_ERROR` | D | Same behaviour asserted by the named contract case for `AmenityService`, with its registry permissions (HOS-2861) | M-internal-error, M-list-page (see T-6.3 mutation evidence) | branch `spec/HOS-2807-t63` (PR not opened yet) |
| `packages/service-core/test/services/amenity/softDelete.test.ts` (whole file):<br>`should soft delete an amenity (success)` → `test/contracts/entities.contract.test.ts > CRUD contract: AmenityService > softDelete > softDeletes an actionable row and returns count 1`<br>`should return FORBIDDEN if actor lacks AMENITY_DELETE permission` → `test/contracts/entities.contract.test.ts > CRUD contract: AmenityService > softDelete > denies an actor without the softDelete permission (FORBIDDEN, or NOT_FOUND on a foreign row)`<br>`should return NOT_FOUND if amenity does not exist` → `test/contracts/entities.contract.test.ts > CRUD contract: AmenityService > softDelete > maps a missing row to NOT_FOUND without writing`<br>`should return INTERNAL_ERROR if model throws` → `test/contracts/entities.contract.test.ts > CRUD contract: AmenityService > softDelete > maps a model write failure to INTERNAL_ERROR`<br>`should not restore an amenity that is not soft-deleted` → `test/contracts/entities.contract.test.ts > CRUD contract: AmenityService > restore > is a no-op (count 0) when the row is already in the target state`<br>`should not soft delete an amenity that is already deleted` → `test/contracts/entities.contract.test.ts > CRUD contract: AmenityService > softDelete > is a no-op (count 0) when the row is already in the target state` | D | Same behaviour asserted by the named contract case for `AmenityService`, with its registry permissions (HOS-2861) | M-internal-error, M-lifecycle-notfound, M-restore-noop, M-soft-gate, M-soft-noop, M-soft-write (see T-6.3 mutation evidence) | branch `spec/HOS-2807-t63` (PR not opened yet) |
| `packages/service-core/test/services/amenity/restore.test.ts` (whole file):<br>`should restore a soft-deleted amenity (success)` → `test/contracts/entities.contract.test.ts > CRUD contract: AmenityService > restore > restores an actionable row and returns count 1`<br>`should return FORBIDDEN if actor lacks AMENITY_UPDATE permission` → `test/contracts/entities.contract.test.ts > CRUD contract: AmenityService > restore > denies an actor without the restore permission (FORBIDDEN, or NOT_FOUND on a foreign row)`<br>`should return NOT_FOUND if amenity does not exist` → `test/contracts/entities.contract.test.ts > CRUD contract: AmenityService > restore > maps a missing row to NOT_FOUND without writing`<br>`should return INTERNAL_ERROR if model throws` → `test/contracts/entities.contract.test.ts > CRUD contract: AmenityService > restore > maps a model write failure to INTERNAL_ERROR` | D | Same behaviour asserted by the named contract case for `AmenityService`, with its registry permissions (HOS-2861) | M-lifecycle-notfound, M-restore-error, M-restore-gate, M-restore-write (see T-6.3 mutation evidence) | branch `spec/HOS-2807-t63` (PR not opened yet) |
| `packages/service-core/test/services/amenity/create.test.ts`:<br>`should return FORBIDDEN if actor lacks AMENITY_CREATE permission` → `test/contracts/entities.contract.test.ts > CRUD contract: AmenityService > create > denies an actor without the create permission (FORBIDDEN)` | D | Same behaviour asserted by the named contract case for `AmenityService`, with its registry permissions (HOS-2861) | M-create-gate (see T-6.3 mutation evidence) | branch `spec/HOS-2807-t63` (PR not opened yet) |
| `packages/service-core/test/services/feature/getById.test.ts` (whole file):<br>`should return a feature by id (success)` → `test/contracts/entities.contract.test.ts > CRUD contract: FeatureService > getById > returns the row through the exact SPEC-083 read path`<br>`should return NOT_FOUND error if feature does not exist` → `test/contracts/entities.contract.test.ts > CRUD contract: FeatureService > getById > maps a missing row to NOT_FOUND`<br>`should return INTERNAL_ERROR if model throws` → `test/contracts/entities.contract.test.ts > CRUD contract: FeatureService > getById > maps a model failure to INTERNAL_ERROR` | D | Same behaviour asserted by the named contract case for `FeatureService`, with its registry permissions (HOS-2861) | M-getbyid-notfound, M-getbyid-path, M-internal-error (see T-6.3 mutation evidence) | branch `spec/HOS-2807-t63` (PR not opened yet) |
| `packages/service-core/test/services/feature/list.test.ts` (whole file):<br>`should return a paginated list of features (success)` → `test/contracts/entities.contract.test.ts > CRUD contract: FeatureService > list > forwards page and pageSize to the exact model read and returns its page`<br>`should allow listing features without any permission (public endpoint)` → `test/contracts/entities.contract.test.ts > CRUD contract: FeatureService > list > forwards page and pageSize to the exact model read and returns its page`<br>`should return INTERNAL_ERROR if model throws` → `test/contracts/entities.contract.test.ts > CRUD contract: FeatureService > list > maps a model failure to INTERNAL_ERROR` | D | Same behaviour asserted by the named contract case for `FeatureService`, with its registry permissions (HOS-2861) | M-internal-error, M-list-page (see T-6.3 mutation evidence) | branch `spec/HOS-2807-t63` (PR not opened yet) |
| `packages/service-core/test/services/feature/softDelete.test.ts` (whole file):<br>`should soft delete a feature (success)` → `test/contracts/entities.contract.test.ts > CRUD contract: FeatureService > softDelete > softDeletes an actionable row and returns count 1`<br>`should return FORBIDDEN if actor lacks ACCOMMODATION_FEATURES_EDIT permission` → `test/contracts/entities.contract.test.ts > CRUD contract: FeatureService > softDelete > denies an actor without the softDelete permission (FORBIDDEN, or NOT_FOUND on a foreign row)`<br>`should return NOT_FOUND if feature does not exist` → `test/contracts/entities.contract.test.ts > CRUD contract: FeatureService > softDelete > maps a missing row to NOT_FOUND without writing`<br>`should return INTERNAL_ERROR if model throws` → `test/contracts/entities.contract.test.ts > CRUD contract: FeatureService > softDelete > maps a model write failure to INTERNAL_ERROR`<br>`should not soft delete a feature that is already deleted` → `test/contracts/entities.contract.test.ts > CRUD contract: FeatureService > softDelete > is a no-op (count 0) when the row is already in the target state` | D | Same behaviour asserted by the named contract case for `FeatureService`, with its registry permissions (HOS-2861) | M-internal-error, M-lifecycle-notfound, M-soft-gate, M-soft-noop, M-soft-write (see T-6.3 mutation evidence) | branch `spec/HOS-2807-t63` (PR not opened yet) |
| `packages/service-core/test/services/feature/restore.test.ts` (whole file):<br>`should restore a soft-deleted feature (success)` → `test/contracts/entities.contract.test.ts > CRUD contract: FeatureService > restore > restores an actionable row and returns count 1`<br>`should return FORBIDDEN if actor lacks ACCOMMODATION_FEATURES_EDIT permission` → `test/contracts/entities.contract.test.ts > CRUD contract: FeatureService > restore > denies an actor without the restore permission (FORBIDDEN, or NOT_FOUND on a foreign row)`<br>`should return NOT_FOUND if feature does not exist` → `test/contracts/entities.contract.test.ts > CRUD contract: FeatureService > restore > maps a missing row to NOT_FOUND without writing`<br>`should return INTERNAL_ERROR if model throws` → `test/contracts/entities.contract.test.ts > CRUD contract: FeatureService > restore > maps a model write failure to INTERNAL_ERROR` | D | Same behaviour asserted by the named contract case for `FeatureService`, with its registry permissions (HOS-2861) | M-lifecycle-notfound, M-restore-error, M-restore-gate, M-restore-write (see T-6.3 mutation evidence) | branch `spec/HOS-2807-t63` (PR not opened yet) |
| `packages/service-core/test/services/feature/create.test.ts`:<br>`should return FORBIDDEN if actor lacks ACCOMMODATION_FEATURES_EDIT permission` → `test/contracts/entities.contract.test.ts > CRUD contract: FeatureService > create > denies an actor without the create permission (FORBIDDEN)` | D | Same behaviour asserted by the named contract case for `FeatureService`, with its registry permissions (HOS-2861) | M-create-gate (see T-6.3 mutation evidence) | branch `spec/HOS-2807-t63` (PR not opened yet) |
| `packages/service-core/test/services/attraction/getById.test.ts`:<br>`should return NOT_FOUND error if attraction does not exist` → `test/contracts/entities.contract.test.ts > CRUD contract: AttractionService > getById > maps a missing row to NOT_FOUND`<br>`should return INTERNAL_ERROR if model throws` → `test/contracts/entities.contract.test.ts > CRUD contract: AttractionService > getById > maps a model failure to INTERNAL_ERROR` | D | Same behaviour asserted by the named contract case for `AttractionService`, with its registry permissions (HOS-2861) | M-getbyid-notfound, M-internal-error (see T-6.3 mutation evidence) | branch `spec/HOS-2807-t63` (PR not opened yet) |
| `packages/service-core/test/services/attraction/list.test.ts` (whole file):<br>`should return a paginated list of attractions (success)` → `test/contracts/entities.contract.test.ts > CRUD contract: AttractionService > list > forwards page and pageSize to the exact model read and returns its page`<br>`should succeed even if actor lacks permissions (public list)` → `test/contracts/entities.contract.test.ts > CRUD contract: AttractionService > list > forwards page and pageSize to the exact model read and returns its page`<br>`should return INTERNAL_ERROR if model throws` → `test/contracts/entities.contract.test.ts > CRUD contract: AttractionService > list > maps a model failure to INTERNAL_ERROR` | D | Same behaviour asserted by the named contract case for `AttractionService`, with its registry permissions (HOS-2861) | M-internal-error, M-list-page (see T-6.3 mutation evidence) | branch `spec/HOS-2807-t63` (PR not opened yet) |
| `packages/service-core/test/services/attraction/softDelete.test.ts` (whole file):<br>`should soft delete an attraction (success)` → `test/contracts/entities.contract.test.ts > CRUD contract: AttractionService > softDelete > softDeletes an actionable row and returns count 1`<br>`should return FORBIDDEN if actor lacks DESTINATION_DELETE permission` → `test/contracts/entities.contract.test.ts > CRUD contract: AttractionService > softDelete > denies an actor without the softDelete permission (FORBIDDEN, or NOT_FOUND on a foreign row)`<br>`should return NOT_FOUND if attraction does not exist` → `test/contracts/entities.contract.test.ts > CRUD contract: AttractionService > softDelete > maps a missing row to NOT_FOUND without writing`<br>`should return INTERNAL_ERROR if model throws` → `test/contracts/entities.contract.test.ts > CRUD contract: AttractionService > softDelete > maps a model write failure to INTERNAL_ERROR`<br>`should not soft delete an attraction that is already deleted` → `test/contracts/entities.contract.test.ts > CRUD contract: AttractionService > softDelete > is a no-op (count 0) when the row is already in the target state` | D | Same behaviour asserted by the named contract case for `AttractionService`, with its registry permissions (HOS-2861) | M-internal-error, M-lifecycle-notfound, M-soft-gate, M-soft-noop, M-soft-write (see T-6.3 mutation evidence) | branch `spec/HOS-2807-t63` (PR not opened yet) |
| `packages/service-core/test/services/attraction/restore.test.ts` (whole file):<br>`should restore a soft-deleted attraction (success)` → `test/contracts/entities.contract.test.ts > CRUD contract: AttractionService > restore > restores an actionable row and returns count 1`<br>`should return FORBIDDEN if actor lacks DESTINATION_UPDATE permission` → `test/contracts/entities.contract.test.ts > CRUD contract: AttractionService > restore > denies an actor without the restore permission (FORBIDDEN, or NOT_FOUND on a foreign row)`<br>`should return NOT_FOUND if attraction does not exist` → `test/contracts/entities.contract.test.ts > CRUD contract: AttractionService > restore > maps a missing row to NOT_FOUND without writing`<br>`should return INTERNAL_ERROR if model throws` → `test/contracts/entities.contract.test.ts > CRUD contract: AttractionService > restore > maps a model write failure to INTERNAL_ERROR`<br>`should not restore an attraction that is not soft-deleted` → `test/contracts/entities.contract.test.ts > CRUD contract: AttractionService > restore > is a no-op (count 0) when the row is already in the target state` | D | Same behaviour asserted by the named contract case for `AttractionService`, with its registry permissions (HOS-2861) | M-lifecycle-notfound, M-restore-error, M-restore-gate, M-restore-noop, M-restore-write (see T-6.3 mutation evidence) | branch `spec/HOS-2807-t63` (PR not opened yet) |
| `packages/service-core/test/services/attraction/create.test.ts`:<br>`should return FORBIDDEN if actor lacks DESTINATION_CREATE permission` → `test/contracts/entities.contract.test.ts > CRUD contract: AttractionService > create > denies an actor without the create permission (FORBIDDEN)` | D | Same behaviour asserted by the named contract case for `AttractionService`, with its registry permissions (HOS-2861) | M-create-gate (see T-6.3 mutation evidence) | branch `spec/HOS-2807-t63` (PR not opened yet) |
| `packages/service-core/test/services/tag/getById.test.ts`:<br>`should return NOT_FOUND error if tag does not exist` → `test/contracts/entities.contract.test.ts > CRUD contract: TagService > getById > maps a missing row to NOT_FOUND`<br>`should return INTERNAL_ERROR if model throws` → `test/contracts/entities.contract.test.ts > CRUD contract: TagService > getById > maps a model failure to INTERNAL_ERROR` | D | Same behaviour asserted by the named contract case for `TagService`, with its registry permissions (HOS-2861) | M-getbyid-notfound, M-internal-error (see T-6.3 mutation evidence) | branch `spec/HOS-2807-t63` (PR not opened yet) |
| `packages/service-core/test/services/tag/list.test.ts` (whole file):<br>`should return a paginated list of tags (success)` → `test/contracts/entities.contract.test.ts > CRUD contract: TagService > list > forwards page and pageSize to the exact model read and returns its page`<br>`should succeed for any authenticated actor (visibility scoped at service layer)` → `test/contracts/entities.contract.test.ts > CRUD contract: TagService > list > forwards page and pageSize to the exact model read and returns its page`<br>`should return INTERNAL_ERROR if model throws` → `test/contracts/entities.contract.test.ts > CRUD contract: TagService > list > maps a model failure to INTERNAL_ERROR` | D | Same behaviour asserted by the named contract case for `TagService`, with its registry permissions (HOS-2861) | M-internal-error, M-list-page (see T-6.3 mutation evidence) | branch `spec/HOS-2807-t63` (PR not opened yet) |
| `packages/service-core/test/services/tag/create.test.ts`:<br>`should return FORBIDDEN if actor lacks TAG_SYSTEM_CREATE` → `test/contracts/entities.contract.test.ts > CRUD contract: TagService > create > denies an actor without the create permission (FORBIDDEN)` | D | Same behaviour asserted by the named contract case for `TagService`, with its registry permissions (HOS-2861) | M-create-gate (see T-6.3 mutation evidence) | branch `spec/HOS-2807-t63` (PR not opened yet) |
| `packages/service-core/test/services/eventOrganizer/getById.test.ts` (whole file):<br>`returns the event organizer if found` → `test/contracts/entities.contract.test.ts > CRUD contract: EventOrganizerService > getById > returns the row through the exact SPEC-083 read path`<br>`returns error if not found` → `test/contracts/entities.contract.test.ts > CRUD contract: EventOrganizerService > getById > maps a missing row to NOT_FOUND`<br>`returns error if model.findById throws` → `test/contracts/entities.contract.test.ts > CRUD contract: EventOrganizerService > getById > maps a model failure to INTERNAL_ERROR` | D | Same behaviour asserted by the named contract case for `EventOrganizerService`, with its registry permissions (HOS-2861) | M-getbyid-notfound, M-getbyid-path, M-internal-error (see T-6.3 mutation evidence) | branch `spec/HOS-2807-t63` (PR not opened yet) |
| `packages/service-core/test/services/eventOrganizer/list.test.ts` (whole file):<br>`should return a paginated list of event organizers (success)` → `test/contracts/entities.contract.test.ts > CRUD contract: EventOrganizerService > list > forwards page and pageSize to the exact model read and returns its page`<br>`should return UNAUTHORIZED if actor is null` → `test/contracts/entities.contract.test.ts > CRUD contract: EventOrganizerService > list > rejects a missing actor with UNAUTHORIZED before reading`<br>`should return INTERNAL_ERROR if model throws` → `test/contracts/entities.contract.test.ts > CRUD contract: EventOrganizerService > list > maps a model failure to INTERNAL_ERROR` | D | Same behaviour asserted by the named contract case for `EventOrganizerService`, with its registry permissions (HOS-2861) | M-actor, M-internal-error, M-list-page (see T-6.3 mutation evidence) | branch `spec/HOS-2807-t63` (PR not opened yet) |
| `packages/service-core/test/services/eventOrganizer/softDelete.test.ts` (whole file):<br>`should soft delete an event organizer (success)` → `test/contracts/entities.contract.test.ts > CRUD contract: EventOrganizerService > softDelete > softDeletes an actionable row and returns count 1`<br>`should return 0 if already deleted` → `test/contracts/entities.contract.test.ts > CRUD contract: EventOrganizerService > softDelete > is a no-op (count 0) when the row is already in the target state`<br>`should return FORBIDDEN if actor lacks permission` → `test/contracts/entities.contract.test.ts > CRUD contract: EventOrganizerService > softDelete > denies an actor without the softDelete permission (FORBIDDEN, or NOT_FOUND on a foreign row)`<br>`should return INTERNAL_ERROR if model throws` → `test/contracts/entities.contract.test.ts > CRUD contract: EventOrganizerService > softDelete > maps a model write failure to INTERNAL_ERROR` | D | Same behaviour asserted by the named contract case for `EventOrganizerService`, with its registry permissions (HOS-2861) | M-internal-error, M-soft-gate, M-soft-noop, M-soft-write (see T-6.3 mutation evidence) | branch `spec/HOS-2807-t63` (PR not opened yet) |
| `packages/service-core/test/services/eventOrganizer/restore.test.ts` (whole file):<br>`should restore a soft-deleted event organizer (success)` → `test/contracts/entities.contract.test.ts > CRUD contract: EventOrganizerService > restore > restores an actionable row and returns count 1`<br>`should return 0 if already restored` → `test/contracts/entities.contract.test.ts > CRUD contract: EventOrganizerService > restore > is a no-op (count 0) when the row is already in the target state`<br>`should return FORBIDDEN if actor lacks permission` → `test/contracts/entities.contract.test.ts > CRUD contract: EventOrganizerService > restore > denies an actor without the restore permission (FORBIDDEN, or NOT_FOUND on a foreign row)`<br>`should return INTERNAL_ERROR if model throws` → `test/contracts/entities.contract.test.ts > CRUD contract: EventOrganizerService > restore > maps a model write failure to INTERNAL_ERROR` | D | Same behaviour asserted by the named contract case for `EventOrganizerService`, with its registry permissions (HOS-2861) | M-restore-error, M-restore-gate, M-restore-noop, M-restore-write (see T-6.3 mutation evidence) | branch `spec/HOS-2807-t63` (PR not opened yet) |
| `packages/service-core/test/services/eventOrganizer/create.test.ts`:<br>`returns error if actor lacks permission` → `test/contracts/entities.contract.test.ts > CRUD contract: EventOrganizerService > create > denies an actor without the create permission (FORBIDDEN)` | D | Same behaviour asserted by the named contract case for `EventOrganizerService`, with its registry permissions (HOS-2861) | M-create-gate (see T-6.3 mutation evidence) | branch `spec/HOS-2807-t63` (PR not opened yet) |
| `packages/service-core/test/services/eventLocation/getById.test.ts` (whole file):<br>`should return an event location by id (success)` → `test/contracts/entities.contract.test.ts > CRUD contract: EventLocationService > getById > returns the row through the exact SPEC-083 read path`<br>`should return NOT_FOUND error if event location does not exist` → `test/contracts/entities.contract.test.ts > CRUD contract: EventLocationService > getById > maps a missing row to NOT_FOUND`<br>`should return INTERNAL_ERROR if model throws` → `test/contracts/entities.contract.test.ts > CRUD contract: EventLocationService > getById > maps a model failure to INTERNAL_ERROR` | D | Same behaviour asserted by the named contract case for `EventLocationService`, with its registry permissions (HOS-2861) | M-getbyid-notfound, M-getbyid-path, M-internal-error (see T-6.3 mutation evidence) | branch `spec/HOS-2807-t63` (PR not opened yet) |
| `packages/service-core/test/services/eventLocation/list.test.ts` (whole file):<br>`should return a paginated list of event locations (success)` → `test/contracts/entities.contract.test.ts > CRUD contract: EventLocationService > list > forwards page and pageSize to the exact model read and returns its page`<br>`should return FORBIDDEN if actor is null` → `test/contracts/entities.contract.test.ts > CRUD contract: EventLocationService > list > rejects a missing actor with UNAUTHORIZED before reading`<br>`should return INTERNAL_ERROR if model throws` → `test/contracts/entities.contract.test.ts > CRUD contract: EventLocationService > list > maps a model failure to INTERNAL_ERROR` | D | Same behaviour asserted by the named contract case for `EventLocationService`, with its registry permissions (HOS-2861) | M-actor, M-internal-error, M-list-page (see T-6.3 mutation evidence) | branch `spec/HOS-2807-t63` (PR not opened yet) |
| `packages/service-core/test/services/eventLocation/softDelete.test.ts` (whole file):<br>`should soft delete an event location (success)` → `test/contracts/entities.contract.test.ts > CRUD contract: EventLocationService > softDelete > softDeletes an actionable row and returns count 1`<br>`should return 0 if already deleted` → `test/contracts/entities.contract.test.ts > CRUD contract: EventLocationService > softDelete > is a no-op (count 0) when the row is already in the target state`<br>`should return FORBIDDEN if actor lacks permission` → `test/contracts/entities.contract.test.ts > CRUD contract: EventLocationService > softDelete > denies an actor without the softDelete permission (FORBIDDEN, or NOT_FOUND on a foreign row)`<br>`should return INTERNAL_ERROR if model throws` → `test/contracts/entities.contract.test.ts > CRUD contract: EventLocationService > softDelete > maps a model write failure to INTERNAL_ERROR` | D | Same behaviour asserted by the named contract case for `EventLocationService`, with its registry permissions (HOS-2861) | M-internal-error, M-soft-gate, M-soft-noop, M-soft-write (see T-6.3 mutation evidence) | branch `spec/HOS-2807-t63` (PR not opened yet) |
| `packages/service-core/test/services/eventLocation/restore.test.ts` (whole file):<br>`should restore a soft-deleted event location (success)` → `test/contracts/entities.contract.test.ts > CRUD contract: EventLocationService > restore > restores an actionable row and returns count 1`<br>`should return 0 if already restored` → `test/contracts/entities.contract.test.ts > CRUD contract: EventLocationService > restore > is a no-op (count 0) when the row is already in the target state`<br>`should return FORBIDDEN if actor lacks permission` → `test/contracts/entities.contract.test.ts > CRUD contract: EventLocationService > restore > denies an actor without the restore permission (FORBIDDEN, or NOT_FOUND on a foreign row)`<br>`should return INTERNAL_ERROR if model throws` → `test/contracts/entities.contract.test.ts > CRUD contract: EventLocationService > restore > maps a model write failure to INTERNAL_ERROR` | D | Same behaviour asserted by the named contract case for `EventLocationService`, with its registry permissions (HOS-2861) | M-restore-error, M-restore-gate, M-restore-noop, M-restore-write (see T-6.3 mutation evidence) | branch `spec/HOS-2807-t63` (PR not opened yet) |
| `packages/service-core/test/services/eventLocation/create.test.ts`:<br>`returns error if actor lacks permission` → `test/contracts/entities.contract.test.ts > CRUD contract: EventLocationService > create > denies an actor without the create permission (FORBIDDEN)` | D | Same behaviour asserted by the named contract case for `EventLocationService`, with its registry permissions (HOS-2861) | M-create-gate (see T-6.3 mutation evidence) | branch `spec/HOS-2807-t63` (PR not opened yet) |
| `packages/service-core/test/services/event/create.test.ts`:<br>`should return FORBIDDEN if actor lacks permission` → `test/contracts/entities.contract.test.ts > CRUD contract: EventService > create > denies an actor without the create permission (FORBIDDEN)`<br>`should return VALIDATION_ERROR for invalid input` → `test/contracts/entities.contract.test.ts > CRUD contract: EventService > create > rejects an invalid payload with VALIDATION_ERROR before any write` | D | Same behaviour asserted by the named contract case for `EventService`, with its registry permissions (HOS-2861) | M-create-gate, M-validation (see T-6.3 mutation evidence) | branch `spec/HOS-2807-t63` (PR not opened yet) |
| `packages/service-core/test/services/event/getById.test.ts`:<br>`should return NOT_FOUND if event does not exist` → `test/contracts/entities.contract.test.ts > CRUD contract: EventService > getById > maps a missing row to NOT_FOUND`<br>`should return INTERNAL_ERROR if model.findOneWithRelations throws` → `test/contracts/entities.contract.test.ts > CRUD contract: EventService > getById > maps a model failure to INTERNAL_ERROR` | D | Same behaviour asserted by the named contract case for `EventService`, with its registry permissions (HOS-2861) | M-getbyid-notfound, M-internal-error (see T-6.3 mutation evidence) | branch `spec/HOS-2807-t63` (PR not opened yet) |
| `packages/service-core/test/services/event/list.test.ts`:<br>`should return paginated events (success)` → `test/contracts/entities.contract.test.ts > CRUD contract: EventService > list > forwards page and pageSize to the exact model read and returns its page`<br>`should return success even if actor has no specific permissions` → `test/contracts/entities.contract.test.ts > CRUD contract: EventService > list > forwards page and pageSize to the exact model read and returns its page`<br>`should return INTERNAL_ERROR if model.findAll throws` → `test/contracts/entities.contract.test.ts > CRUD contract: EventService > list > maps a model failure to INTERNAL_ERROR` | D | Same behaviour asserted by the named contract case for `EventService`, with its registry permissions (HOS-2861) | M-internal-error, M-list-page (see T-6.3 mutation evidence) | branch `spec/HOS-2807-t63` (PR not opened yet) |
| `packages/service-core/test/services/event/softDelete.test.ts`:<br>`should soft delete an event (success)` → `test/contracts/entities.contract.test.ts > CRUD contract: EventService > softDelete > softDeletes an actionable row and returns count 1`<br>`should return FORBIDDEN if actor lacks permission` → `test/contracts/entities.contract.test.ts > CRUD contract: EventService > softDelete > denies an actor without the softDelete permission (FORBIDDEN, or NOT_FOUND on a foreign row)` + `test/contracts/entities.contract.test.ts > CRUD contract: EventService > softDelete > refuses the row's own owner without the softDelete permission (FORBIDDEN)`<br>`should return NOT_FOUND if event does not exist` → `test/contracts/entities.contract.test.ts > CRUD contract: EventService > softDelete > maps a missing row to NOT_FOUND without writing`<br>`should return count 0 if event is already deleted` → `test/contracts/entities.contract.test.ts > CRUD contract: EventService > softDelete > is a no-op (count 0) when the row is already in the target state`<br>`should return INTERNAL_ERROR if model.softDelete throws` → `test/contracts/entities.contract.test.ts > CRUD contract: EventService > softDelete > maps a model write failure to INTERNAL_ERROR` | D | Same behaviour asserted by the named contract case for `EventService`, with its registry permissions (HOS-2861) | M-internal-error, M-lifecycle-notfound, M-owner-bypass, M-soft-gate, M-soft-noop, M-soft-write (see T-6.3 mutation evidence) | branch `spec/HOS-2807-t63` (PR not opened yet) |
| `packages/service-core/test/services/event/restore.test.ts`:<br>`should restore an event (success, deleted)` → `test/contracts/entities.contract.test.ts > CRUD contract: EventService > restore > restores an actionable row and returns count 1`<br>`should return FORBIDDEN if actor lacks permission` → `test/contracts/entities.contract.test.ts > CRUD contract: EventService > restore > denies an actor without the restore permission (FORBIDDEN, or NOT_FOUND on a foreign row)` + `test/contracts/entities.contract.test.ts > CRUD contract: EventService > restore > refuses the row's own owner without the restore permission (FORBIDDEN)`<br>`should return NOT_FOUND if event does not exist` → `test/contracts/entities.contract.test.ts > CRUD contract: EventService > restore > maps a missing row to NOT_FOUND without writing`<br>`should return count 0 if event is not deleted` → `test/contracts/entities.contract.test.ts > CRUD contract: EventService > restore > is a no-op (count 0) when the row is already in the target state`<br>`should return INTERNAL_ERROR if model.restore throws` → `test/contracts/entities.contract.test.ts > CRUD contract: EventService > restore > maps a model write failure to INTERNAL_ERROR` | D | Same behaviour asserted by the named contract case for `EventService`, with its registry permissions (HOS-2861) | M-lifecycle-notfound, M-owner-bypass, M-restore-error, M-restore-gate, M-restore-noop, M-restore-write (see T-6.3 mutation evidence) | branch `spec/HOS-2807-t63` (PR not opened yet) |

### T-6.3 mutation evidence (HOS-2861)

Each mutation was applied to `packages/service-core/src` in the working tree, run
against `test/contracts/entities.contract.test.ts` alone (`CI=true`), and reverted from
a backup; none was committed. The count is the number of registered services whose
covering case failed. It equals the number of services that run that case: the rest
declare it `notApplicable`, with a reason, in their registry entry. Baseline:
1011 passed, 4 skipped (1031 passed once the owner-refusal case landed).

| ID | Mutation | Contract case that failed | Services failing |
|---|---|---|---|
| M-getbyid-notfound | `base.crud.read.ts` getById returns the missing row instead of `entityNotFoundError` | `getById > maps a missing row to NOT_FOUND` | 51 / 51 |
| M-getbyid-path | getById always takes `findOne` | `getById > returns the row through the exact SPEC-083 read path` | 20 (every service with relations) |
| M-internal-error | `base.service.ts` maps an unexpected error to NOT_FOUND | `getById` / `list` / `softDelete > maps a model (write) failure to INTERNAL_ERROR` | 51 / 50 / 44 |
| M-restore-error | restore maps a `model.restore` failure to NOT_FOUND | `restore > maps a model write failure to INTERNAL_ERROR` | 47 |
| M-actor | `validateActor` accepts a missing actor | `create` / `getById` / `list > rejects a missing actor with UNAUTHORIZED` | 44 / 51 / 50 |
| M-validation | schema failures are ignored | `create > rejects an invalid payload with VALIDATION_ERROR before any write` | 44 |
| M-create-gate | create skips `_canCreate` | `create > denies an actor without the create permission (FORBIDDEN)` | 38 |
| M-list-gate | list skips `_canList` | `list > denies an actor without the list permission (FORBIDDEN)` | 29 |
| M-list-page | list forwards `page: 1` | `list > forwards page and pageSize to the exact model read and returns its page` | 50 |
| M-soft-noop | softDelete writes an already-deleted row | `softDelete > is a no-op (count 0) when the row is already in the target state` | 44 |
| M-soft-gate | softDelete skips `_canSoftDelete` | `softDelete > denies an actor without the softDelete permission (FORBIDDEN, or NOT_FOUND on a foreign row)` | 44 |
| M-soft-write | softDelete drops the actor id from `model.softDelete` | `softDelete > softDeletes an actionable row and returns count 1` | 42 |
| M-restore-noop | restore writes a row that is not deleted | `restore > is a no-op (count 0) when the row is already in the target state` | 47 |
| M-restore-gate | restore skips `_canRestore` | `restore > denies an actor without the restore permission (FORBIDDEN, or NOT_FOUND on a foreign row)` | 47 |
| M-restore-write | restore reports `count 0` after writing | `restore > restores an actionable row and returns count 1` | 45 |
| M-lifecycle-notfound | `validateEntity` returns a missing row | `softDelete` / `restore > maps a missing row to NOT_FOUND without writing` | 44 / 47 |
| M-owner-bypass | `_assertWritePermission` skips the permission hook when the actor owns the row | `softDelete` / `restore > refuses the row's own owner without the … permission (FORBIDDEN)` | 9 / 11 (every gated service with owned rows that does not opt out) |

Rules for what was deleted and what was kept:

- A per-entity case is deleted only when a named contract case asserts the same
  behaviour for that same service, with the same permission set as its registry entry.
- Kept: create success and create model errors (the contract has no such case);
  validation cases that exercise one schema rule (the contract only sends an invalid
  payload); getById denied-view cases (the contract has no such case); hooks,
  normalisers, slug generation, custom permission rules; anything declared
  `notApplicable` for that service.
- When a `getById.test.ts` keeps an entity-specific case, its success case also stays:
  `scripts/check-getbyid-tests.sh` (SPEC-083) requires the read-path assertion in every
  `getById.test.ts`.
- Per-entity softDelete/restore "model throws" cases make the row READ fail, while the
  contract makes the WRITE fail. Both reach the same `runWithLoggingAndValidation` catch
  that M-internal-error breaks (it also fails every `getById` and `list` model-failure
  case), so the row maps to the write-failure case of the same operation.
