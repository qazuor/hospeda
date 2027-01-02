# CLAUDE.md - Seed Package

> **📚 Main Documentation**: For project-wide guidelines, workflows, and standards, see [CLAUDE.md](../../CLAUDE.md) in the project root.

This file provides guidance for working with the Seed package (`@repo/seed`).

## Overview

Database seeding utilities for populating the database with initial and example data. Provides scripts for creating realistic test data, required system data, and development fixtures.

## Key Commands

```bash
# Seeding
pnpm seed                      # Run all seeds
pnpm seed --reset              # Reset DB first, then seed
pnpm seed --required           # Only required data
pnpm seed --example            # Only example data
pnpm seed --reset --required --example  # Full reset with all data
pnpm seed:test-users           # Re-seed only the 16 dev test users
pnpm seed:ready-user <email>   # Mark one existing user ready (no onboarding friction) — SPEC-264

# Testing
pnpm test              # Run all tests
pnpm test:watch        # Watch mode

# Code Quality
pnpm typecheck         # TypeScript validation
pnpm lint              # Biome linting
pnpm format            # Format code
```

## Seed Data Migrations (HOS-25)

Versioned seed **data** migrations — the DATA counterpart to `packages/db/src/migrations/`'s
schema migrations. Full author guide with worked examples:
[docs/guides/seed-data-migrations.md](../../docs/guides/seed-data-migrations.md). This section
is a package-level quick reference only.

### What lives here

`src/data-migrations/NNNN-slug.ts` — one file per migration, numbered like Drizzle's own
`NNNN_name.sql`, applied once each and tracked in the `seed_migrations` ledger table
(`packages/db/src/schemas/seed-migrations/`, preserved across `--reset`). Every module
exports a `meta` object (`name`, `group: 'required' | 'example'`, optional `destructive`,
optional `contentOnly`) and
an `up(ctx)` function receiving `ctx.db` (transaction-scoped), `ctx.models`, `ctx.services`,
`ctx.actor`, and `ctx.helpers.safeDelete` (FK-guarded, operator-edit-aware hard delete — never
issue a raw `DELETE` from a migration).

### Commands

```bash
pnpm db:seed:make <slug>          # Scaffold packages/seed/src/data-migrations/NNNN-<slug>.ts
pnpm db:seed:migrate              # Run every pending migration
pnpm db:seed:migrate:status       # Print applied/pending status per migration
```

`pnpm db:fresh` / `pnpm db:fresh-dev` already chain
`pnpm --filter @repo/seed seed --data-migrate --baseline-stamp` after the main seed, so a
fresh local DB does not re-run a migration's `up()` for real — it is stamped applied
directly, since the baseline fixtures already reflect the post-migration end state.

**Exception — `meta.contentOnly: true` (HOS-375 G-10).** A migration whose rows have NO
fixture baseline (real blog posts, imported event batches: the migration file IS the only
source of that content) is NOT stamped. `--baseline-stamp` leaves it pending and then falls
through to a real `runMigrations()` for exactly those — otherwise a fresh build would ledger
it applied with its content never created, and the ledger would block it forever. Ledger
result reads `'ok'` for content-only migrations and `'baseline-stamp'` for the rest. Set the
flag on any migration you write whose content no fixture reproduces; it is declared on the
migration precisely so no external list of names has to be kept in sync. Full explanation in
the [author guide](../../docs/guides/seed-data-migrations.md#the-contentonly-flag-migrations-with-no-fixture-baseline).

**HOS-2658 examples of `contentOnly`.** `0197-hos-2658-venue-experience-translation-meta`
backfills `translation_meta` of venues and experiences (every non-empty `en`/`pt` pair over a
non-empty Spanish becomes AUTOMATIC with `computeTranslationSourceHash` from
`@repo/service-core`; an existing entry is never changed; `requiresColumns` names both
`translation_meta` columns). `0195-hos-2658-ai-translate-venue-experience-grant` grants
`ai_translate` and `max_ai_translate_per_month` to every version of the six venue and
experience plans through the bounded additive-grant lane (extras 041, like 0191); its values
live in `PRODUCTION_PLAN_AI_TRANSLATE_GRANTS` (`src/catalog/next-version-entitlements.ts`,
re-exported by `scripts/production-catalog/catalog.ts`), never in `PRODUCTION_PLAN_CATALOG`
(G18). Neither has a fixture under `src/data/**`, so neither is subject to the dual-write rule.

### The dual-write rule (MANDATORY)

Editing baseline seed data that already lives on a deployed environment (a `required`
catalog fixture, a billing plan/limit/entitlement row, or a deterministic-id `example`
fixture — every fixture in this package has a deterministic UUIDv5 id, so there is no
"non-deterministic example data" that is exempt by nature) requires adding a numbered
migration in the **same PR** — see the root
[CLAUDE.md](../../CLAUDE.md) bullet "Seed dual-write rule (MANDATORY, HOS-25)" for the exact
rule. `scripts/check-seed-dual-write.sh` enforces it in CI. Since HOS-173 the guard is
**fail-closed**: everything under `packages/seed/src/data/**` is guarded by default (plus
nine inline-constant seeders — `example/{experiences,entityTagAssignments,userTags}.seed.ts`
and the six `required/*.seed.ts` inline ones), MINUS a short,
explicit exemption list of demo-only sources (accommodations, events, posts, reviews,
bookmarks and their join/aux tables, plus `data/user/example/**`, non-`internal`/`system`
files under `data/tag/`, and three demo-only inline seeders that touch only exempt entities:
`accommodationExternalListings`, `accommodationExternalReputation`, `postTagAssignments`).
This means a brand-new curated data folder is caught automatically — the old
allowlist was fail-open and let the `partners` catalog escape to prod empty (HOS-172). A PR
can opt out with a literal `[skip-seed-migration]: <reason>` marker in its description when a
change genuinely needs no backfill; valid reasons are a closed set (`demo-only: ...` or a
`non-deterministic: <described mechanism>` — the bare word "non-deterministic" is not one).
Full guard-path list, exemption rationale, and the run order
(`db:migrate` → `db:apply-extras` → `db:seed:migrate`, schema before data) are in the
[author guide](../../docs/guides/seed-data-migrations.md).

**The run order covers columns being ADDED, not columns being REMOVED (HOS-433).** A
backfill that reads a column the same release drops finds it already gone — `db:migrate`
applies the whole pending batch first — so it moves zero rows and the ledger records it
applied, permanently. Split the release (backfill in N, `DROP COLUMN` in N+1, the same
expand/contract rule the structural carril already follows) and declare
`meta.requiresColumns` so the runner refuses instead of succeeding emptily.

## ADMIN / SUPER_ADMIN permission split (HOS-4498)

ADMIN holds every `PermissionEnum` value except charging, critical platform
configuration and access control. The exception is written once, in
`SUPER_ADMIN_ONLY_PERMISSIONS` (`@repo/schemas`): the ADMIN
baseline is derived from it and data-migration `0261` revokes it.

**Adding a permission to the enum forces a decision.**
`test/required/admin-permission-split.test.ts` fails until you do one of these:

- **SUPER_ADMIN only:** add it to `SUPER_ADMIN_ONLY_PERMISSIONS`, and to the owner's
  rule in that test when no reserved family covers it.
- **ADMIN too:** ship a data-migration that exports `GRANTS` with
  `{ role: RoleEnum.ADMIN, permission }`. The baseline needs no edit.

This list is wider than `SUPER_ADMIN_EXCLUSIVE_PERMISSIONS` (`@repo/schemas`): a
permission that is only here can still be granted to one person through
`user_permission`.

## Provider trade category catalog (HOS-919)

The provider category catalog is seed data in a live environment, so it follows the
dual-write rule:

- **Baseline** (fresh DBs): `src/data/hostTradeCategoryGroup/` (5 groups) and
  `src/data/hostTradeCategory/` (29 categories), loaded by
  `src/required/hostTradeCategories.seed.ts`. Ids are deterministic UUIDv5 derived from
  the immutable slug (`hostTradeCategoryGroup:<slug>` / `hostTradeCategory:<slug>`), so
  baseline and data-migration produce the same id.
- **Data-migration** (live DBs): `src/data-migrations/0180-hos919-host-trade-category-catalog.ts`
  upserts the catalog by slug (`ON CONFLICT (slug) DO NOTHING`, so an admin-renamed,
  deactivated or deleted row is never touched), backfills the legacy single-category
  columns into `r_host_trade_category` / `alliance_leads.category_slugs`, and grants the
  five `hostTradeCategory.*` permissions to `SUPER_ADMIN` and `ADMIN`. It declares
  `meta.requiresColumns` for the legacy columns, which the contract release drops
  (backfill in N, `DROP COLUMN` in N+1).
- **Fixtures** (`src/data/hostTrade/*.json`) reference categories with
  `categorySlugs: ["plomeria", ...]`, never with a single `category` value. The
  `hostTradeCategory.*` grants are also in the role-permission baseline.

## Re-running `--required` (HOS-735)

`--required` is additive: it is how an already-populated database gets a catalog that grew.
It must be safe to run twice, and `test/integration/required-rerun.integration.test.ts`
proves it (two CLI runs on one database, second must exit 0 and change no row count).

- **Factory seeders opt in with `existing`** (`createSeedFactory({ existing: { modelClass, getWhere } })`).
  A found row is neither created, image-processed nor touched, but its real id is still mapped
  (downstream seeds resolve relations through the `IdMapper`), and `postProcess` /
  `relationBuilder` are skipped (they describe creation and collide on their own
  deterministic keys). Only the explicit idempotent `onExisting` hook runs; `users` uses it to
  re-grant the fixture's roles. Lookups use `whereFixtureSlug()` / `whereFixtureFields()`
  from `src/utils/existingLookup.ts`.
- **A slug lookup is only right when the fixture slug IS the stored slug.** Attractions strip
  the fixture slug so the service regenerates it (`aqua_parque_termal` becomes
  `aqua-parque-termal`), so they are keyed by `name`. A wrong key does not fail: it silently
  re-inserts the whole catalog as `name-2`.
- **`ON CONFLICT DO NOTHING` needs a unique constraint.** `ai_prompt_versions` and
  `exchange_rates` have none, so a re-run inserted duplicate rows with no error. Check
  existence explicitly, and compare row counts, not just the exit code.
- **The users fixtures never write a Better Auth `account`.** Only the super admin gets a
  credential (`superAdminLoader`); `admin-user` is skipped on re-run, so no account is
  duplicated and no password is reset.
- **`--continueOnError` isolates each required step** (`src/required/runSteps.ts`). A failing
  step is recorded and the next still runs; the failed steps are listed at the end and the
  process exits non-zero after the other groups ran. Without the flag the first failure
  aborts, as before.
- Steps that write on every re-run BY DESIGN (not duplicates): `exchange_rate_config` is synced
  to the code, and the super admin's credential is re-hashed
  when `HOSPEDA_SEED_SUPER_ADMIN_PASSWORD` is set.

## Test Users (SPEC-143 Block 1, reduced by HOS-1416)

A separate `--test-users` seed group creates **16 dev-only test users** with **real login credentials**, so role gates, listing ownership and the host flows can be exercised locally. HOS-1416 demolished the legacy billing schema: the users no longer carry any plan, subscription, addon or billing state (`packages/seed/src/test-users/testUsers.seed.ts` writes no `billing_*` rows). The "Plan" and billing-state columns that older versions of this section described no longer exist.

The group is **intentionally not part of `--required` or `--example`** — that way `pnpm db:seed` (production-shaped: `--reset --required --example`) never creates these accounts. Only the local-dev shortcut `pnpm db:fresh-dev` chains `pnpm db:seed:test-users` after the main seed completes.

> **That separation is a convention, not a guard, and it has already been crossed.** `runTestUserSeeds` documents that these fixtures "must NEVER run against staging or production databases" and enforces nothing: staging carried 22 `@local.test` accounts on 2026-09-07, created 2026-08-24 02:59-03:00 alongside a full re-seed, all sharing the hard-coded `Password123!`. Production carried zero. Measured during HOS-1224; an environment guard on this command is proposed there and NOT implemented, because refusing a seed by environment is an ops decision with real blast radius (it would also block a deliberate staging fixture refresh).

| Email | Role(s) | Extra seeded state |
|-------|---------|--------------------|
| `editor@local.test` | EDITOR | none |
| `sponsor@local.test` | SPONSOR | none |
| `tourist-free@local.test` | USER | none |
| `host-basico@local.test` | HOST | accommodation + promotions |
| `host-pro@local.test` | HOST | accommodation + promotions |
| `host-premium@local.test` | HOST | accommodation + promotions |
| `host-provider@local.test` | HOST | accommodation + promotions, and owns the `plomeria-litoral` `host_trades` listing (dual role, HOS-376 AC-16/AC-17) |
| `venue-owner@local.test` | VENUE_OWNER | none (role only, no listing) |
| `experience-owner@local.test` | EXPERIENCE_OWNER | none (role only, no listing) |
| `host-venue@local.test` | HOST + VENUE_OWNER | accommodation + promotions; the VENUE_OWNER role has no backing listing (HOS-296 multi-role, HOS-694 AC-3/AC-12) |
| `complex-basico@local.test` | CLIENT_MANAGER | none |
| `complex-pro@local.test` | CLIENT_MANAGER | none |
| `complex-premium@local.test` | CLIENT_MANAGER | none |
| `host-complejo@local.test` | HOST | a published complex: 12 cabins in 3 groups (HOS-55) |
| `host-hotel@local.test` | HOST | a published hotel: 20 rooms, one stored (HOS-55) |
| `host-hostel@local.test` | HOST | a published hostel: dorms sold by the bed and private rooms (HOS-55) |

The `-basico` / `-pro` / `-premium` suffixes are leftover names from the retired plan matrix; they no longer select a plan. Every user is created with `emailVerified=true`, `ACTIVE` lifecycle, `PUBLIC` visibility, a Better Auth credential `account` row, and the roles `{USER, role, ...extraRoles}` (role drift is healed on re-run by `syncTestUserRoles`). Fixtures that existed before HOS-1416 and are gone: `tourist-vip`, `host-pro-plus-addon`, `host-trial`, legacy venue-owner fixture, the venue and experience trial and add-on variants, and every `<vertical>-<billing-state>` fixture (HOS-1268).

**Login:** every user shares the password `Password123!` (`TEST_PW` in `testUsers.seed.ts`), hashed with bcrypt `SALT_ROUNDS=12` to match `apps/api/src/lib/auth.ts`. Super admin and admin already exist via the required seed (`admin-user.json` / `super-admin-user.json`, `admin@hospeda.com.ar` / `superadmin@hospeda.com.ar`), so they are not duplicated here.

**`host-provider@local.test` is the only account on both sides of the provider
relationship** (HOS-376 T-013). It owns accommodations — which is what earns the
`HOST` role and therefore the right to rate providers — AND owns a `host_trades`
listing. AC-16 ("a host who is also a provider can rate OTHER providers") and
AC-17 ("...but never their own listing") have no other account to exercise them.
Ownership is attached by [`src/test-users/hostTradeOwnership.ts`](src/test-users/hostTradeOwnership.ts)
rather than baked into the `src/data/hostTrade/` fixture, so a dev-only concern
never enters the dual-write-guarded baseline. That module **refuses to steal a
listing already owned by someone else** — on an environment where a real
provider claimed it through the HOS-278 alliance flow, the seed logs a warning
and leaves the row alone instead of locking that person out of their own ficha.

`TestUserSpec.extraRoles` (optional) is what makes the dual-role fixture possible
without a second `role` field: `syncTestUserRoles` folds `declaredRole` and every
`extraRoles` entry into one target role SET, the same mechanism HOS-296 uses to
heal role drift. Listing-owner fixtures hold only their own vertical role
(`VENUE_OWNER` or `EXPERIENCE_OWNER`), per HOS-964 and HOS-1417.

### Example listings with units (HOS-55)

The last three users own a listing with units and **no common accommodation**. The data is
[`src/data/accommodationUnits/example-unit-listings.json`](src/data/accommodationUnits/example-unit-listings.json)
(Zod-validated, demo only, exempt from the dual-write guard), written by
[`src/test-users/unitListings.ts`](src/test-users/unitListings.ts) through the unit services; only
the listing row is born at the model, so the `accommodation-families` flag stays off.

- **Complex** (`complejo-las-tipas-ejemplo`): 9 published cabins, 3 in draft (their group has no
  photo), one published unit out of service, two units taken the same nights (today + 14, relative
  to the first run), pool and barbecue.
- **Hotel** (`hotel-puerto-viejo-ejemplo`): 19 published rooms and one stored.
- **Hostel** (`hostel-la-costanera-ejemplo`): 7 published units, two groups sold by the bed.

**Local and test databases only.** These three users and listings are skipped unless
`HOSPEDA_DATABASE_URL` points at this machine AND the database is `hospeda_dev`,
`hospeda_template`, `hospeda_test`, `hospeda_e2e`, `hospeda_it_*` or `worktree_*`
(`unitListings.gate.ts`), so `hops db-seed-test-users --target=staging` creates the other 13 only.
On such a database the seed also drops the old index
`accommodationOccupancy_accommodationId_date_source_uq` (one night per listing), which HOS-55
U14.9 removes for good. A branch older than the units needs that index: re-create the database
before using it there.

Running it again adds nothing. A listing that is still in draft is completed and published; one
somebody moved out of draft is not rebuilt.

### HOST accommodation fixture (HOS-30)

Every HOST-role user in the matrix — `host-basico`, `host-pro`, `host-premium`,
`host-provider` and one retired host seed slug — also gets
**exactly one fully-featured accommodation they own**, created directly (no
`--example` JSON fixture involved). This unblocks staging crawl/smoke testing
of the owner routes (`/mi-cuenta/propiedades/*` — forms, image previews,
gallery) without depending on the `--example` seed group.

Each fixture accommodation has: every catalog amenity/feature applicable to the
`accommodation` vertical (SPEC-266), a full curated image gallery (25 photos from
`IMAGE_POOL_BY_TYPE`), a rich Tier-3-equivalent price block (base + named fees + discounts +
`others[]`), and a handful of FAQs. Name/slug/description clearly identify it as seed/test
content tied to the owner (e.g. slug `alojamiento-completo-host-pro`) so it is obviously not
real production content in a staging review.

Idempotent: before creating, the seed checks whether the user already owns a non-deleted
accommodation (by `ownerId`) and skips entirely if so — re-running `db:seed:test-users`
against live staging never creates a second accommodation for the same host.

Source: [`src/test-users/hostAccommodation.ts`](src/test-users/hostAccommodation.ts)
(`ensureHostAccommodation` — the idempotency check + orchestration; `buildHostAccommodationCoreFields`
/ `buildHostAccommodationPrice` — pure, unit-tested payload builders).

**Workflow:**

```bash
pnpm db:fresh-dev              # Full reset + main seed + test users
pnpm db:seed:test-users        # Re-create only the test users (requires --required to have run before)
pnpm seed --test-users         # Same as above, direct CLI invocation
```

The seed inserts directly into `users` + `account` (plus the HOST accommodation/promotion rows and the role grants; no `billing_*` table is touched since HOS-1416) (bcrypt password hash with `SALT_ROUNDS=12` matching `apps/api/src/lib/auth.ts`). It does NOT go through Better Auth's `signUpEmail` API (cross-package boundary) and does NOT call MercadoPago.

Source: [`src/test-users/`](src/test-users/) (orchestrator + seed function). Design doc: `.qtm/specs/SPEC-143-billing-testing-coverage/docs/local-test-users-seed-plan.md` (legacy `.qtm/` spec, removed in HOS-1352 U1; still present on `staging`).

### Ready out of the box — no onboarding friction (SPEC-264)

All test users (including the HOS-694 listing-owner fixtures) are seeded **ready to use immediately**: no "complete your profile" redirect, no admin welcome tour, no what's-new modal, no forced password change. This is done by writing the **real domain state** the onboarding gates already read — there is **no dev-only bypass code in `apps/*`**; all gates are data-driven DB columns.

The canonical helper is [`src/test-users/markUserReady.ts`](src/test-users/markUserReady.ts) (`markUserReady({ email, model })`). It is the single source of truth for "what makes a user ready" and sets:

- `profileCompleted = true` (web profile gate)
- `settings.onboarding.adminTours["host.welcome"] = 9999` — a drift-proof sentinel; the gate compares `stored >= tour.version`, so a large value stays "seen" across catalog bumps (the seed cannot import the `apps/admin` tour catalog)
- `settings.onboarding.whatsNew.baselineAt = now` (all current entries treated as seen; idempotent — re-runs keep the original baseline)
- `mustChangePassword = false` (defensive; already the default)

It does a read-modify-write merge, so it never clobbers pre-existing `settings`.

**Ready-up a hand-created user** (e.g. one you signed up manually) without re-seeding:

```bash
pnpm db:seed:ready-user <email>     # e.g. pnpm db:seed:ready-user host-basico@local.test
```

> Note: the web **cookie-consent** banner is NOT covered here — it is a pure browser cookie with no user-row state, so the seed cannot touch it. In manual local browsing it is a one-time click (persists ~1 year); for e2e it is pre-seeded via `apps/e2e/fixtures/browser-helpers.ts` (`seedCookieConsent`).

## System accounts: `isSystemAccount` in user fixtures (HOS-375)

Any user fixture — or any seeder, script, or data-migration — that creates an account
representing the **platform** rather than a person MUST set `isSystemAccount: true`.
Today that is `src/data/user/required/admin-user.json` and `super-admin-user.json`;
tomorrow it is any importer, bot, or integration identity someone adds.

`users.is_system_account` is `NOT NULL DEFAULT false`, so **forgetting the key is silent**:
the account is created and treated as a person. What it gates is the public author surface
— the web author page (`/autores/<slug>/`) excludes system accounts from its indexability
predicate and from the sitemap. A forgotten flag on a staff-shaped account can publish
`/es/autores/super-admin-user/`, titled "Super Admin", to Google.

Two things to know before touching this:

- **It is a stored flag, never a live role check.** Roles are mutable and this property is
  not: evaluating `SUPER_ADMIN`/`ADMIN` at read time would unpublish a real editor's author
  page the moment they are promoted, and publish a staff account the moment one is demoted.
  Role decides the value exactly once, at backfill time
  (`src/data-migrations/0040-system-account-flag-staff.ts`), resolved **by email**.
- **The fixture key is guarded.** `test/required-staff-system-account.test.ts` asserts more
  than the two fixture values: it asserts the key survives `UserCreateInputSchema`, the
  schema `UserService.create` parses through. That extra assertion exists because a fixture
  key CAN silently stop working — `users.seed.ts`'s own JSDoc records `role` staying in the
  JSON long after the column was dropped, with nothing failing, because Zod strips unknown
  keys and Drizzle's `.values()` iterates table columns rather than object keys.

The editorial author (`editorial@hospeda.com.ar`, created by
`0025-seed-real-blog-posts`) is deliberately **not** a system account: it is a real
editorial voice with a public author page at `/autores/equipo-hospeda/`.

Column-side detail in [packages/db/CLAUDE.md](../db/CLAUDE.md); full rationale in HOS-375 §6.10.1.

## Role Permission Gotchas

### Why HOST has `TAG_SYSTEM_VIEW`

Looks like privilege escalation at first glance — it is not. HOST holds `TAG_SYSTEM_VIEW`
intentionally per SPEC-086 D-017 so the **tag picker in accommodation edit forms** can
list SYSTEM tags as selectable options. The grant is read-only inside the picker; HOST
cannot create / update / delete SYSTEM tags.

Admin pages at `/platform/tags/system` are gated independently on `ACCESS_API_ADMIN`
(per SPEC-156 locked decisions), so this grant does not bleed into admin surfaces.

**Do not remove `TAG_SYSTEM_VIEW` from the HOST role block in `rolePermissions.seed.ts`**
without coordinating with whatever replaces the tag picker.

## Package Structure

```
src/
├── seeders/           # Seed scripts by entity
│   ├── users.ts
│   ├── accommodations.ts
│   ├── destinations.ts
│   ├── events.ts
│   └── index.ts
├── data/              # Static seed data
│   ├── required/         # Required system data
│   └── examples/         # Example development data
├── utils/             # Seeding utilities
│   ├── faker.ts          # Faker.js helpers
│   └── generators.ts     # Data generators
├── index.ts           # Main seed script
└── cli.ts             # CLI interface
```

## Seed Types

### Required Seeds (--required)

System data required for application to function:

```ts
// seeders/required/roles.ts
export async function seedRoles() {
  await db.insert(roleTable).values([
    { name: 'user', description: 'Standard user' },
    { name: 'moderator', description: 'Content moderator' },
    { name: 'admin', description: 'Administrator' },
  ]);
}
```

Required seeds include:

- User roles and permissions
- System configuration
- Default categories
- Essential enums

### Example Seeds (--example)

Realistic development/demo data.

> **Correction**: `@repo/seed` has **no `@faker-js/faker` dependency** — there is no
> `faker.*` call anywhere in `src/`. Example data is **static, hand-curated JSON** under
> `src/example/**/*.json` (accommodations, posts, events, reviews, destinations, ...),
> loaded through `createSeedFactory` (see [`src/utils/seedFactory.ts`](src/utils/seedFactory.ts)).
> The snippet below (and the "Using Faker for Realistic Data" / "Data Generators" examples
> further down) are generic illustrative Node-seeding patterns kept for conceptual context
> only — they do **not** reflect how this package actually builds example data. Do not add
> a Faker dependency to "make them real"; see
> [Deterministic ids, not a Faker seed](#deterministic-ids-not-a-faker-seed) below for how
> determinism actually works here.

```ts
// Illustrative pattern only — NOT how @repo/seed seeds example data. See correction above.
export async function seedAccommodations(count = 50) {
  const accommodations = Array.from({ length: count }, () => ({
    name: 'Example Hotel',
    slug: 'example-hotel',
    description: '...',
    address: '...',
    city: '...',
    priceRange: '$$',
    rating: 4.5,
  }));

  await db.insert(accommodationTable).values(accommodations);
}
```

Example seeds include:

- Sample accommodations
- Demo users
- Test events
- Example reviews

### Deterministic ids, not a Faker seed

Determinism for both `required` and `example` fixtures comes from a **deterministic UUIDv5
id** (HOS-25 T-014/T-016/T-025/T-026), not from a repeatable Faker seed (there is no Faker in
this package — see the corrections above). [`src/utils/deterministicFixtureId.ts`](src/utils/deterministicFixtureId.ts)
derives a stable UUID from a fixed namespace constant plus the fixture's own stable seed key
(e.g. `accommodation:001-hotel-plaza`, `destination:103-destination-departamento-uruguay`):
the same seed key always produces the same UUID, on any machine, in any process, with zero
randomness involved. This lets versioned seed data migrations
([docs/guides/seed-data-migrations.md](../../docs/guides/seed-data-migrations.md)) reference
a specific fixture row by a fixed id instead of one that was randomly assigned at seed time.

### Accommodation Image Pool (SPEC-119)

Example accommodation seeds draw their `media.featuredImage` and `media.gallery[]`
URLs from a curated type-specific pool, NOT from arbitrary stock photos:

- Source of truth: [`src/data/accommodation/_image-pool.ts`](src/data/accommodation/_image-pool.ts) — `IMAGE_POOL_BY_TYPE` const, 25 URLs per accommodation type × 8 types = 200 curated URLs.
- Documentation: [`docs/image-pool.md`](docs/image-pool.md) — rotation conventions, how to add a URL, how to remove one.
- Lint script: `pnpm lint:image-pool` — verifies every URL in every accommodation JSON belongs to its type pool. Run before committing changes to accommodation seeds.
- Refresh script: `scripts/refresh-accommodation-images.ts` — deterministic per-accommodation assignment (featured cyclic by id position, gallery random subset 5-24 photos). Re-runnable without drift.

### The Cloudinary image pipeline (HOS-1143)

How a fixture image becomes a URL in the database, why there are two copies of
every photo, and what the CI-safe flag does. None of this was written down until
an incident cost 70,66 GB of bandwidth and 312.099 transformations in 30 days.

#### The circuit

1. A fixture names a source URL (`media.featuredImage.url`, `gallery[n].url`).
2. `uploadSeedImage` (`src/utils/cloudinary-upload.ts`) downloads it and uploads
   it to `hospeda/{env}/seed/{entityType}/{entityId}/{role}`, where `env` is a
   free-form label — `dev`, `test`, `preview`, `prod`.
3. The **uploaded copy's** URL is what lands in the database and what the site
   serves. Production really does serve
   `hospeda/prod/seed/destinations/002-destination-colon/featured.webp`.
4. The result is recorded in `.cloudinary-cache.json` so a re-run skips it.

Every seeded photo therefore exists at least **twice** in the account: the source
the fixture points at, and one copy per environment that has been seeded.

#### Where the fixture images come from

`ALLOWED_SEED_HOSTNAMES` permits three hosts, and the split matters:

| origin | count | note |
|---|---|---|
| `images.pexels.com` | 1.636 | third-party stock; pulling it in is the whole point |
| `images.unsplash.com` | 138 | idem |
| `res.cloudinary.com` | 468 | **already ours** — see the `TODO(HOS-1163)` in `cloudinary-upload.ts` |

Those 468 are the **22 destination photo sets** (17-36 photos each, plus one
`user/required` avatar). They are curated `required` content that ships to
production, not demo data. Their source lives under
`hospeda/seed/required/destinations/<NNN>-destination-<slug>/`.

#### Adding or replacing a destination photo

Upload it under `hospeda/seed/required/destinations/<NNN>-destination-<slug>/`
and point the fixture at that URL. The next seed copies it into the target
environment. Editing `required` media is covered by the dual-write rule, so the
change needs a data-migration in the same PR.

#### The cache is gitignored, and that is the whole story of the incident

`.cloudinary-cache.json` is listed in `packages/seed/.gitignore`. It works
wherever a checkout persists — a developer machine pays the download once — and
is **absent on every CI runner**, which starts clean with no `actions/cache` step
restoring it. That made a cache MISS on 100% of images, on every run, of
workflows that run on every PR.

Do not "fix" that by caching the file in CI without reading HOS-1163 first: the
`cloudinary-e2e-cleanup` cron (`0 2 * * 0`) wipes the entire `hospeda/e2e/`
prefix, so a restored cache outlives the assets it points at.

#### `HOSPEDA_USE_LOCAL_MEDIA_PLACEHOLDERS` (HOS-1144)

When set, `uploadSeedImage` returns immediately — **before** the cache lookup,
the SSRF allowlist, the download and the upload — so it performs no network call
at all, and the tally reports `skippedPlaceholder=N`.

It returns the **original URL unchanged** and deliberately does not rewrite the
`media` block: `seedFactory` validates that block against `MediaSchema`
(`z.url({ protocol: /^https?$/ })` for `mediaAssetUrl`) immediately afterwards, so
a root-relative placeholder aborts the seed outright. Keeping those URLs from
being fetched is the render layer's job, which is why
`scripts/check-local-media-placeholders.sh` covers `<Image>` from `astro:assets`
as well as `getImage()`.

Default off. Set only by the four workflows that build or serve `apps/web`, and
never on a deployment — it is registered with `stage: 'runtime'` precisely so
deploy tooling does not offer it as a build argument.

### Accommodation Pricing Tiers (SPEC-119)

Example accommodations use four realism tiers for the `price` field:

- Tier 0 (~25%): `price` key omitted entirely (host did not publish a price)
- Tier 1 (~25%): `{ price, currency }` only
- Tier 2 (~30%): base + 1-2 `additionalFees` OR 1 discount
- Tier 3 (~20%): base + 3-5 fees + 1-2 discounts (with ≥1 `others[]` custom entry)

Assignment is deterministic (seeded by `accommodation.id`) and runs via
`scripts/apply-pricing-tiers.ts`. ARS value ranges per type and fee shapes are
documented in `scripts/apply-pricing-tiers.ts` itself (see `BASE_RANGE_BY_TYPE`
and `buildFee`).

Invariants are enforced by tests in
[`test/accommodation-seeds-realism.test.ts`](test/accommodation-seeds-realism.test.ts):
image pool membership, camping gallery uniqueness, featured uniqueness within
type, tier distribution, gallery count variance, fee field coverage, and
`others[]` coverage. Run via `pnpm test`.

## Creating Seeders

### Basic Seeder

```ts
// seeders/destinations.ts
import { db } from '@repo/db';
import { destinationTable } from '@repo/db/schemas';

export async function seedDestinations() {
  console.log('Seeding destinations...');

  await db.insert(destinationTable).values([
    {
      name: 'Concepción del Uruguay',
      slug: 'concepcion-del-uruguay',
      description: 'Historic city on the Uruguay River',
      province: 'Entre Ríos',
      country: 'Argentina',
    },
    {
      name: 'Colón',
      slug: 'colon',
      description: 'Beautiful beach town',
      province: 'Entre Ríos',
      country: 'Argentina',
    },
  ]);

  console.log('✓ Destinations seeded');
}
```

### Using Faker for Realistic Data (illustrative pattern — not what this package does)

> As above: `@repo/seed` does not depend on Faker. `seedPosts` below is a hypothetical
> example of the pattern's *shape*, not real code in this package. The real
> `src/example/posts.seed.ts` reads static JSON fixtures via `createSeedFactory`, the same
> as every other `example/*.seed.ts` file.

```ts
// Hypothetical example, not real code in this package.
import { faker } from '@faker-js/faker';

export async function seedPosts(count = 100) {
  const posts = [];

  for (let i = 0; i < count; i++) {
    posts.push({
      title: faker.lorem.sentence(),
      slug: faker.helpers.slugify(faker.lorem.sentence()),
      content: faker.lorem.paragraphs(5),
      excerpt: faker.lorem.paragraph(),
      authorId: faker.helpers.arrayElement(userIds),
      status: faker.helpers.arrayElement(['draft', 'published']),
      publishedAt: faker.date.past(),
    });
  }

  await db.insert(postTable).values(posts);
}
```

### With Relations

```ts
export async function seedAccommodationsWithReviews() {
  // Create accommodations
  const accommodations = await db
    .insert(accommodationTable)
    .values(/* ... */)
    .returning();

  // Create reviews for each accommodation
  for (const accommodation of accommodations) {
    const reviewCount = faker.number.int({ min: 5, max: 20 });

    const reviews = Array.from({ length: reviewCount }, () => ({
      accommodationId: accommodation.id,
      userId: faker.helpers.arrayElement(userIds),
      rating: faker.number.int({ min: 1, max: 5 }),
      comment: faker.lorem.paragraphs(2),
    }));

    await db.insert(reviewTable).values(reviews);
  }
}
```

## Seed Utilities

### Data Generators (illustrative pattern — not what this package does)

> Same correction as above: there is no `utils/generators.ts` in this package and no
> `faker.*` usage. `generateAccommodation`/`generateUser` below are hypothetical examples of
> the pattern's shape, kept for conceptual illustration only.

```ts
// Hypothetical example, not real code in this package.
import { faker } from '@faker-js/faker';

export function generateAccommodation() {
  return {
    name: faker.company.name(),
    slug: faker.helpers.slugify(faker.company.name()).toLowerCase(),
    description: faker.lorem.paragraphs(3),
    address: faker.location.streetAddress(),
    city: faker.location.city(),
    state: faker.location.state(),
    zipCode: faker.location.zipCode(),
    phone: faker.phone.number(),
    email: faker.internet.email(),
    website: faker.internet.url(),
    priceRange: faker.helpers.arrayElement(['$', '$$', '$$$', '$$$$']),
    rating: faker.number.float({ min: 3, max: 5, precision: 0.1 }),
  };
}

export function generateUser() {
  const firstName = faker.person.firstName();
  const lastName = faker.person.lastName();

  return {
    email: faker.internet.email({ firstName, lastName }).toLowerCase(),
    firstName,
    lastName,
    role: faker.helpers.arrayElement(['user', 'moderator']),
  };
}
```

### Batch Insertion

```ts
// utils/batch.ts
export async function batchInsert<T>(
  table: any,
  data: T[],
  batchSize = 100
) {
  for (let i = 0; i < data.length; i += batchSize) {
    const batch = data.slice(i, i + batchSize);
    await db.insert(table).values(batch);
    console.log(`Inserted ${Math.min(i + batchSize, data.length)}/${data.length}`);
  }
}
```

## Running Seeds

### From Root Directory

```bash
# Full reset and seed everything
pnpm db:fresh

# Or run seed package directly
pnpm --filter @repo/seed seed --reset --required --example
```

### Programmatically

```ts
import { runSeeds } from '@repo/seed';

await runSeeds({
  reset: true,        // Reset database first
  required: true,     // Seed required data
  example: true,      // Seed example data
});
```

## Seed Order

Seeds run in specific order to respect foreign key constraints:

1. Required system data (roles, categories)
2. Users
3. Destinations (hierarchy nodes first: countries, regions, provinces, then cities)
4. Accommodations
5. Events
6. Posts
7. Reviews
8. Amenities/Features (many-to-many)

### Destination Hierarchy Seeds

**Correction (T-025 verified)**: destination fixture JSON files carry only `destinationType`
and `parentDestinationId` — they do **not** carry `level`, `path`, or `pathIds`. Those three
hierarchy fields are **computed**, not authored, by `preProcessDestination` in
[`src/required/destinations.seed.ts`](src/required/destinations.seed.ts), which reuses the
same pure helpers `@repo/service-core` exports for this purpose
(`computeHierarchyLevel`/`computeHierarchyPath`/`computeHierarchyPathIds`/
`isValidParentChildRelation`). A parent's already-computed hierarchy fields are read from an
in-memory cache (`hierarchyBySeedId`, keyed by seed id, not the real DB id) built up as
`manifest-required.json` processes destinations root-first — no DB round-trip is needed.
Parent nodes (Argentina, Litoral, Entre Rios, Departamento Uruguay) must therefore be listed
before their children in the manifest.

The seed script resolves `parentDestinationId` from a seed-id reference to the real
deterministic UUID (see [Deterministic ids, not a Faker seed](#deterministic-ids-not-a-faker-seed))
during the same pre-process step, validating the parent-child type relationship
(`isValidParentChildRelation`) before computing this destination's own hierarchy fields.
Hierarchy nodes must be seeded in order from root (COUNTRY) to leaf (CITY/TOWN).

### Destination FAQs (SPEC-158)

The 22 CITY destination seeds (`001`–`022`) carry a top-level `faqs` array:

```json
"faqs": [
  { "question": "¿Cómo se llega a la ciudad?", "answer": "...", "category": "Cómo llegar" }
]
```

`faqs` is a 1-to-N child relation (`destination_faqs` table), NOT a column, so the
destination seed factory **excludes it in the `normalizer`** and creates the rows in a
`postProcess` hook that loops the array and calls `DestinationService.addFaq`, **forwarding
`category`** so the grouped FAQ accordion + `FAQPage` JSON-LD render correctly.

> **HOS-25 update**: accommodation FAQs now also **persist `category`**. As part of the
> deterministic-id rework (HOS-25 T-016), the accommodation FAQ path switched from
> `AccommodationService.addFaq` (which dropped `category`) to a deterministic model-direct
> insert (`AccommodationFaqModel.create`) that forwards `faq.category ?? null` — so
> accommodation and destination FAQs are now consistent on this. This is an intentional
> behavior change (the FAQ accordion can group accommodation FAQs by category too), not an
> oversight; the old "accommodation factory drops category" behavior is retired.

Content invariants are enforced by `pnpm check:package-scanners`, rule
`seed-destination-content-faqs` ([`scripts/package-scanners/rules-seed-fixtures.ts`](../../scripts/package-scanners/rules-seed-fixtures.ts)):
every CITY ships 5–7 FAQs, the baseline categories `Cómo llegar` / `Qué hacer` /
`Cuándo visitar` / `Servicios` are all present, question/answer lengths are within the
`BaseFaqSchema` bounds, and the markdown `description` stays within `[30, 8000]` chars.

## Best Practices

1. **Make seeds idempotent** - can run multiple times safely
2. **Use transactions** - rollback on error
3. **Respect foreign keys** - seed in correct order
4. **Generate realistic data** - curate representative static JSON fixtures (this package has no Faker dependency)
5. **Batch large inserts** - avoid memory issues
6. **Log progress** - show what's being seeded
7. **Handle errors gracefully** - clear error messages
8. **Separate required from example** - allow selective seeding
9. **Use TypeScript** - type-safe seed data
10. **Test seeds** - ensure they work after schema changes

## Example Seed Script

```ts
// seeders/complete-seed.ts
import { seedRoles } from './required/roles';
import { seedUsers } from './examples/users';
import { seedDestinations } from './examples/destinations';
import { seedAccommodations } from './examples/accommodations';

export async function runCompleteSeed() {
  console.log('🌱 Starting database seed...');

  try {
    // Required data
    await seedRoles();

    // Example data
    await seedUsers(50);
    await seedDestinations(10);
    await seedAccommodations(100);

    console.log('✅ Database seeded successfully!');
  } catch (error) {
    console.error('❌ Seed failed:', error);
    throw error;
  }
}
```

## CLI Usage

```bash
# Seed everything
pnpm seed

# Reset and seed
pnpm seed --reset

# Only required data
pnpm seed --required

# Only example data
pnpm seed --example

# Every supported flag, grouped by what it does (and which ones write)
pnpm seed --help
```

> `--count` used to be documented here. It never existed in the parser — example
> volume comes from the static JSON fixtures under `src/example/`, not from a
> flag. Since HOS-510 the CLI **refuses** unrecognized flags instead of ignoring
> them, so an invented flag now fails loudly rather than silently running the
> rest of the command without it. That bug had teeth: `pnpm db:seed:migrate
> --status` dropped the unknown `--status` and applied every pending
> data-migration instead of reporting them.

## Key Dependencies

- `@repo/db` - Database models and schemas
- `@repo/service-core` - Services used for permission-checked writes and hierarchy helpers
- `@repo/schemas` - Validation schemas

> There is no `@faker-js/faker` dependency in this package. Example data is static JSON
> under `src/example/**` — see [Deterministic ids, not a Faker seed](#deterministic-ids-not-a-faker-seed).

## Seed Data JSON Format

Static seed data files are in `src/data/<entity>/` as individual JSON files per record.

### Key Fields

- **`icon`**: Use actual icon component names (e.g., `"WifiIcon"`, `"PoolIcon"`), NOT generic names like `"amenity"`
- **`displayWeight`**: Integer controlling display order (higher = shown first). E.g., WiFi = 95, Pool = 80, Sauna = 30
- **`isBuiltin`**: Boolean for system-provided vs user-created items
- **`isFeatured`**: Boolean for highlighting on public pages
- **`applicableVerticals`** (SPEC-266): `string[]` of the verticals this catalog item applies to — any of `accommodation`, `venue`, `experience`. Required, min 1. Scopes which vertical's editor shows the item; shared-core items (wifi, parking…) list all 3. NOTE: the `name` column was dropped — there is NO `name` field in seed JSONs anymore; display labels live in `@repo/i18n` (`amenityNames.<slug>` / `featureNames.<slug>`), and the `slug` IS the i18n key.

Example amenity seed:

```json
{
    "slug": "wifi",
    "description": "Conexion Wi-Fi",
    "type": "CONNECTIVITY",
    "icon": "WifiIcon",
    "applicableVerticals": ["accommodation", "venue", "experience"],
    "isBuiltin": false,
    "isFeatured": true,
    "displayWeight": 95
}
```

## Seed Moderation Conventions

Seed fixtures use `"moderationState": "APPROVED"` as the default for both entity-level and media (`featuredImage`, `gallery`, `videos`) moderation fields. Seeded data is curated and pre-vetted, so it should not enter the system in a pending review state.

- **`APPROVED`** (default): Normal seed fixtures. Use this for every media asset and entity unless there is a specific reason otherwise.
- **`PENDING`**: Do NOT use in seed fixtures. This is the runtime default the moderation pipeline assigns to user-uploaded content awaiting review; seeding it would simulate an inconsistent state.
- **`REJECTED`**: Reserved for test fixtures that exercise the rejected-moderation branch. Keep the set small (currently `022-destination-ceibas.json` and `020-destination-larroque.json`, each with one gallery image flipped). Do not expand without a test-coverage justification.

If `moderationState` is missing from a fixture, `withModerationDefault('APPROVED')` in `src/utils/` fills it in. `MediaSchema.parse()` then fails loudly on any malformed media shape, so omissions are safe but malformed values are not.

## Notes

- The full `pnpm db:seed` script (which expands to `pnpm --filter @repo/seed seed --reset --required --example`) is **dev-only**. It wipes the database (`--reset`) and loads static-JSON demo content (`--example`), so it must never run against a production or shared staging database.
- **No build step required** (SPEC-189): the seed resolves all `@repo/*` dependencies from their `src/` directories via tsconfig path resolution (`tsx --tsconfig ./tsconfig.json`). Workspace deps do NOT need to be built before running the seed. Pass `--build` to `hops db-seed` as an escape hatch if a dep ever needs a `dist/` artifact.
- A curated `--required` run that excludes the `users` step IS the documented production day-1 step. The exact command is `pnpm --filter @repo/seed seed --required --exclude=users`. See [`docs/deployment/first-time-setup.md` Phase 4](../../docs/deployment/first-time-setup.md#phase-4-database-initialization) for the full bootstrap procedure, including how to create the first real admin user via Better Auth signup and promote them.
- The `users` step seeds [`admin-user.json`](src/data/user/required/admin-user.json) and `super-admin-user.json`, both with the well-known `admin@hospeda.com` email. Loading these on prod creates predictable admin credentials and must always be excluded.
- Always back up production data before running any seed command, even the curated production-safe one.
- Use `--reset` carefully — it drops all data. Never combine with a production database URL.
- `entity_views` is intentionally not seeded. It is an append-only telemetry table populated at runtime; seeding view counts would produce misleading dashboard KPIs.
- Seed data uses realistic values for better testing.
- Example data determinism comes from stable UUIDv5 fixture ids
  ([Deterministic ids, not a Faker seed](#deterministic-ids-not-a-faker-seed)), not from a
  repeatable Faker seed — this package has no Faker dependency.

**Last Updated**: 2026-07-07

<claude-mem-context>
# Recent Activity

<!-- This section is auto-generated by claude-mem. Edit content outside the tags. -->

*No recent activity*
</claude-mem-context>
