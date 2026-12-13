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

T-6.2 recount on `origin/staging` 0085b53fcd (TypeScript AST over every `it`/`test` in
`apps/api/test/**/*.test.ts`, minus `test/integration/{post,event,destination}`): 13580
tests in 1732 files. 457 tests in 205 files assert nothing but a gate status (401: 158,
403: 130, 404: 167, two mixed); 880 more assert a gate status plus something else (an
error code, a mock not called, a DB row) and are kept. The table asserts no 404, so the
167 status-404 tests are kept, and a 403 whose actor holds a sibling permission (it pins
WHICH permission the gate needs, which the table does not) is kept too.

T-6.2 rows name each deleted test with its manifest row and the table check that covers
it: `guest-protected` / `guest-admin` = `<tier>: a guest gets exactly 401`; `lacks` =
`admin: an admin-panel user lacking the declared permission gets 403`; `noadmin` =
`admin: a signed-in user without admin access gets 403`.

Protected 403s are NOT deleted. `protected: a signed-in user without the declared
permission gets 403` only checks protected rows that still declare a permission, and
unlike the admin side no frozen set pins which ones do: dropping `requiredPermissions`
from `host-trade/protected/list.ts` left the table green (measured), while the per-route
403 test would fail. Freezing the 69 protected-with-permission rows, as the admin rows
are, would make those tests deletable.

| Deleted / merged (path > test) | Category | Justification | Mutation check | PR |
|---|---|---|---|---|
| (added, T-6.1) `apps/api/test/routes/tier-gates.table.test.ts` | T | Additive: nothing deleted. 1278 manifest rows (public 140, protected 387, admin 712, tierless 39), 96.6% covered; the rest is allowlisted in the file with a reason per entry. T-6.2 deletes against it | M1 drop `requiredPermissions` from `attraction/admin/patch.ts` → FAIL (`admin: an admin-panel user lacking the declared permission gets 403` → 500; `admin: the routes whose gate declares no permission are frozen`; `collects a manifest…`). M2a `createProtectedRoute` → `createPublicRoute` in `user/protected/ai-usage.ts` → FAIL (`protected: a guest gets exactly 401` → 400). M2b mount `protectedFeatureFlagRoutes` under `/api/v1/public/feature-flags` → FAIL (`public: a guest is never answered 401` → 401). M3 collector drops POST rows → FAIL (`collects a manifest that did not shrink past the frozen floor`) | spec/HOS-2807-t61 |
| `apps/api/test/routes/tag/admin-entity-tags.test.ts` > should return 401 without authentication (`GET /api/v1/admin/entities/:type/:id/tags`, guest-admin); AC-007-02: should return 403 without TAG_VIEW_ALL_ASSIGNMENTS permission (`GET /api/v1/admin/entities/:type/:id/tags`, lacks); should return 403 without TAG_ASSIGN_VIEW permission (`GET /api/v1/admin/entities/:type/:id/tags/own`, lacks) | T | Gate-only; `tier-gates.table.test.ts` > `admin: a guest gets exactly 401`, `admin: an admin-panel user lacking the declared permission gets 403` on the named rows | M-tag: drop `requiredPermissions` from `src/routes/tag/user-tag/admin/internal/list.ts` → table FAIL (`GET /api/v1/admin/tags/internal -> 200`; frozen set). Guest 401: T-6.1 M2a | spec/HOS-2807-t62 |
| `apps/api/test/routes/tag/admin-internal.test.ts` > should return 401 without authentication (`GET /api/v1/admin/tags/internal`, guest-admin); should return 403 without TAG_INTERNAL_VIEW permission (`GET /api/v1/admin/tags/internal`, lacks); should return 403 without TAG_INTERNAL_VIEW (`GET /api/v1/admin/tags/internal/:id/impact`, lacks) | T | Gate-only; `tier-gates.table.test.ts` > `admin: a guest gets exactly 401`, `admin: an admin-panel user lacking the declared permission gets 403` on the named rows | M-tag: drop `requiredPermissions` from `src/routes/tag/user-tag/admin/internal/list.ts` → table FAIL (`GET /api/v1/admin/tags/internal -> 200`; frozen set). Guest 401: T-6.1 M2a | spec/HOS-2807-t62 |
| `apps/api/test/routes/tag/admin-own.test.ts` > should return 401 without authentication (`GET /api/v1/admin/tags/own/quota`, guest-admin); should return 403 without TAG_USER_VIEW_OWN permission (`GET /api/v1/admin/tags/own/quota`, lacks); should return 403 without TAG_USER_VIEW_OWN permission (`GET /api/v1/admin/tags/own`, lacks); should return 403 without TAG_USER_VIEW_OWN permission (`GET /api/v1/admin/tags/own/:id/impact`, lacks) | T | Gate-only; `tier-gates.table.test.ts` > `admin: a guest gets exactly 401`, `admin: an admin-panel user lacking the declared permission gets 403` on the named rows | M-tag: drop `requiredPermissions` from `src/routes/tag/user-tag/admin/internal/list.ts` → table FAIL (`GET /api/v1/admin/tags/internal -> 200`; frozen set). Guest 401: T-6.1 M2a | spec/HOS-2807-t62 |
| `apps/api/test/routes/tag/admin-system.test.ts` > should return 401 without authentication (`GET /api/v1/admin/tags/system`, guest-admin); should return 403 without TAG_SYSTEM_VIEW permission (`GET /api/v1/admin/tags/system`, lacks); should return 403 without TAG_SYSTEM_VIEW (`GET /api/v1/admin/tags/system/:id/impact`, lacks) | T | Gate-only; `tier-gates.table.test.ts` > `admin: a guest gets exactly 401`, `admin: an admin-panel user lacking the declared permission gets 403` on the named rows | M-tag: drop `requiredPermissions` from `src/routes/tag/user-tag/admin/internal/list.ts` → table FAIL (`GET /api/v1/admin/tags/internal -> 200`; frozen set). Guest 401: T-6.1 M2a | spec/HOS-2807-t62 |
| `apps/api/test/routes/tag/admin-user-moderation.test.ts` > should return 401 without authentication (`GET /api/v1/admin/tags/user`, guest-admin); should return 403 without TAG_VIEW_ALL_USER_TAGS permission (`GET /api/v1/admin/tags/user`, lacks) | T | Gate-only; `tier-gates.table.test.ts` > `admin: a guest gets exactly 401`, `admin: an admin-panel user lacking the declared permission gets 403` on the named rows | M-tag: drop `requiredPermissions` from `src/routes/tag/user-tag/admin/internal/list.ts` → table FAIL (`GET /api/v1/admin/tags/internal -> 200`; frozen set). Guest 401: T-6.1 M2a | spec/HOS-2807-t62 |
| `apps/api/test/routes/tag/post-tag.test.ts` > returns 403 without POST_TAG_VIEW permission (`GET /api/v1/admin/posts/tags`, lacks); returns 403 without POST_TAG_VIEW permission (`GET /api/v1/admin/posts/tags/:id/impact`, lacks); returns 403 without POST_TAG_VIEW permission (`GET /api/v1/admin/posts/tags/:id`, lacks) | T | Gate-only; `tier-gates.table.test.ts` > `admin: an admin-panel user lacking the declared permission gets 403` on the named rows | M-tag: drop `requiredPermissions` from `src/routes/tag/user-tag/admin/internal/list.ts` → table FAIL (`GET /api/v1/admin/tags/internal -> 200`; frozen set). Guest 401: T-6.1 M2a | spec/HOS-2807-t62 |
| `apps/api/test/routes/experience/experience.routes.test.ts` > returns 401 when unauthenticated (`GET /api/v1/protected/experiences/:id`, guest-protected); returns 401 when unauthenticated (`PATCH /api/v1/protected/experiences/:id`, guest-protected); returns 401 when unauthenticated (`POST /api/v1/protected/experiences/:experienceId/reviews`, guest-protected); POST /:id/faqs answers 401 to an unauthenticated request (`POST /api/v1/protected/experiences/:id/faqs`, guest-protected); PUT /:id/faqs/reorder answers 401 to an unauthenticated request (`PUT /api/v1/protected/experiences/:id/faqs/reorder`, guest-protected); returns 401 when unauthenticated (`GET /api/v1/admin/experiences`, guest-admin); answers 403 to a non-admin-panel user (`GET /api/v1/admin/experiences`, noadmin); returns 403 when missing EXPERIENCE_VIEW_ALL (`POST /api/v1/admin/experiences/batch`, lacks); returns 403 when missing EXPERIENCE_VIEW_ALL (`GET /api/v1/admin/experiences/:id`, lacks); returns 403 when missing EXPERIENCE_EDIT_ALL (`POST /api/v1/admin/experiences/:id/assign-owner`, lacks); GET /:id/faqs returns 403 when missing EXPERIENCE_VIEW_ALL (`GET /api/v1/admin/experiences/:id/faqs`, lacks); GET /reviews returns 403 when missing EXPERIENCE_MODERATE_REVIEW (`GET /api/v1/admin/experiences/reviews`, lacks); POST /reviews/:id/moderate returns 403 when missing EXPERIENCE_MODERATE_REVIEW (`POST /api/v1/admin/experiences/reviews/:id/moderate`, lacks); DELETE /reviews/:id returns 403 when missing EXPERIENCE_MODERATE_REVIEW (`DELETE /api/v1/admin/experiences/reviews/:id`, lacks) | T | Gate-only; `tier-gates.table.test.ts` > `admin: a guest gets exactly 401`, `protected: a guest gets exactly 401`, `admin: an admin-panel user lacking the declared permission gets 403`, `admin: a signed-in user without admin access gets 403` on the named rows | M-exp1: drop `anyOfPermissions` from `src/routes/experience/reviews/admin/list.ts` → table FAIL (`GET /api/v1/admin/experiences/reviews -> 500`; frozen set). M-exp2: `protected/listMine.ts` built with `createPublicRoute` → table FAIL (`GET /api/v1/protected/experiences/mine -> 200`) | spec/HOS-2807-t62 |
| `apps/api/test/routes/experience/admin/media.test.ts` > POST /media — returns 401/403 when no auth headers are provided (`POST /api/v1/admin/experiences/:id/media`, guest-admin); DELETE /media/:mediaId — returns 401/403 when no auth headers are provided (`DELETE /api/v1/admin/experiences/:id/media/:mediaId`, guest-admin) | T | Gate-only; `tier-gates.table.test.ts` > `admin: a guest gets exactly 401` on the named rows | M-exp1: drop `anyOfPermissions` from `src/routes/experience/reviews/admin/list.ts` → table FAIL (`GET /api/v1/admin/experiences/reviews -> 500`; frozen set). M-exp2: `protected/listMine.ts` built with `createPublicRoute` → table FAIL (`GET /api/v1/protected/experiences/mine -> 200`) | spec/HOS-2807-t62 |
| `apps/api/test/routes/experience/protected/listMine.test.ts` > should return 401 for unauthenticated request (`GET /api/v1/protected/experiences/mine`, guest-protected) | T | Gate-only; `tier-gates.table.test.ts` > `protected: a guest gets exactly 401` on the named rows | M-exp1: drop `anyOfPermissions` from `src/routes/experience/reviews/admin/list.ts` → table FAIL (`GET /api/v1/admin/experiences/reviews -> 500`; frozen set). M-exp2: `protected/listMine.ts` built with `createPublicRoute` → table FAIL (`GET /api/v1/protected/experiences/mine -> 200`) | spec/HOS-2807-t62 |
| `apps/api/test/routes/venue/admin/admin-venue.test.ts` > returns 401 when no auth headers are provided (`GET /api/v1/admin/venues`, guest-admin); returns 401 when no auth headers are provided (`POST /api/v1/admin/venues`, guest-admin); returns 401 when no auth headers are provided (`POST /api/v1/admin/venues/reviews/:id/moderate`, guest-admin); returns 403 when actor lacks VENUE_MODERATE_REVIEW (`POST /api/v1/admin/venues/reviews/:id/moderate`, lacks); returns 401 when no auth headers are provided (`POST /api/v1/admin/venues/:id/assign-owner`, guest-admin); returns 403 when actor lacks VENUE_EDIT_ALL (`POST /api/v1/admin/venues/:id/assign-owner`, lacks) | T | Gate-only; `tier-gates.table.test.ts` > `admin: a guest gets exactly 401`, `admin: an admin-panel user lacking the declared permission gets 403` on the named rows | M-venue: drop `anyOfPermissions` from `src/routes/venue/admin/assignOwner.ts` → table FAIL (`POST /api/v1/admin/venues/:id/assign-owner -> 400`; frozen set) | spec/HOS-2807-t62 |
| `apps/api/test/routes/venue/admin/media.test.ts` > POST /media — returns 401/403 when no auth headers are provided (`POST /api/v1/admin/venues/:id/media`, guest-admin); DELETE /media/:mediaId — returns 401/403 when no auth headers are provided (`DELETE /api/v1/admin/venues/:id/media/:mediaId`, guest-admin) | T | Gate-only; `tier-gates.table.test.ts` > `admin: a guest gets exactly 401` on the named rows | M-venue: drop `anyOfPermissions` from `src/routes/venue/admin/assignOwner.ts` → table FAIL (`POST /api/v1/admin/venues/:id/assign-owner -> 400`; frozen set) | spec/HOS-2807-t62 |
| `apps/api/test/routes/venue/protected/createReview.test.ts` > should return 401 for unauthenticated request (`POST /api/v1/protected/venues/:venueId/reviews`, guest-protected) | T | Gate-only; `tier-gates.table.test.ts` > `protected: a guest gets exactly 401` on the named rows | M-venue: drop `anyOfPermissions` from `src/routes/venue/admin/assignOwner.ts` → table FAIL (`POST /api/v1/admin/venues/:id/assign-owner -> 400`; frozen set) | spec/HOS-2807-t62 |
| `apps/api/test/routes/venue/protected/getById.test.ts` > returns 401 for unauthenticated requests (`GET /api/v1/protected/venues/:id`, guest-protected) | T | Gate-only; `tier-gates.table.test.ts` > `protected: a guest gets exactly 401` on the named rows | M-venue: drop `anyOfPermissions` from `src/routes/venue/admin/assignOwner.ts` → table FAIL (`POST /api/v1/admin/venues/:id/assign-owner -> 400`; frozen set) | spec/HOS-2807-t62 |
| `apps/api/test/routes/venue/protected/listMine.test.ts` > should return 401 for unauthenticated request (`GET /api/v1/protected/venues/mine`, guest-protected) | T | Gate-only; `tier-gates.table.test.ts` > `protected: a guest gets exactly 401` on the named rows | M-venue: drop `anyOfPermissions` from `src/routes/venue/admin/assignOwner.ts` → table FAIL (`POST /api/v1/admin/venues/:id/assign-owner -> 400`; frozen set) | spec/HOS-2807-t62 |
| `apps/api/test/routes/venue/protected/patch.test.ts` > should return 401 for unauthenticated request (`PATCH /api/v1/protected/venues/:id`, guest-protected) | T | Gate-only; `tier-gates.table.test.ts` > `protected: a guest gets exactly 401` on the named rows | M-venue: drop `anyOfPermissions` from `src/routes/venue/admin/assignOwner.ts` → table FAIL (`POST /api/v1/admin/venues/:id/assign-owner -> 400`; frozen set) | spec/HOS-2807-t62 |
| `apps/api/test/routes/host-trade/admin.test.ts` > returns 403 for an actor WITHOUT HOST_TRADE_VIEW_ALL (`GET /api/v1/admin/host-trades`, lacks); returns 403 for an actor WITHOUT HOST_TRADE_VIEW_ALL (`GET /api/v1/admin/host-trades/:id`, lacks); returns 403 for an actor WITHOUT HOST_TRADE_CREATE (`POST /api/v1/admin/host-trades`, lacks); returns 403 for an actor WITHOUT HOST_TRADE_UPDATE (`PUT /api/v1/admin/host-trades/:id`, lacks); returns 403 for an actor WITHOUT HOST_TRADE_UPDATE (`PATCH /api/v1/admin/host-trades/:id`, lacks); returns 403 for an actor WITHOUT HOST_TRADE_DELETE (`DELETE /api/v1/admin/host-trades/:id`, lacks); returns 403 for an actor WITHOUT HOST_TRADE_RESTORE (`POST /api/v1/admin/host-trades/:id/restore`, lacks); returns 403 for an actor WITHOUT HOST_TRADE_HARD_DELETE (`DELETE /api/v1/admin/host-trades/:id/hard`, lacks) | T | Gate-only; `tier-gates.table.test.ts` > `admin: an admin-panel user lacking the declared permission gets 403` on the named rows | M-ht: drop `requiredPermissions` from `src/routes/host-trade/admin/hardDelete.ts` → table FAIL (`DELETE /api/v1/admin/host-trades/:id/hard -> 500`; frozen set). The guest tests used a mini app injecting `createGuestActor()`-shaped actor (same id + GUEST role), so `isGuestActor` takes the same branch as the table guest | spec/HOS-2807-t62 |
| `apps/api/test/routes/host-trade/protected.test.ts` > returns 401 when no actor is set (guest request) (`GET /api/v1/protected/host-trades`, guest-protected) | T | Gate-only; `tier-gates.table.test.ts` > `protected: a guest gets exactly 401` on the named rows | M-ht: drop `requiredPermissions` from `src/routes/host-trade/admin/hardDelete.ts` → table FAIL (`DELETE /api/v1/admin/host-trades/:id/hard -> 500`; frozen set). The guest tests used a mini app injecting `createGuestActor()`-shaped actor (same id + GUEST role), so `isGuestActor` takes the same branch as the table guest | spec/HOS-2807-t62 |
| `apps/api/test/routes/host-trade/get-by-slug.test.ts` > answers 401 to a guest request (`GET /api/v1/protected/host-trades/:slug`, guest-protected) | T | Gate-only; `tier-gates.table.test.ts` > `protected: a guest gets exactly 401` on the named rows | M-ht: drop `requiredPermissions` from `src/routes/host-trade/admin/hardDelete.ts` → table FAIL (`DELETE /api/v1/admin/host-trades/:id/hard -> 500`; frozen set). The guest tests used a mini app injecting `createGuestActor()`-shaped actor (same id + GUEST role), so `isGuestActor` takes the same branch as the table guest | spec/HOS-2807-t62 |
| `apps/api/test/routes/accommodation-external-reputation/protected.test.ts` > returns 401 for a guest (unauthenticated) (`GET /api/v1/protected/accommodations/:id/external-listings`, guest-protected); returns 401 for a guest (unauthenticated) (`POST /api/v1/protected/accommodations/:id/external-listings`, guest-protected); returns 401 for a guest (`PATCH /api/v1/protected/accommodations/:id/external-listings/:listingId`, guest-protected); returns 401 for a guest (`DELETE /api/v1/protected/accommodations/:id/external-listings/:listingId`, guest-protected); returns 401 for a guest (`PATCH /api/v1/protected/accommodations/:id/external-reputation/master-toggle`, guest-protected); returns 401 for a guest (unauthenticated) (`POST /api/v1/protected/accommodations/:id/external-reputation/refresh`, guest-protected); returns 401 for a guest (unauthenticated) (`GET /api/v1/protected/accommodations/:id/external-reputation/status`, guest-protected) | T | Gate-only; `tier-gates.table.test.ts` > `protected: a guest gets exactly 401` on the named rows | M-aer: `protected/reputation-status.ts` built with `createPublicRoute` → table FAIL (`GET …/external-reputation/status -> 500`). Mini app injects the `createGuestActor()` id + GUEST role | spec/HOS-2807-t62 |
| `apps/api/test/routes/accommodation-review-reply-admin-list.test.ts` > is registered and refuses a guest (`GET /api/v1/admin/accommodations/reviews/replies`, guest-admin) | T | Gate-only; `tier-gates.table.test.ts` > `admin: a guest gets exactly 401` on the named rows | M-acc1: `protected/calendarSyncStatus.ts` built with `createPublicRoute` → table FAIL (`GET …/calendar-sync/status -> 404`). M-acc2: unmount `listReviewReplies` → `test/route-manifest/route-manifest.test.ts` FAIL (registration, which the "is registered" test also claimed) | spec/HOS-2807-t62 |
| `apps/api/test/routes/accommodation-review-reply.test.ts` > the received-reviews list refuses a guest (`GET /api/v1/protected/users/me/received-reviews`, guest-protected); the admin moderation route refuses a guest (`POST /api/v1/admin/accommodations/reviews/replies/:id/moderate`, guest-admin) | T | Gate-only; `tier-gates.table.test.ts` > `admin: a guest gets exactly 401`, `protected: a guest gets exactly 401` on the named rows | M-acc1: `protected/calendarSyncStatus.ts` built with `createPublicRoute` → table FAIL (`GET …/calendar-sync/status -> 404`). M-acc2: unmount `listReviewReplies` → `test/route-manifest/route-manifest.test.ts` FAIL (registration, which the "is registered" test also claimed) | spec/HOS-2807-t62 |
| `apps/api/test/routes/accommodation/admin/getById.test.ts` > detail: 401 without auth (`GET /api/v1/admin/accommodations/:id`, guest-admin) | T | Gate-only; `tier-gates.table.test.ts` > `admin: a guest gets exactly 401` on the named rows | M-acc1: `protected/calendarSyncStatus.ts` built with `createPublicRoute` → table FAIL (`GET …/calendar-sync/status -> 404`). M-acc2: unmount `listReviewReplies` → `test/route-manifest/route-manifest.test.ts` FAIL (registration, which the "is registered" test also claimed) | spec/HOS-2807-t62 |
| `apps/api/test/routes/accommodation/admin/list.test.ts` > returns 401 when no auth headers are provided (`GET /api/v1/admin/accommodations`, guest-admin) | T | Gate-only; `tier-gates.table.test.ts` > `admin: a guest gets exactly 401` on the named rows | M-acc1: `protected/calendarSyncStatus.ts` built with `createPublicRoute` → table FAIL (`GET …/calendar-sync/status -> 404`). M-acc2: unmount `listReviewReplies` → `test/route-manifest/route-manifest.test.ts` FAIL (registration, which the "is registered" test also claimed) | spec/HOS-2807-t62 |
| `apps/api/test/routes/accommodation/admin/options.test.ts` > rejects an unauthenticated guest with 401 (`GET /api/v1/admin/accommodations/options`, guest-admin) | T | Gate-only; `tier-gates.table.test.ts` > `admin: a guest gets exactly 401` on the named rows | M-acc1: `protected/calendarSyncStatus.ts` built with `createPublicRoute` → table FAIL (`GET …/calendar-sync/status -> 404`). M-acc2: unmount `listReviewReplies` → `test/route-manifest/route-manifest.test.ts` FAIL (registration, which the "is registered" test also claimed) | spec/HOS-2807-t62 |
| `apps/api/test/routes/accommodation/protected/calendar-ical.test.ts` > returns 401 for a guest (unauthenticated) (`GET /api/v1/protected/accommodations/:id/calendar-sync/status`, guest-protected) | T | Gate-only; `tier-gates.table.test.ts` > `protected: a guest gets exactly 401` on the named rows | M-acc1: `protected/calendarSyncStatus.ts` built with `createPublicRoute` → table FAIL (`GET …/calendar-sync/status -> 404`). M-acc2: unmount `listReviewReplies` → `test/route-manifest/route-manifest.test.ts` FAIL (registration, which the "is registered" test also claimed) | spec/HOS-2807-t62 |
| `apps/api/test/routes/accommodation/protected/contact.test.ts` > should return 401 when no auth headers are provided (`GET /api/v1/protected/accommodations/:id/contact`, guest-protected) | T | Gate-only; `tier-gates.table.test.ts` > `protected: a guest gets exactly 401` on the named rows | M-acc1: `protected/calendarSyncStatus.ts` built with `createPublicRoute` → table FAIL (`GET …/calendar-sync/status -> 404`). M-acc2: unmount `listReviewReplies` → `test/route-manifest/route-manifest.test.ts` FAIL (registration, which the "is registered" test also claimed) | spec/HOS-2807-t62 |
| `apps/api/test/routes/user-bookmark-collection/bookmarkSubresource.test.ts` > returns 401 when no actor headers are provided (`POST /api/v1/protected/user-bookmark-collections/:id/bookmarks/:bookmarkId`, guest-protected); returns 401 when no actor headers are provided (`DELETE /api/v1/protected/user-bookmark-collections/:id/bookmarks/:bookmarkId`, guest-protected) | T | Gate-only; `tier-gates.table.test.ts` > `protected: a guest gets exactly 401` on the named rows | M-ub: `user-bookmark-collection/protected/removeBookmark.ts` built with `createPublicRoute` → table FAIL (`DELETE …/bookmarks/:bookmarkId -> 500`) | spec/HOS-2807-t62 |
| `apps/api/test/routes/user-bookmark-collection/createListGetById.test.ts` > returns 401 when no actor headers are provided (`POST /api/v1/protected/user-bookmark-collections`, guest-protected); returns 401 when no actor headers are provided (`GET /api/v1/protected/user-bookmark-collections/:id`, guest-protected) | T | Gate-only; `tier-gates.table.test.ts` > `protected: a guest gets exactly 401` on the named rows | M-ub: `user-bookmark-collection/protected/removeBookmark.ts` built with `createPublicRoute` → table FAIL (`DELETE …/bookmarks/:bookmarkId -> 500`) | spec/HOS-2807-t62 |
| `apps/api/test/routes/user-bookmark-collection/list.test.ts` > returns 401 when no actor headers are provided (`GET /api/v1/protected/user-bookmark-collections`, guest-protected) | T | Gate-only; `tier-gates.table.test.ts` > `protected: a guest gets exactly 401` on the named rows | M-ub: `user-bookmark-collection/protected/removeBookmark.ts` built with `createPublicRoute` → table FAIL (`DELETE …/bookmarks/:bookmarkId -> 500`) | spec/HOS-2807-t62 |
| `apps/api/test/routes/user-bookmark-collection/updateDelete.test.ts` > returns 401 when no actor headers are provided (`PATCH /api/v1/protected/user-bookmark-collections/:id`, guest-protected); returns 401 when no actor headers are provided (`DELETE /api/v1/protected/user-bookmark-collections/:id`, guest-protected) | T | Gate-only; `tier-gates.table.test.ts` > `protected: a guest gets exactly 401` on the named rows | M-ub: `user-bookmark-collection/protected/removeBookmark.ts` built with `createPublicRoute` → table FAIL (`DELETE …/bookmarks/:bookmarkId -> 500`) | spec/HOS-2807-t62 |
| `apps/api/test/routes/user-bookmark/checkBulkAndNotesAndCount.test.ts` > returns 401 or 403 when no actor headers are provided (`POST /api/v1/protected/user-bookmarks/check-bulk`, guest-protected); returns 401 or 403 when no actor headers are provided (`PATCH /api/v1/protected/user-bookmarks/:id`, guest-protected) | T | Gate-only; `tier-gates.table.test.ts` > `protected: a guest gets exactly 401` on the named rows | M-ub: `user-bookmark-collection/protected/removeBookmark.ts` built with `createPublicRoute` → table FAIL (`DELETE …/bookmarks/:bookmarkId -> 500`) | spec/HOS-2807-t62 |
| `apps/api/test/routes/destination/admin/options.test.ts` > rejects an unauthenticated guest with 401 (`GET /api/v1/admin/destinations/options`, guest-admin) | T | Gate-only; `tier-gates.table.test.ts` > `admin: a guest gets exactly 401` on the named rows | M-opt: `destination/admin/options.ts` built with `createPublicRoute` → table FAIL (`GET /api/v1/admin/destinations/options -> 200` in the guest and no-admin checks) | spec/HOS-2807-t62 |
| `apps/api/test/routes/event-location/admin/options.test.ts` > rejects an unauthenticated guest with 401 (`GET /api/v1/admin/event-locations/options`, guest-admin) | T | Gate-only; `tier-gates.table.test.ts` > `admin: a guest gets exactly 401` on the named rows | M-opt: `destination/admin/options.ts` built with `createPublicRoute` → table FAIL (`GET /api/v1/admin/destinations/options -> 200` in the guest and no-admin checks) | spec/HOS-2807-t62 |
| `apps/api/test/routes/event-organizer/admin/options.test.ts` > rejects an unauthenticated guest with 401 (`GET /api/v1/admin/event-organizers/options`, guest-admin) | T | Gate-only; `tier-gates.table.test.ts` > `admin: a guest gets exactly 401` on the named rows | M-opt: `destination/admin/options.ts` built with `createPublicRoute` → table FAIL (`GET /api/v1/admin/destinations/options -> 200` in the guest and no-admin checks) | spec/HOS-2807-t62 |
| `apps/api/test/routes/event/admin/options.test.ts` > rejects an unauthenticated guest with 401 (`GET /api/v1/admin/events/options`, guest-admin) | T | Gate-only; `tier-gates.table.test.ts` > `admin: a guest gets exactly 401` on the named rows | M-opt: `destination/admin/options.ts` built with `createPublicRoute` → table FAIL (`GET /api/v1/admin/destinations/options -> 200` in the guest and no-admin checks) | spec/HOS-2807-t62 |
| `apps/api/test/routes/event/admin/admin-search-filters.test.ts` > returns 401 when no actor headers are provided (`GET /api/v1/admin/events`, guest-admin) | T | Gate-only; `tier-gates.table.test.ts` > `admin: a guest gets exactly 401` on the named rows | M-opt: `destination/admin/options.ts` built with `createPublicRoute` → table FAIL (`GET /api/v1/admin/destinations/options -> 200` in the guest and no-admin checks) | spec/HOS-2807-t62 |
| `apps/api/test/routes/user/admin/options.test.ts` > rejects an unauthenticated guest (401) (`GET /api/v1/admin/users/options`, guest-admin) | T | Gate-only; `tier-gates.table.test.ts` > `admin: a guest gets exactly 401` on the named rows | M-opt: `destination/admin/options.ts` built with `createPublicRoute` → table FAIL (`GET /api/v1/admin/destinations/options -> 200` in the guest and no-admin checks) | spec/HOS-2807-t62 |
| `apps/api/test/routes/user/admin/ban.test.ts` > 401: no session (`POST /api/v1/admin/users/:id/unban`, guest-admin) | T | Gate-only; `tier-gates.table.test.ts` > `admin: a guest gets exactly 401` on the named rows | M-opt: `destination/admin/options.ts` built with `createPublicRoute` → table FAIL (`GET /api/v1/admin/destinations/options -> 200` in the guest and no-admin checks) | spec/HOS-2807-t62 |
| `apps/api/test/routes/user/protected/ai-usage.test.ts` > answers 401 without a session (`GET /api/v1/protected/users/me/ai-usage`, guest-protected) | T | Gate-only; `tier-gates.table.test.ts` > `protected: a guest gets exactly 401` on the named rows | M-opt: `destination/admin/options.ts` built with `createPublicRoute` → table FAIL (`GET /api/v1/admin/destinations/options -> 200` in the guest and no-admin checks) | spec/HOS-2807-t62 |
| `apps/api/test/routes/media/admin/import-stock.test.ts` > rejects actor without MEDIA_UPLOAD with 403 (`POST /api/v1/admin/media/import-stock`, lacks) | T | Gate-only; `tier-gates.table.test.ts` > `admin: an admin-panel user lacking the declared permission gets 403` on the named rows | M-media: drop `requiredPermissions` from `src/routes/media/admin/import-stock.ts` → table FAIL (`POST /api/v1/admin/media/import-stock -> 400`; frozen set). Registration: `route-manifest.test.ts` (see M-acc2) | spec/HOS-2807-t62 |
| `apps/api/test/routes/media/admin/search-stock.test.ts` > rejects actor without MEDIA_UPLOAD with 403 (`GET /api/v1/admin/media/search`, lacks) | T | Gate-only; `tier-gates.table.test.ts` > `admin: an admin-panel user lacking the declared permission gets 403` on the named rows | M-media: drop `requiredPermissions` from `src/routes/media/admin/import-stock.ts` → table FAIL (`POST /api/v1/admin/media/import-stock -> 400`; frozen set). Registration: `route-manifest.test.ts` (see M-acc2) | spec/HOS-2807-t62 |
| `apps/api/test/routes/media/permission-gate.test.ts` > rejects actor without MEDIA_UPLOAD with 403 (`POST /api/v1/admin/media/upload`, lacks); rejects actor without MEDIA_DELETE with 403 (`DELETE /api/v1/admin/media`, lacks) | T | Gate-only; `tier-gates.table.test.ts` > `admin: an admin-panel user lacking the declared permission gets 403` on the named rows | M-media: drop `requiredPermissions` from `src/routes/media/admin/import-stock.ts` → table FAIL (`POST /api/v1/admin/media/import-stock -> 400`; frozen set). Registration: `route-manifest.test.ts` (see M-acc2) | spec/HOS-2807-t62 |
| `apps/api/test/routes/media/protected-delete-entity.test.ts` > returns 401 for unauthenticated requests (`DELETE /api/v1/protected/media/delete-entity`, guest-protected) | T | Gate-only; `tier-gates.table.test.ts` > `protected: a guest gets exactly 401` on the named rows | M-media: drop `requiredPermissions` from `src/routes/media/admin/import-stock.ts` → table FAIL (`POST /api/v1/admin/media/import-stock -> 400`; frozen set). Registration: `route-manifest.test.ts` (see M-acc2) | spec/HOS-2807-t62 |
| `apps/api/test/routes/media/routes-registration.test.ts` > POST /api/v1/admin/media/upload answers 401 to a guest (`POST /api/v1/admin/media/upload`, guest-admin); DELETE /api/v1/admin/media answers 401 to a guest (`DELETE /api/v1/admin/media`, guest-admin); POST /api/v1/protected/media/upload answers 401 to a guest (`POST /api/v1/protected/media/upload`, guest-protected) | T | Gate-only; `tier-gates.table.test.ts` > `admin: a guest gets exactly 401`, `protected: a guest gets exactly 401` on the named rows | M-media: drop `requiredPermissions` from `src/routes/media/admin/import-stock.ts` → table FAIL (`POST /api/v1/admin/media/import-stock -> 400`; frozen set). Registration: `route-manifest.test.ts` (see M-acc2) | spec/HOS-2807-t62 |
| `apps/api/test/routes/feature-flags/admin.test.ts` > returns 401 without authentication (`GET /api/v1/admin/feature-flags`, guest-admin); returns 403 without FEATURE_FLAG_MANAGE permission (`GET /api/v1/admin/feature-flags`, lacks) | T | Gate-only; `tier-gates.table.test.ts` > `admin: a guest gets exactly 401`, `admin: an admin-panel user lacking the declared permission gets 403` on the named rows | M-ff: drop `requiredPermissions` from `src/routes/feature-flags/admin/list.ts` → table FAIL (`admin: the routes whose gate declares no permission are frozen`: `GET /api/v1/admin/feature-flags` appears). Registration (route-registration / "is registered" tests): `route-manifest.test.ts` (M-acc2) | spec/HOS-2807-t62 |
| `apps/api/test/routes/integrations/mercadolibre-oauth/authorize.test.ts` > returns 401 without authentication (`GET /api/v1/admin/mercadolibre-oauth/authorize`, guest-admin); returns 403 for an admin actor without INTEGRATION_MERCADOLIBRE_MANAGE (`GET /api/v1/admin/mercadolibre-oauth/authorize`, lacks) | T | Gate-only; `tier-gates.table.test.ts` > `admin: a guest gets exactly 401`, `admin: an admin-panel user lacking the declared permission gets 403` on the named rows | M-ff: drop `requiredPermissions` from `src/routes/feature-flags/admin/list.ts` → table FAIL (`admin: the routes whose gate declares no permission are frozen`: `GET /api/v1/admin/feature-flags` appears). Registration (route-registration / "is registered" tests): `route-manifest.test.ts` (M-acc2) | spec/HOS-2807-t62 |
| `apps/api/test/routes/integrations/mercadolibre-oauth/callback.test.ts` > returns 401 without authentication (`GET /api/v1/admin/mercadolibre-oauth/callback`, guest-admin); returns 403 for an admin actor without INTEGRATION_MERCADOLIBRE_MANAGE (`GET /api/v1/admin/mercadolibre-oauth/callback`, lacks) | T | Gate-only; `tier-gates.table.test.ts` > `admin: a guest gets exactly 401`, `admin: an admin-panel user lacking the declared permission gets 403` on the named rows | M-ff: drop `requiredPermissions` from `src/routes/feature-flags/admin/list.ts` → table FAIL (`admin: the routes whose gate declares no permission are frozen`: `GET /api/v1/admin/feature-flags` appears). Registration (route-registration / "is registered" tests): `route-manifest.test.ts` (M-acc2) | spec/HOS-2807-t62 |
| `apps/api/test/routes/poi-category/route-registration.test.ts` > should mount an admin tier (GET /api/v1/admin/poi-categories answers 401 to a guest) (`GET /api/v1/admin/poi-categories`, guest-admin) | T | Gate-only; `tier-gates.table.test.ts` > `admin: a guest gets exactly 401` on the named rows | M-ff: drop `requiredPermissions` from `src/routes/feature-flags/admin/list.ts` → table FAIL (`admin: the routes whose gate declares no permission are frozen`: `GET /api/v1/admin/feature-flags` appears). Registration (route-registration / "is registered" tests): `route-manifest.test.ts` (M-acc2) | spec/HOS-2807-t62 |
| `apps/api/test/routes/point-of-interest/route-registration.test.ts` > should mount an admin tier (GET /api/v1/admin/points-of-interest answers 401 to a guest — HOS-143) (`GET /api/v1/admin/points-of-interest`, guest-admin) | T | Gate-only; `tier-gates.table.test.ts` > `admin: a guest gets exactly 401` on the named rows | M-ff: drop `requiredPermissions` from `src/routes/feature-flags/admin/list.ts` → table FAIL (`admin: the routes whose gate declares no permission are frozen`: `GET /api/v1/admin/feature-flags` appears). Registration (route-registration / "is registered" tests): `route-manifest.test.ts` (M-acc2) | spec/HOS-2807-t62 |
| `apps/api/test/routes/owner-promotion/protected/create.test.ts` > is registered: a guest reaches the auth gate (401), not the router (404) (`POST /api/v1/protected/owner-promotions`, guest-protected) | T | Gate-only; `tier-gates.table.test.ts` > `protected: a guest gets exactly 401` on the named rows | M-ff: drop `requiredPermissions` from `src/routes/feature-flags/admin/list.ts` → table FAIL (`admin: the routes whose gate declares no permission are frozen`: `GET /api/v1/admin/feature-flags` appears). Registration (route-registration / "is registered" tests): `route-manifest.test.ts` (M-acc2) | spec/HOS-2807-t62 |
| `apps/api/test/routes/owner-promotion/protected/get.test.ts` > is registered: a guest reaches the auth gate (401), not the router (404) (`GET /api/v1/protected/owner-promotions/:id`, guest-protected) | T | Gate-only; `tier-gates.table.test.ts` > `protected: a guest gets exactly 401` on the named rows | M-ff: drop `requiredPermissions` from `src/routes/feature-flags/admin/list.ts` → table FAIL (`admin: the routes whose gate declares no permission are frozen`: `GET /api/v1/admin/feature-flags` appears). Registration (route-registration / "is registered" tests): `route-manifest.test.ts` (M-acc2) | spec/HOS-2807-t62 |
| `apps/api/test/routes/owner-promotion/protected/list.test.ts` > is registered: a guest reaches the auth gate (401), not the router (404) (`GET /api/v1/protected/owner-promotions`, guest-protected) | T | Gate-only; `tier-gates.table.test.ts` > `protected: a guest gets exactly 401` on the named rows | M-ff: drop `requiredPermissions` from `src/routes/feature-flags/admin/list.ts` → table FAIL (`admin: the routes whose gate declares no permission are frozen`: `GET /api/v1/admin/feature-flags` appears). Registration (route-registration / "is registered" tests): `route-manifest.test.ts` (M-acc2) | spec/HOS-2807-t62 |
| `apps/api/test/routes/direct-email/admin-direct-emails.test.ts` > answers 401 for a guest (`GET /api/v1/admin/direct-emails`, guest-admin); answers 403 to an EDITOR-like actor with none of the permissions (`GET /api/v1/admin/direct-emails`, lacks) | T | Gate-only; `tier-gates.table.test.ts` > `admin: a guest gets exactly 401`, `admin: an admin-panel user lacking the declared permission gets 403` on the named rows | M-s2: drop `requiredPermissions` from `src/routes/partner-type/admin/patch.ts` → table FAIL (`PATCH /api/v1/admin/partner-types/:id -> 500`; frozen set). Guest via `createGuestActor()` or the real `actorMiddleware` = the table guest path | spec/HOS-2807-t62 |
| `apps/api/test/routes/alliance/admin/approve-and-provision-partner.test.ts` > rejects an unauthenticated caller (`POST /api/v1/admin/alliance/leads/:id/approve-and-provision-partner`, guest-admin); rejects an authenticated user without admin-panel access (`POST /api/v1/admin/alliance/leads/:id/approve-and-provision-partner`, noadmin) | T | Gate-only; `tier-gates.table.test.ts` > `admin: a guest gets exactly 401`, `admin: a signed-in user without admin access gets 403` on the named rows | M-s2: drop `requiredPermissions` from `src/routes/partner-type/admin/patch.ts` → table FAIL (`PATCH /api/v1/admin/partner-types/:id -> 500`; frozen set). Guest via `createGuestActor()` or the real `actorMiddleware` = the table guest path | spec/HOS-2807-t62 |
| `apps/api/test/routes/admin/admin-list-routes.test.ts` > rejects unauthenticated request (`GET /api/v1/admin/users`, guest-admin); rejects admin without required entity permission (`GET /api/v1/admin/users`, lacks) | T | Gate-only; `tier-gates.table.test.ts` > `admin: a guest gets exactly 401`, `admin: an admin-panel user lacking the declared permission gets 403` on the named rows | M-s2: drop `requiredPermissions` from `src/routes/partner-type/admin/patch.ts` → table FAIL (`PATCH /api/v1/admin/partner-types/:id -> 500`; frozen set). Guest via `createGuestActor()` or the real `actorMiddleware` = the table guest path | spec/HOS-2807-t62 |
| `apps/api/test/routes/billing-promo/redeem.test.ts` (file deleted, its only test) > requires an authenticated actor before processing a redemption (`POST /api/v1/protected/billing/promo-codes/redeem`, guest-protected) | T | Gate-only; `tier-gates.table.test.ts` > `protected: a guest gets exactly 401` on the named rows | M-s2: drop `requiredPermissions` from `src/routes/partner-type/admin/patch.ts` → table FAIL (`PATCH /api/v1/admin/partner-types/:id -> 500`; frozen set). Guest via `createGuestActor()` or the real `actorMiddleware` = the table guest path | spec/HOS-2807-t62 |
| `apps/api/test/routes/billing-subscription/read-own-manual-installments.test.ts` > returns 401 when the actor is a guest without a session (`GET /api/v1/protected/billing-subscription/manual-installments`, guest-protected) | T | Gate-only; `tier-gates.table.test.ts` > `protected: a guest gets exactly 401` on the named rows | M-s2: drop `requiredPermissions` from `src/routes/partner-type/admin/patch.ts` → table FAIL (`PATCH /api/v1/admin/partner-types/:id -> 500`; frozen set). Guest via `createGuestActor()` or the real `actorMiddleware` = the table guest path | spec/HOS-2807-t62 |
| `apps/api/test/routes/ai/chat-owner-metered.test.ts` > returns 401 when no mock-actor headers are provided (`POST /api/v1/protected/ai/chat`, guest-protected) | T | Gate-only; `tier-gates.table.test.ts` > `protected: a guest gets exactly 401` on the named rows | M-s2: drop `requiredPermissions` from `src/routes/partner-type/admin/patch.ts` → table FAIL (`PATCH /api/v1/admin/partner-types/:id -> 500`; frozen set). Guest via `createGuestActor()` or the real `actorMiddleware` = the table guest path | spec/HOS-2807-t62 |
| `apps/api/test/routes/qr-code/admin-campaigns-umami.test.ts` > refuses an actor without QR_CODE_VIEW with 403 (`GET /api/v1/admin/qr-codes/campaigns/umami`, lacks) | T | Gate-only; `tier-gates.table.test.ts` > `admin: an admin-panel user lacking the declared permission gets 403` on the named rows | M-s2: drop `requiredPermissions` from `src/routes/partner-type/admin/patch.ts` → table FAIL (`PATCH /api/v1/admin/partner-types/:id -> 500`; frozen set). Guest via `createGuestActor()` or the real `actorMiddleware` = the table guest path | spec/HOS-2807-t62 |
| `apps/api/test/routes/host-trade-category/admin.test.ts` > 403 without HOST_TRADE_CATEGORY_UPDATE (`PATCH /api/v1/admin/host-trade-categories/:id`, lacks) | T | Gate-only; `tier-gates.table.test.ts` > `admin: an admin-panel user lacking the declared permission gets 403` on the named rows | M-s2: drop `requiredPermissions` from `src/routes/partner-type/admin/patch.ts` → table FAIL (`PATCH /api/v1/admin/partner-types/:id -> 500`; frozen set). Guest via `createGuestActor()` or the real `actorMiddleware` = the table guest path | spec/HOS-2807-t62 |
| `apps/api/test/routes/host-trade-category-group/admin.test.ts` > 403 without HOST_TRADE_CATEGORY_UPDATE (`PATCH /api/v1/admin/host-trade-category-groups/:id`, lacks) | T | Gate-only; `tier-gates.table.test.ts` > `admin: an admin-panel user lacking the declared permission gets 403` on the named rows | M-s2: drop `requiredPermissions` from `src/routes/partner-type/admin/patch.ts` → table FAIL (`PATCH /api/v1/admin/partner-types/:id -> 500`; frozen set). Guest via `createGuestActor()` or the real `actorMiddleware` = the table guest path | spec/HOS-2807-t62 |
| `apps/api/test/routes/partner-type/admin.test.ts` > 403 without PARTNER_TYPE_UPDATE (`PATCH /api/v1/admin/partner-types/:id`, lacks) | T | Gate-only; `tier-gates.table.test.ts` > `admin: an admin-panel user lacking the declared permission gets 403` on the named rows | M-s2: drop `requiredPermissions` from `src/routes/partner-type/admin/patch.ts` → table FAIL (`PATCH /api/v1/admin/partner-types/:id -> 500`; frozen set). Guest via `createGuestActor()` or the real `actorMiddleware` = the table guest path | spec/HOS-2807-t62 |
| `apps/api/test/routes/geocoding/protected/index.test.ts` > should answer 401, not 404, for autocomplete without a session (`GET /api/v1/protected/geocoding/autocomplete`, guest-protected); should answer 401, not 404, for reverse without a session (`GET /api/v1/protected/geocoding/reverse`, guest-protected) | T | Gate-only; `tier-gates.table.test.ts` > `protected: a guest gets exactly 401` on the named rows | M-s2: drop `requiredPermissions` from `src/routes/partner-type/admin/patch.ts` → table FAIL (`PATCH /api/v1/admin/partner-types/:id -> 500`; frozen set). Guest via `createGuestActor()` or the real `actorMiddleware` = the table guest path | spec/HOS-2807-t62 |
