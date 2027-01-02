# CLAUDE.md - Hospeda Platform

## Project Overview

**Hospeda** is a modern web platform for discovering and managing tourist accommodations in Concepcion del Uruguay and the Litoral region of Argentina. Built as a TurboRepo monorepo with TypeScript, Astro, React, Hono, Drizzle ORM, and PostgreSQL.

### Technology Stack

- **Runtime**: Node.js >= 22.19 (`engines` in the root `package.json`; CI runs Node 22)
- **Language**: TypeScript (strict mode)
- **Package Manager**: pnpm 11.x (workspaces) — pinned by `packageManager`, so use `corepack pnpm`
- **Build System**: TurboRepo
- **Linter/Formatter**: Biome
- **Testing**: Vitest
- **Database**: PostgreSQL with Drizzle ORM
- **Authentication**: Better Auth
- **Monitoring**: Sentry
- **Deployment**: Coolify on a self-hosted VPS (API, Web, Admin) behind Cloudflare

### Architecture

```
hospeda/
├── apps/
│   ├── admin/        # TanStack Start admin dashboard (port 3000)
│   ├── api/          # Hono REST API server (port 3001)
│   ├── e2e/          # Playwright cross-app end-to-end suite
│   ├── mobile/       # Expo mobile app
│   └── web/          # Astro frontend with React islands (port 4321)
├── packages/
│   ├── ai-core/      # Provider-agnostic AI infrastructure (routing, metering, safety)
│   ├── analytics/    # Analytics helpers
│   ├── auth-ui/      # Shared authentication UI components
│   ├── billing-verticals-contract/ # The only interface between billing and verticals (HOS-1352)
│   ├── biome-config/ # Shared Biome configuration
│   ├── cache-tags/   # Cloudflare cache-tag vocabulary (HOS-369)
│   ├── config/       # Shared configuration + env registry
│   ├── content-moderation/ # Objectionable-content scoring
│   ├── db/           # Drizzle ORM models and schemas
│   ├── design-tokens/ # Shared design tokens (web + admin)
│   ├── email/        # Email service (Resend + React Email)
│   ├── feedback/     # Feedback widget support
│   ├── help/         # Help center articles (Markdown), index generator, shared search (HOS-2410)
│   ├── i18n/         # Internationalization (es/en/pt)
│   ├── icons/        # Shared icon components
│   ├── logger/       # Structured logging
│   ├── media/        # Cloudinary uploads, transforms, presets
│   ├── notifications/# Notification system
│   ├── payments/     # PaymentProvider interface, MercadoPago adapter, fake (HOS-1352)
│   ├── portal-routes/ # Owner portal route map shared by api and web (HOS-2410)
│   ├── schemas/      # Zod validation schemas (source of truth for types)
│   ├── seed/         # Database seeding
│   ├── service-core/ # Business logic services (BaseCrudService)
│   ├── tailwind-config/ # Shared Tailwind configuration
│   ├── test-clock/   # Test-only adjustable clock
│   ├── typescript-config/ # Shared TypeScript configuration
│   ├── utils/        # Shared utilities
│   └── verticals/    # Plans, effective set, trial, publication, authorization (HOS-1352)
└── scripts/          # Build and deployment scripts
```

## API Route Architecture

The API uses a three-tier route architecture:

| Tier | URL Pattern | Auth | Consumer |
|------|-------------|------|----------|
| **Public** | `/api/v1/public/*` | None | Web app (public pages) |
| **Protected** | `/api/v1/protected/*` | User session | Web app (user features) |
| **Admin** | `/api/v1/admin/*` | Admin + permissions | Admin panel |

- **Web app** (`apps/web`): Uses only `/public/` and `/protected/` endpoints. Never `/admin/`.
- **Admin panel** (`apps/admin`): Uses only `/admin/` endpoints. Exception: `/api/v1/public/auth/me`.
- See `apps/api/docs/route-architecture.md` for full reference.

## Development Guidelines

### Key Commands

```bash
# hops — the local CLI (scripts/client-tools, runs on bun)
hops                  # Interactive picker
hops <command>        # Run one directly (e.g. hops db-start)
hops --help           # The 18 commands
hops run <script>     # Any package.json script in the repo, with search
hops run <script> -- --flag   # Flags for the script go after `--`

# Development
pnpm dev              # Start all apps
pnpm dev:admin        # Start admin only
pnpm dev:all          # Start all apps with script

# Testing
pnpm test             # Run all tests
pnpm test:watch       # Watch mode
pnpm test:coverage    # Coverage report

# New test location (HOS-3703): in every workspace package that has a src/,
# *.test.ts(x) and *.spec.ts(x) files live under the package's own test/
# folder (apps/admin/test/, packages/schemas/test/, ...). The guard
# `pnpm check:new-test-location` freezes the ~530 tests that predate the rule
# in scripts/guards/test-location-allowlist.json (shrink-only, prune with
# --prune). Exempt: packages without src/ (apps/e2e), the scripts/ and docs/
# trees, and apps/web/integrations/<name>/test/ harnesses.

# Code Quality
pnpm lint             # Biome linting
pnpm format           # Biome formatting
pnpm check            # Biome check + fix
pnpm typecheck        # TypeScript validation

# Database
pnpm db:start         # Start PostgreSQL + Redis (Docker)
pnpm db:stop          # Stop database containers
pnpm db:migrate       # Apply pending versioned migrations (real drizzle-kit migrate)
pnpm db:generate      # Generate migration from schema changes
pnpm db:studio        # Open Drizzle Studio
pnpm db:seed          # Seed database
pnpm db:fresh         # Reset + migrate + seed
pnpm db:fresh-dev     # Reset + migrate + extras + seed + test users (dev shortcut; committed migrations only)
pnpm db:seed:ready-user <email>  # Mark one user ready (skip onboarding friction) - SPEC-264

# Build
pnpm build            # Build all packages
pnpm build:api        # Build API for production

# Deploy
# Production deploys are triggered manually from the Coolify dashboard
# (https://coolify.hospeda.com.ar) per app — auto-deploy on push is disabled
# by policy. CI runs lint/typecheck/test only; the deploy itself is a
# button click in Coolify after CI is green.

# Environment
pnpm env:check:registry  # Local: confirm app schemas match @repo/config registry (CI gate)
# Remote env management lives in hops env-* on the VPS (see docs/guides/env-management.md).
```

### Comandos de `hops` que reemplazan trabajo manual

Estos existen porque hacerlo a mano cuesta decenas de llamadas de herramienta.
**Usá el comando; no rehagas el método manual.** Cada uno se verificó contra la
realidad antes de entrar acá: unit con casos-trampa, mutación de sus guards
centrales, y los modos degradados forzados a mano.

| En vez de | Corré | Ahorro |
|---|---|---|
| Pollear el CI con monitores y notificaciones sueltas | `hops ci --wait` | ~20 llamadas → 1 |
| Armar el `gh pr view --json mergeable,mergeStateStatus,statusCheckRollup --jq …` antes de cada merge | `hops merge` | 4-6 llamadas → 1 |

**`hops ci --wait`** bloquea hasta que el run cierra y devuelve una línea. Leé
el **exit code**, no el texto:

- `0` verde · `1` rojo, conflicto, sin PR o error de consulta
- `3` **SIN ARRANCAR**: cero checks en toda la espera. No corrió nada — PR en
  conflicto, o un evento que GitHub dropeó. Se arregla redisparando, no debuggeando.
- `4` **TIMEOUT**: seguían corriendo al llegar al techo (`--timeout=<min>`, default 30).

`CI CORTADO` (exit 1) tampoco es un test roto: todos los checks fallados fueron
cortados por el `timeout-minutes` del job o por un push que los reemplazó. Se
re-corren; no se debuggean. Con una falla genuina en la mezcla vuelve a decir
`ROJO`.

`3` y `4` **NO son fallas**: son las dos formas de no saber. Reportar
cualquiera de las dos como "el CI falló" manda a debuggear un rojo inexistente.
No dice por qué falló (eso es diagnóstico aparte) ni si el PR se puede mergear
(para eso está `hops merge`).

**`hops merge`** dictamina si el PR se puede mergear y **NO mergea** — el merge
sigue siendo decisión del usuario. Da UNA razón, la primera que bloquea. Exit
`0` LISTO · `1` BLOQUEADO · `3` NO SÉ (GitHub nunca calculó la mergeabilidad;
tampoco es una falla). Dos cosas que el método manual dejaba pasar y este no:
`mergeable` viene `UNKNOWN` en la primera consulta porque GitHub lo calcula
recién cuando se lo pedís (medido: 3 de 8 PRs, resueltos todos en la segunda),
y **`BEHIND` bloquea aunque esté todo verde**, porque esos checks corrieron
sobre otro merge-base. Detalle completo en
[`scripts/client-tools/README.md`](scripts/client-tools/README.md).

### Coding Standards

- **TypeScript strict mode** with no `any` types
- **Named exports only** (no default exports)
- **RO-RO pattern** (Receive Object, Return Object) for all functions
- **Maximum 500 lines** per file
- **Comprehensive JSDoc** on all exported functions, classes, and types
- **Zod validation** for all runtime inputs
- **async/await** instead of .then() chains
- **Immutability** preferred (readonly, as const)
- **Typed error responses** with explicit error handling
- **`import type`** for type-only imports

### File Naming

- Components: `PascalCase.tsx` (React), `PascalCase.astro` (Astro)
- Utilities: `kebab-case.ts`
- Tests: `*.test.ts` or `*.test.tsx`
- Schemas: `entity-name.schema.ts`
- Models: `entity-name.model.ts`
- Services: `entity-name.service.ts`

### Testing Standards

- **Test-Informed Development**: Tests are mandatory, timing depends on context:
  - **Pure logic** (services, utils, schemas, validators): Write tests first when practical
  - **Integration code** (routes, components, wiring): Write tests alongside implementation
  - **Bug fixes**: ALWAYS write a regression test reproducing the bug before fixing
- **No tests = not done**: A task is NEVER complete without tests passing
- **AAA pattern**: Arrange, Act, Assert
- **Minimum 90% coverage** target
- **Run tests before committing**
- Test files live in `test/` directories alongside or within `src/`
- `.only()` and hard-coded `.skip()` are **forbidden** in committed code — CI will fail
- Use `it.skipIf(condition)` for legitimate conditional test skipping
- **Never run a full package suite locally.** Use `pnpm test:changed` or one file/directory; see [docs/guides/test-performance.md](docs/guides/test-performance.md)

### Billing and verticals (HOS-1352)

HOS-1352 replaced the QZPay stack. `packages/billing/` is deleted (HOS-1626), and
migration `packages/db/src/migrations/0125_robust_cassandra_nova.sql` dropped 41
legacy tables. Among them are `billing_customers`, `billing_subscriptions`,
`billing_plans`, `billing_prices`, `entity_subscriptions`,
`featured_listing_addon_grants` and `partner_subscriptions`. **Any doc, docblock or
memory that names one of those tables, `@qazuor/qzpay-*`, `loadEntitlements` or
`subscriptionMatchesDomain` as live is stale.** `scripts/check-no-legacy-billing-tables.ts`
holds the full list and fails CI if production code names one again.

This block describes the model only. It points to the specs and does not repeat
them:

- `.specs/HOS-1352-billing-verticals-redesign/` is the program. Start at
  `spec-consolidada/00-indice.md`; current decisions are in `01-decisiones-vigentes.md`.
- `.specs/HOS-1353-verticales-capacidades-y-autorizacion/` covers verticals, entitlements,
  limits, trial and authorization.
- `.specs/HOS-1354-billing-cobro-y-proveedor/` covers charging, subscriptions, the provider,
  reconciliation, promos and add-ons.

#### Three packages, one contract

| Package | Owns | Never |
|---|---|---|
| `@repo/verticals` (`packages/verticals`) | What a plan grants and how a listing lives: `authorization/`, `effective-set/` (+ `effective-set-cache/`), `plan-catalog/`, `publication/`, `quota/`, `trial/`, `coverage/` | imports `@repo/db` in `src` (row readers come in as ports) |
| `@repo/payments` (`packages/payments`) | The 8-capability `PaymentProvider` interface (`src/provider/payment-provider.ts:269`), the MercadoPago adapter (`src/adapters/mercadopago/`, no SDK), the fake (`@repo/payments/fake`) and the fake HTTP server (`@repo/payments/fake-server`) | knows about verticals |
| `@repo/billing-verticals-contract` | The ONLY place the two halves meet. It holds `BillingForVerticals` (`coverage`, `canCharge`, …) and `VerticalsForBilling` (`planPolicy`, `changeDirection`, `listing`, …) in `src/interfaces.ts`, their Zod schemas, the validation gate and `Clock`. `/testing` adds the simulators and shared case sets run against both implementations | holds an implementation |

The billing domain services live in `packages/service-core/src/services/billing/`
(subscription, payment, coverage, reconciliation, refund, promo, grant, addon). The
API surface is under `apps/api/src/routes/`: `billing-subscription/`, `webhooks/`
(`mercadopago.ts`), `plan-catalog/`, `trial/`, `billing-promo/`, `billing-refund/`,
`billing-reconciliation/`, `billing-deadlines/`, `billing-permanent-grant/` and
`vertical-deadlines/`. `packages/test-clock` provides the adjustable clock tests
inject. It is test-only: the system clock is injected at the `apps/api` composition
root.

#### Model facts a reader would otherwise get wrong

- **Catalog values are DB rows and keys are code.**
  - Plans, versions and their entitlements and limits live in
    `packages/db/src/schemas/vertical/plan-catalog.dbschema.ts` (`plan`,
    `plan_version`, `plan_version_entitlement`, `plan_version_limit`).
  - Add-ons live in `addon-catalog.dbschema.ts`.
  - Entitlement and limit KEYS live in `packages/schemas/src/catalog/`.
  - Migrations carry the key catalog as generated SQL. `scripts/check-catalog-sql.ts`
    (G18) fails on drift, and `check-catalog-key-usage` (G3) fails on a key that is not
    in the catalog.
- **New tables are singular.** Examples: `subscription`, `payment`, `refund`,
  `receipt`, `covered_period`, `courtesy_grant`, `permanent_grant`, `promo_code` and
  `trial` (`packages/db/src/schemas/vertical/`, `.../trial/`).
  - Subscription states are `SUBSCRIPTION_STATUSES` in `subscription.dbschema.ts:21`
    (`PENDING_AUTHORIZATION` … `GRACE_PERIOD` … `CHARGE_DECLINED`).
  - Subscription classes are `PRINCIPAL`, `COMPLEMENTO` and `LAPIDA`.
- **The trial is Hospeda's, never the provider's.**
  - It is a state machine in `packages/verticals/src/trial/`.
  - Each vertical declares its activation event in
    `packages/schemas/src/catalog/vertical-activation-event.ts`: `listing_published`
    for accommodation, venue and experience, `start_button_pressed` for tourist.
    `null` means the vertical has no trial (partner today).
  - `scripts/check-no-provider-trial.ts` (G11) fails any authorization that names
    `free_trial` or `first_invoice_offset`. Its header lists what it cannot see. The
    most important blind spot is a future first-charge date, which MercadoPago turns
    into a free trial on its own (EX-38).
- **Authorization is one pipeline.** `resolveListingAccess`
  (`packages/verticals/src/authorization/resolve-listing-access.ts`) runs these steps
  in order and records `evaluatedSteps`:
  1. vertical precondition;
  2. guest (step 1);
  3. administrative action (step 3);
  4. resource and ownership (step 4);
  5. coverage (step 5, per `OPERATION_PASSES_STEP5`);
  6. entitlement key (step 6, `OPERATION_STEP6_KEY`);
  7. limit (step 7).

  **A role never decides** (`check-role-never-decides`, G6). Permissions still gate
  routes through `PermissionEnum`.
- **Tourist VIP is inherited at runtime, not spread into plans.**
  - `resolveTouristVipInheritance` (`packages/verticals/src/effective-set/tourist-vip-inheritance.ts`)
    returns true when another vertical has a live non-trial title whose plan version
    has `inherits_tourist_vip`.
  - It is wired through `apps/api/src/routes/billing-subscription/tourist-vip-inheritance.ts`.
  - `sweepInheritedTouristVips` (in the `subscription-window-expiry` cron) sweeps it.
- **`featuredByEntitlement` is written by `syncListingFeatured` (HOS-1718).**
  - The writer is `packages/verticals/src/featured/sync-listing-featured.ts`. It runs from the
    coverage-notice listener (`apps/api/src/utils/listing-featured/featured-sync-listener.ts`,
    wired in `apps/api/src/index.ts`) and from the `listing-coverage-reconciler` cron
    (`reconciler-ports.ts`).
  - The legacy `syncFeaturedByEntitlementFor{Owner,Accommodation}`
    (`packages/service-core/src/services/accommodation/accommodation.sync-featured-by-entitlement.ts`)
    still has no production caller and is dead code.
  - One-time (`UNA_VEZ`) visibility add-ons are sold on the web purchase page since
    HOS-2179, paid on a Mercado Pago payment page (`purchasableOffers` in
    `apps/web/src/lib/billing/addon-purchase.ts`).
  - Public reads serialize `isFeatured` from that flag alone, through
    `resolvePublicIsFeatured` (`apps/api/src/utils/accommodation-featured.ts`).
  - There is still no owner-facing toggle (HOS-929).
- **The payer email is never confirmed.** `subscription.declared_payer_email`
  (`subscription.dbschema.ts:78-84`) holds what the payer DECLARED. The creations
  sweep uses it to find a loose preapproval. No code may read it as the payer's
  identity.
- **Every page in `src/pages` must stay session-blind.**
  Rule `cacheable-pages-are-session-blind` of `scripts/check-web-cache-contract.ts`
  (`pnpm check:web-cache-contract`) enforces it over all of `src/pages`. That is why per-user billing state on the plans pages is a
  client island.

#### Measured MercadoPago behaviour (kept because the adapter depends on it)

- **The fake reproduces it.** `packages/payments/src/fake/fake-lists.json` holds the
  measured behaviours: lies `M1`–`M13`, rules `RP1`–`RP13` and simulations.
  - Lies are ON by default.
  - A test may switch one off only with `honestAbout: [{ lie, why }]`, and
    `scripts/check-fake-lies.ts` (G15) enforces that.
  - Read the list before trusting a green test against the fake.
- **A preapproval read returns `payer_email` as an empty string.** It does so even on
  an authorized preapproval whose checkout supplied a good address. The adapter's read
  schema does not map it (`mercadopago-payment-provider.ts:92-119`). A payment read's
  `payer.email` is not mapped either, so do not build anything on a "confirmed" email
  from the provider.
- **A first charge names no preapproval since 2026-12-01 (HOS-2748, lie M15).**
  A `regular_payment` comes with `metadata: {}` and no `point_of_interaction`;
  renewals still carry both. The adapter links a charge by the OR of every source
  (metadata, POI, then our subscription id in `external_reference` confirmed by the
  preapproval's `/authorized_payments`), and `subscription_authorized_payment`
  notices decode to the charge they name. Never drop a source: MP changed it once
  without notice.
- **MercadoPago sends `null` for absent fields.** One example is
  `summarized.charged_quantity` on a never-charged preapproval. Read schemas wrap such
  fields in `nullAsAbsent` (`mercadopago-null-as-absent.ts`, HOS-1724).
- **Provider free trials are per payer and plan, and indistinguishable.** MercadoPago
  grants a preapproval's free trial once per `(payer, preapproval_plan)`, and a spent
  trial looks byte-identical to an unspent one (HOS-522, measured 2026-08-31). That is
  why no trial is ever asked of the provider (G11 above). The adapter reads
  `free_trial` back only as `freePeriodDays`, and that value is never our trial state.
- **Annual billing is a recurring preapproval.** It uses `everyMonths: 12`
  (`frequency_type: 'months'`; anything else is rejected on read). MercadoPago rejects
  `years`.
- **`charge` is deliberately unsupported by the adapter.** Recurring charges run on
  MercadoPago's schedule. `decodeNotice` accepts only `subscription_preapproval`,
  `payment` and `subscription_authorized_payment` (`packages/payments/README.md`).

#### Crons

`apps/api/src/cron/schedules.manifest.ts` is the authoritative list, and every job
file there is named after its job. The billing and verticals jobs are:

- **Listings:** `listing-coverage-reconciler`, `listing-inactivity-archive`,
  `listing-remote-deletion-retry`, `listing-retention-pass`.
- **Trial:** `trial-machine-expiry`.
- **Subscriptions:** `subscription-window-expiry`, `subscription-service-end`,
  `subscription-succession-reevaluation`, `subscription-grace-reminder`,
  `subscription-renewal-notice`.
- **Payments and reconciliation:** `payment-window-expiry`,
  `billing-creations-sweep`, `billing-reconciliation-sweep`,
  `billing-reconciliation-summary`.
- **Promos:** `billing-promo-ending-notice`, `archive-expired-promotions`.
- **Plan migration:** `plan-migration-notice`, `plan-migration-application`.
- **Retention:** `provider-notification-retention`.
- **Referrals:** `referral-qualification-sweep` (HOS-3060: hold, reward, banked retries).

None of the pre-HOS-1352 job names survive. Examples are `dunning`,
`trial-reconcile`, `entity-subscription-cache-reconcile` and
`featured-by-entitlement-reconcile`.

#### Guards

Each guard below runs as its own step in one of the two parallel CI Guards jobs,
`guards-1` (`Guards (1/2)`) and `guards-2` (`Guards (2/2)`) in
`.github/workflows/ci.yml`, and is also chained into `pnpm check:guards`. Being in
`check:guards` alone does NOT make a guard run in CI. A guard step lives in exactly
one of the two jobs, `ci-pass` needs both, and `scripts/__tests__/ci-guards-split.test.ts`
fails on a chained guard that neither job runs, a step in both, or a `ci-pass` that
needs only one.

- **Boundaries:**
  - `check-billing-verticals-boundary` (G14): billing and verticals import each
    other only through the contract.
  - `check-payments-boundary` (G16): no legacy billing library.
  - `check-no-legacy-billing-package`, `check-no-legacy-billing-tables`.
  - `check-verticals-no-addon-product-write`.
- **Values:**
  - `check:commercial-values` (`scripts/check-commercial-values-in-code.ts`, G7): no
    price constants in code.
  - `check-catalog-key-usage` (G3), `check-catalog-sql` (G18).
- **Verticals:**
  - `check-vertical-axis-items` (G1), `check-vertical-context` (G2a/b),
    `check-vertical-immutable` (G2c).
  - `check-grant-floor-by-vertical`, `check-addon-compatible-verticals`.
- **Machines:**
  - `check-clock-transitions-never-grant`, `check-transition-guards-disjoint`.
  - `check-verticals-machines-vocabulary`, `check-transitions-never-write-roles`.
  - `check-step5-declared`, `check-role-never-decides` (G6).
- **Provider:** `check-no-provider-trial` (G11), `check-fake-lies` (G15).

Read a guard's header before trusting its green. Most of them list what they do not
see.

### Local testing for billing entitlements (SPEC-143)

For entitlement gates, limit enforcement, route permission models, UI gates, and form persistence — work that has zero dependency on real MercadoPago — prefer **local-first** over staging redeploys.

`pnpm db:fresh-dev` creates 16 dev-only test users with real logins and **no billing state** (HOS-1416 removed every plan/subscription/addon fixture along with the legacy billing schema; the old 42-user role × plan × billing-state matrix is gone): staff (`editor`, `sponsor`), `tourist-free`, five HOST accounts (`host-basico`, `host-pro`, `host-premium`, `host-provider` which also owns a `host_trades` listing, and `host-venue` which also holds VENUE_OWNER), `venue-owner`, `experience-owner`, three CLIENT_MANAGER accounts (`complex-basico`, `complex-pro`, `complex-premium`), and three HOSTs owning an example listing with units (`host-complejo`, `host-hotel`, `host-hostel`, HOS-55; seeded on local and test databases only). The `-basico`/`-pro`/`-premium` suffixes no longer select a plan. Login with `<slug>@local.test` / `Password123!`. Full list in [`packages/seed/CLAUDE.md`](packages/seed/CLAUDE.md#test-users-spec-143-block-1-reduced-by-hos-1416). To re-seed only the test users (after a db wipe): `pnpm db:seed:test-users`. These users are seeded **ready to use** (no profile/welcome-tour/what's-new/password-change friction — SPEC-264); to ready a manually-created user, run `pnpm db:seed:ready-user <email>`.

Staging is still required for: MercadoPago checkout (`POST /api/v1/protected/billing/subscriptions`, the authorization redirect, webhook signature verification), Cloudflare cache revalidation, and cron behavior in production-like timing. Everything else goes local.

### Billing testing — manual smoke checklist required

Any PR that touches the billing surface (checkout, webhooks, cron, refund, admin billing ops, entitlements) MUST have the relevant manual staging smoke executed before merging to `staging`, in addition to CI passing. The vitest e2e suite uses an MP stub and cannot catch divergences between the stub and real MercadoPago behavior; the staging smoke against the real MP sandbox is the gate.

The checklist is `docs/billing/smoke-checklist.md` (HOS-1352), in two parts: a **staging** section and a **production** section.

Workflow:

1. Before opening the PR, identify which parts of the **staging** section of `docs/billing/smoke-checklist.md` the change exercises.
2. Run them against `https://staging.hospeda.com.ar` with the MP sandbox credentials configured on `hospeda-api-staging`.
3. File the sign-off entry inside the relevant part of the checklist (date, executor, PR number, result, notes).
4. Reference the sign-off in the PR description so reviewers can verify it.
5. For PRs that change the **billing CORE** (checkout, webhook handlers, billing crons, refund flow, admin billing ops), the **production** section of the same checklist MUST be executed too — that's the production go-live gate. Routine billing-touching PRs (UI tweaks, copy changes, schema additions) only need staging.

Failed smokes block merge. Notes-only passes (smoke surfaces a known documented bug from an engram entry) can merge but the bug entry must be linked from the PR.

### Smoke-gate labels for any spec (generalized 2026-07-02)

The label mechanism below isn't billing-specific — any spec can require post-merge
manual verification before it's actually done, and the labels + automation exist
for the general case. Billing just happens to be the domain that always needs it.

Three labels, each independently opt-in per issue:

- `status-needs-smoke-local` — needs manual verification in local dev.
- `status-needs-smoke-staging` — needs manual verification against the real VPS
  (staging). For billing specifically this is the checklist workflow above.
- `status-needs-smoke-prod` — needs manual verification against production, after
  merge to staging, before promoting to `main` (billing CORE only, per step 5 above;
  other domains rarely need this tier).

**Who decides which labels apply**: declared in the spec's `spec.md` frontmatter
when the spec is written, if the author already knows (e.g. anything touching a
third-party integration, real timing/cron behavior, or payment flow). If
unspecified, the implementing agent applies the relevant label(s) itself before
opening the PR, based on judgment. An issue that needs none of these gets no
label and follows the normal fast path straight to `Done`.

**Automation**: a GitHub Action (`.github/workflows/smoke-gate-sync.yml`) triggers
on any merged PR whose body contains a Linear magic word (`Closes`/`Fixes`/
`Resolves`/`Implements HOS-N`) — i.e. only the PR that actually completes the
spec, never an intermediate PR in a multi-PR spec (intermediate PRs must never
carry a magic word, per the existing closeSpec convention). If the referenced
issue still carries any `status-needs-smoke-*` label at that point, the Action
moves it to **In Review** (an existing Linear state, repurposed for this — not a
new workflow state). This also corrects the native GitHub↔Linear integration,
which reacts to the same magic word and may set the issue `Done` first; the
Action runs after and forces it back to `In Review` whenever a smoke label is
still present, so `Done` can never coexist with an outstanding smoke gate.

**Never mark an issue `Done` (via `/closeSpec` or otherwise) while any of these
three labels is still present** — their whole purpose is to make "waiting on
smoke" visible on the board instead of an issue silently sitting in
`In Progress`/`In Review` with no signal of what it's actually blocked on.
**Removing a label requires a sign-off comment on the issue, and nothing else
removes it.** The gate used to have automatic entry and manual exit, which
stranded 220 issues in In Review carrying a label nobody was going to retire; the
sign-offs that did exist died in artifacts and `localStorage`. So the act of
recording the smoke is now the act that retires the label — one gesture, not two —
and the record lives as a `<!-- smoke-signoff v1 -->` comment **on the Linear
issue**, never only in an artifact or in engram.

Two paths, and no others:

- **`/smoke HOS-N`** — one issue. Asks for environment, result and grade, writes
  the comment, retires that environment's label, closes the issue when no required
  environment is left.
- **The `smoke-tanda` skill** (`.claude/skills/smoke-tanda/SKILL.md`) — a batch:
  a user journey, a whole feature, or a set of merged PRs verified over several
  days. The owner approves the step→issue contract ONCE when the tanda opens, and
  from there the sign-offs are written the moment each step is observed.

This does not weaken the guarantee. The label still means "implemented but
unverified", and it still cannot be removed without a nominal, recorded
observation — what changed is that removing it now *requires* leaving that record,
where before it required nothing. Four invariants hold in both paths: a PR that is
not deployed on the target environment cannot be smoked there; a step must be bound
to an issue before its result is observed; an issue with any unverified criterion
does not close; and a failed write halts the batch instead of being queued.

**One failure lives in one open issue (2026-10-27).** When a criterion fails but
the rest of the issue works, the failed criterion is *transferred*: copied
verbatim to one follow-up issue that also inherits the `status-needs-smoke-*`
label, and the original closes with a `TRASPASO` sign-off. Only when the core of
the issue fails does it go back to In Progress — and then no follow-up is opened.
Never both. Detail in the `smoke-tanda` skill, I2 → *Transfer*.

An issue may require more than one environment. **prod ⊇ staging ⊇ local** by
default (a prod sign-off satisfies a staging or local label; never the inverse),
but when the environments cover genuinely distinct concerns — local for migrations
from scratch, staging for the MercadoPago sandbox, prod for Cloudflare and real
cron timing — each needs its own sign-off and the issue stays open until all are
signed.

### Work that waits for code to reach production: `espera-prod`

Some work can only be done once a specific commit is in production, for example
flipping a setting that depends on a fix, or running a backfill. Do not leave it
in Backlog relying on memory. Instead:

- add the workspace label **`espera-prod`** to the issue (team HOS or BETA);
- add one line to its description: `Espera en prod: <sha> [<sha>...]`.

On every push to `main`, `.github/workflows/espera-prod-sync.yml` checks the
labelled issues. Once every declared SHA is in `main`, it comments on the issue,
removes the label and moves the issue from Backlog to Todo. A labelled issue
with no declaration line, or with a SHA the repository does not know, turns the
job red and names the issue.

Being in `main` is not the same as being deployed. The prod deploy is still a
manual Coolify click, so confirm prod runs that commit before acting. Logic and
failure modes: `scripts/espera-prod-sync.sh`.

### What's New: every promoted PR carries a novelty decision (HOS-1214)

The What's New catalog is filled at the smoke sign-off and audited at the
promotion. Two moments, two jobs: one writes, the other catches what the first
missed.

- **The write** — Phase 2b of the `smoke-tanda` skill. On `Resultado: PASO` only,
  the flow **writes the entry without asking anything** (owner decision,
  2026-09-08): it drafts the `es` text from the sign-off's own `Observado` field,
  infers the audience, and commits it to
  `apps/api/src/data/whats-new/whats-new.ts` with `publishedAt: 'on-promotion'`
  (the writer never picks a date) via a `[HOS-N] docs(whats-new):` PR to
  `staging`, labelling every bound PR `whats-new-done` and recording the id on
  the sign-off's `Novedad:` line. Writing unattended is safe **because the marker
  keeps the entry invisible until the promotion resolves it** — an unwanted entry
  costs nothing until it is let through.
- **The review** — at the promotion, over every pending entry at once. The gate
  prints each one in full (id, audience, title, body) on the promotion PR, and
  `hops whats-new drop <id>...` withdraws the ones the owner does not want: it
  opens the PR itself and flips those entries' originating PRs to
  `whats-new-none`. Naming ids and merging is the whole gesture.
- **Editing the catalog by hand is fine, and nothing overwrites you.** The
  date-resolution workflow only ever replaces the literal
  `publishedAt: 'on-promotion'`; every other byte is copied through. Writing a
  real date by hand takes that entry out of the marker's protection (a past date
  is silently destroyed for every new account); changing an `id` is harmless
  while the entry is unpublished, and a collision is still caught by the guard;
  deleting an entry by hand works but leaves its PRs claiming an entry that no
  longer exists — which is why `drop` exists.
- **The two labels** — `whats-new-none` (evaluated, not a novelty) and
  `whats-new-done` (evaluated, produced or extended an entry). Exactly one per
  PR, never a third.
- **The gate** — a `staging` → `main` promotion PR fails if any PR in
  `origin/main..origin/staging` carries neither label, if a first-parent commit
  resolves to no PR at all (a direct push), or if a due entry still carries a
  `'machine'` translation mark. **It blocks for lack of a decision, never for
  lack of novelty**, and it blocks equally when it cannot determine the answer.
  Bot-authored and pre-cutoff PRs are exempt and reported as such — the cutoff is
  **derived**, not configured: the commit that added the gate workflow itself.
  Fix a red gate with `hops whats-new audit --fix`, which asks per PR and labels
  it — no push required.

### Git Conventions

- **Conventional Commits**: `type(scope): description`
- Types: `feat`, `fix`, `docs`, `style`, `refactor`, `test`, `chore`, `perf`, `ci`, `build`, `revert`, `workflow`, `types`, `del`, `misc`
- Atomic, focused commits
- Stage files individually (never `git add .` or `git add -A`)
- **Commit immediately after staging**.. never accumulate multiple `git add` groups without committing between them
- Exclude documentation/CLAUDE.md files from code commits (commit them separately if needed)
- Pre-commit hooks (husky + lint-staged + biome) run on ALL staged files.. if the hook fails, fix the issue and create a NEW commit (never amend)
- **Merge commit messages**: commitlint rejects `merge:` as a type. Use `chore: merge <source> into <target> (...)` instead.
- **PR titles MUST carry a work tag** (enforced by the `Validate PR Title` CI check — see [`.github/workflows/validate-pr-title.yml`](.github/workflows/validate-pr-title.yml)). Every PR title MUST start with one of three tags, before the conventional-commit type:
  - `[HOS-NNN]` — work that belongs to a spec tracked in Linear (team `Hospeda`, key `HOS`). This is the current convention (since the 2026-07-01 Linear tracking migration — see [Spec & Task Management](#spec--task-management)). Format: `[HOS-NNN] type(scope): description` (e.g. `[HOS-12] feat(web): unify loading states`).
  - `[SPEC-NNN]` — legacy tag for specs still in flight from before the Linear migration (tracked in the retired legacy spec system, not yet migrated to a `HOS-xxx` issue). Do not use for new specs.
  - `[NOSPEC:<slug>]` — small changes that do NOT go through the formal spec process (typos, infra one-offs, dependency patches). The `<slug>` is a short kebab-case identifier so multiple no-spec PRs are distinguishable at a glance. Format: `[NOSPEC:<slug>] type(scope): description` (e.g. `[NOSPEC:footer-copy] fix(web): typo in footer`).
  - The tag is non-negotiable: a reviewer must know which spec (or that none) a PR belongs to from the PR list alone. Bot-authored PRs (`dependabot[bot]`, `github-actions[bot]`) are exempt — the CI check skips them.

### Protected Branches — `main` and `staging`

`main` and `staging` are protected by convention. GitHub-side branch protection is currently NOT available (private repo on the Free plan; tracked as SPEC-103 T-002 / T-003 blocked on a plan upgrade). Until then, protection is enforced AGENT-SIDE by these rules — read them as non-negotiable:

1. **NEVER** `git push` directly to `main` or `staging` (including `*:main` / `*:staging` ref forms, force pushes, and `-u` initial setups). `.claude/settings.json` enforces this with `deny` patterns; if you find yourself reasoning about how to bypass them, STOP and re-read this section.
2. **NEVER** merge a PR to `main` or `staging` unless the PR's last CI run is fully green. "CI Pass" being SUCCESS is the gate. Skipped jobs are OK; failed or cancelled jobs are NOT. Verify via `gh pr view <N> --json statusCheckRollup` before any `gh pr merge`.
3. **NEVER** use `gh pr merge --admin` to bypass failing CI on `main` or `staging`. Admin override on these branches is a last-resort human decision, not an agent decision.
4. **NEVER** `git commit --amend` on `main` or `staging`. Always create new commits.
5. The only path to change `main` / `staging`: branch → PR (targeting that protected branch) → wait for CI green → `gh pr merge --merge` (preserves history via `--no-ff`).
6. Hotfix exception: if `main` needs an emergency fix and `staging` has soak-time work that cannot be promoted, branch from `main`, fix, PR to `main`, then back-merge `main` → `staging` via PR.

#### Dependabot security exception

Dependabot opens two distinct kinds of PR, and they target different branches by design:

- **Version updates** (the grouped weekly bumps in `.github/dependabot.yml`) honor `target-branch: 'staging'` and land on `staging`. They follow the normal 6-step flow.
- **Security updates** (driven by Dependabot security alerts) ignore `target-branch` entirely — GitHub ALWAYS opens them against the default branch `main`. This is expected platform behavior, not a misconfiguration.

Operative rule (verifiable without judgment):

1. A `dependabot` PR whose base is `main` IS, by construction, a security update (because every version update goes to `staging`). It may be merged to `main` via PR — provided **CI is fully green** (build + typecheck + tests + e2e + audit) — as an extension of the hotfix exception above. Never automerge; the merge stays a human decision.
2. After EVERY merge to `main`, back-merging `main` → `staging` is MANDATORY. The `sync-main-to-staging.yml` workflow opens that PR automatically; if it does not run, do it by hand. Skipping this does not avoid the problem — it MOVES the baseline-mismatch red from `main` to `staging` (a feature PR on `staging` then fails `pnpm audit` for a fix that only exists on `main`).
3. A security PR can be born red purely because `main` lags `staging` on an unrelated fix (e.g. a transitive `undici` override). That red is a baseline artifact, not the bumped dependency. Promote the missing fix into `main` first (or rebase the PR after the back-merge lands), then re-check.

#### Umbrella integration branches — `epic/**` (DEC-CI-001)

`epic/**` is a first-class branch type: the integration branch of a multi-epic program that must reach `staging` as ONE unit (currently `epic/HOS-1787-comer-y-salir`, `epic/HOS-1352-post-mvp`, DEC-ARCH-007, and `epic/HOS-2409-mi-cuenta-ui`). It is a declared exception to the 6-step flow below — do not "fix" it back:

1. The umbrella is cut from `staging`. Sub-epic/unit branches are cut from the **umbrella** and PR back into the **umbrella**, never into `staging` or `main`. Review happens on those PRs.
2. `staging` is merged INTO the umbrella periodically, as an obligation. Never the reverse until the end.
3. Only the umbrella's own PR goes to `staging`, once, when the program is done. **Declared exception (owner, 2026-11-20): `epic/HOS-2409-mi-cuenta-ui`** (Mi Cuenta visual redesign) goes to `staging` through its own PR at the close of EACH phase (HOS-2412…2416), is smoked there, and keeps going on the same branch. Its bug fixes that do not depend on the umbrella go straight to `staging` from branches cut from `staging`. Do not "fix" this back to a single promotion.
4. Enforced, not remembered: `scripts/check-umbrella-branch-target.sh` (Guards jobs + `pnpm check:guards`) fails any PR to `staging`/`main` whose branch carries commits from any `epic/*` branch on origin (discovered at run time, DEC-FAC-091; `UMBRELLA_BRANCHES` overrides the list) that the target does not have. Each umbrella's own PR is exempt.
5. Which workflows run on `epic/**`: `ci.yml` (push + PR), `e2e-pr.yml`, `validate-pr-title.yml`, `validate-docs.yml`, `codeql.yml` (push + PR); `docs.yml` already runs (no branch filter). They do **NOT** run there: `lighthouse.yml` and `a11y-sweep.yml` (they measure deployed pages and an umbrella deploys nothing), `whats-new-gate.yml` (a `main` gate by design), and **`smoke-gate-sync.yml`** — it moves Linear issues on merge, and sub-epic PRs carry `[HOS-NNN]` titles, so running it there would close every unit as done with nothing deployed (the PR #1982/#1983 footgun). Keep it off `epic/**`.
6. A `push` run of `ci.yml` on the periodic `staging` → umbrella merge measures the whole `staging` delta as new in the two diff-based checks (semgrep baseline and seed dual-write). Re-run it via `workflow_dispatch` with `baseline_ref: staging` instead of chasing that noise.

### Branch Workflow (since 2026-05-12)

ALL new work follows this 6-step flow (full reference: [`.claude/docs/git-branch-workflow.md`](.claude/docs/git-branch-workflow.md)):

1. Cut worktree/branch from **`staging`** (NOT `main`).
2. Make changes in that branch.
3. Leave everything green (typecheck + lint + test) on that branch.
4. Open PR targeting `staging`. The PR title MUST start with a work tag — `[SPEC-NNN]` or `[NOSPEC:<slug>]` (see Git Conventions → PR titles). CI (`Validate PR Title`) rejects PRs without it.
5. Merge PR into `staging`.
6. ONLY when the user explicitly says so (after soak time in staging), merge `staging` → `main`.

`main` is the validated baseline; `staging` is the integration line. Never branch features from `main`, never PR features into `main`. The only exception is a production hotfix (branch from `main`, fix, PR to `main`, then back-merge `main` → `staging`).

#### Post-merge: a merged PR is DONE — new work needs a new branch + new PR

When a PR is merged, GitHub closes it. Pushing additional commits to the same branch DOES NOT reopen the PR — those commits become orphans living on a branch with no review surface. This is silent — git accepts the push, you only notice later when the work isn't anywhere.

**Rules to prevent orphan commits:**

1. Before pushing to any branch that has had a PR opened against it, ALWAYS check whether the PR is still open:

   ```bash
   GITHUB_TOKEN= gh pr list --head <branch-name> --state all --json number,state,title
   ```

   If the PR is `MERGED` or `CLOSED`, the branch is done. Pushing more commits to it goes nowhere.

2. If you discover a bug or follow-up after the original PR merged, treat it as new work:

   ```bash
   git fetch origin staging
   git checkout -b fix/HOS-<n>-<followup-slug> origin/staging
   # cherry-pick or re-author the fix here
   git push -u origin fix/HOS-<n>-<followup-slug>
   GITHUB_TOKEN= gh pr create --base staging --head fix/HOS-<n>-<followup-slug> ...
   ```

3. Claude operating rule: BEFORE running `git push` on a branch you previously opened a PR from, run `gh pr list --head <branch>` and verify state. If `MERGED`/`CLOSED`, STOP and tell the user "the PR is closed — I need to cut a new branch for this follow-up". Never silently push to a closed-PR branch and assume the user will notice.

### Biome Lint Gotchas

Common biome errors that block commits:

- **`useDefaultParameterLast`**: Parameters with default values MUST come after required parameters. `fn(a, b = 'x', c)` fails.. use `fn(a, c, b = 'x')`
- **`noExplicitAny`**: `biome-ignore` comments on interface/type properties do NOT work.. use proper types like `SectionConfig[]` instead of `any[]`
- **`useExhaustiveDependencies`**: `useMemo`/`useEffect` must list ALL dependencies. When using properties from an object, pass the whole object (e.g., `[config]` instead of individual `config.title`, `config.basePath`, etc.)
- **`noUnusedVariables`**: Prefix unused parameters with `_` (e.g., `_c` instead of `c`)

## Patterns and Conventions

### API Routes (Hono)

- Use route factory functions (`createSimpleRoute`, `createOpenApiRoute`, `createListRoute`)
- Import schemas from `@repo/schemas`
- Use `ResponseFactory` for consistent responses
- Extract business logic to services.. keep routes thin

### Services (service-core)

- All services extend `BaseCrudService`
- Return `Result<T>` type for consistent error handling
- Permission checks use `PermissionEnum` only (never check roles directly)
- Use `runWithLoggingAndValidation()` for automatic logging

### Database (Drizzle)

- All access through models extending `BaseModel`
- Soft delete by default
- Use transactions for multi-step operations
- Initialize database once at app startup with `initializeDb()`

### Web (Astro)

- Astro components by default, React only when interactivity needed
- Minimize client-side JavaScript
- Use `client:*` directives wisely (prefer `client:idle` or `client:visible`)
- i18n for all user-facing text
- **Styling**: vanilla CSS / CSS Modules (`*.module.css` colocated with the component). Do NOT use Tailwind utility classes here — Tailwind is admin-only.
- Forms: native HTML + small custom hooks (NOT TanStack Form — that's admin-only)

### Admin (TanStack Start)

- File-based routing in `src/routes/`
- TanStack Query for server state
- Shadcn UI components for consistent UI
- Better Auth authentication with `beforeLoad` guards
- **Styling**: Tailwind CSS v4 utility classes. Do NOT use CSS Modules here.
- Forms: TanStack Form (`@tanstack/react-form`) + Zod schemas from `@repo/schemas` (validation via `schema.safeParse()` inside form handlers — NOT `zodResolver`)

## Environment Configuration

See [docs/guides/environment-variables.md](docs/guides/environment-variables.md) for the full reference and [docs/guides/env-management.md](docs/guides/env-management.md) for the operational workflow (local dev + Coolify prod). Each app has its own `.env.example` in its directory (e.g., `apps/api/.env.example`).

The canonical registry of all env vars lives in `packages/config`. Use `pnpm env:check:registry` to validate that app schemas are in sync with the registry (this is the CI gate; runs three per-app vitest suites). Remote env management is done via `hops env-*` on the VPS (see `docs/guides/env-management.md`).

### Adding a new environment variable (workflow)

When introducing a new env var, ALL of the following must happen in the same change:

1. **Register it** in `packages/config/src/env-registry.*.ts` with full metadata (`description`, `type`, `required`, `secret`, `defaultValue`, `exampleValue`, `apps`, `category`).
2. **Add Zod validation** in the consuming app's `env.ts` (e.g., `apps/api/src/utils/env.ts`).
3. **Update `.env.example`** in each consuming app with a safe placeholder value.
4. **Document it** if its purpose is non-obvious (in the relevant `docs/` guide or app `CLAUDE.md`).
5. **Set the value in Coolify** for every environment that needs it. Two equivalent paths:
   - **CLI (preferred for ops):** SSH to the VPS and run `hops env-set <kind> KEY VALUE` (or `--secret` for a masked prompt). Then `hops redeploy <kind>` to pick up the change.
   - **UI:** Open `https://coolify.hospeda.com.ar` → app (`hospeda-api-prod`, `hospeda-web-prod`, `hospeda-admin-prod`) → Environment Variables → add the new key → Save → Redeploy.

> Claude operating rule: when adding/modifying env vars, after step 4 STOP and tell the user "I added env var X to the registry — please set it in Coolify for `<app>` and trigger a redeploy (use `hops env-set <kind> KEY VALUE` from the VPS or the Coolify UI)". Never leave a registered var unset on the deployment platform.

Key environment variables:

```bash
# Database
HOSPEDA_DATABASE_URL=postgresql://user:pass@localhost:5432/hospeda

# Authentication (Better Auth)
HOSPEDA_BETTER_AUTH_SECRET=your-secret-key-min-32-chars
HOSPEDA_BETTER_AUTH_URL=http://localhost:3001/api/auth

# Trusted origins
HOSPEDA_API_URL=http://localhost:3001
HOSPEDA_SITE_URL=http://localhost:4321
HOSPEDA_ADMIN_URL=http://localhost:3000

# Server (no HOSPEDA_ prefix - framework-level)
NODE_ENV=development
API_PORT=3001
```

## Dependency Policy (Quick Reference)

| Need | Use | NEVER |
|------|-----|-------|
| Icons | `@repo/icons` | phosphor-react direct, inline SVG |
| Validation | Zod via `@repo/schemas` | yup, joi, class-validator |
| UI (Admin) | Shadcn UI | MUI, Ant Design, Chakra |
| UI (Web) | Astro components, React islands | Full React pages |
| Forms | TanStack Form + Zod (admin), native HTML (web) | Formik, React Hook Form |
| Tables | TanStack Table | ag-grid |
| Data fetching | TanStack Query (admin) | SWR, axios |
| Styling (Admin) | Tailwind CSS v4 | CSS modules, styled-components, vanilla CSS |
| Styling (Web) | Vanilla CSS / CSS Modules (`*.module.css`) | Tailwind utility classes, styled-components |
| Testing | Vitest + testing-library | Jest, Mocha |
| Lint/Format | Biome | ESLint, Prettier |
| Logging | `@repo/logger` | console.log in apps |
| i18n | `@repo/i18n` | i18next direct |
| Database | Drizzle via `@repo/db` | raw SQL, Prisma |
| Auth | Better Auth via `@repo/auth-ui` | Clerk, custom auth |
| Money | integer (centavos) | numeric(), float |
| HTTP | native fetch | axios |
| LIKE search | `safeIlike()` from `@repo/db` | raw `ilike()` from `drizzle-orm` |

Full details: [docs/guides/dependency-policy.md](docs/guides/dependency-policy.md)

## Common Gotchas

- **Amenity/feature catalog (SPEC-266)**: the `name` column was DROPPED. Display labels come from `@repo/i18n` (`accommodations.amenityNames.<slug>` / `accommodations.featureNames.<slug>`), keyed by `slug`. The amenity/feature slug regex now allows underscores (`^[a-z0-9]+(?:[-_][a-z0-9]+)*$`) — the slug IS the i18n key. Both tables carry `applicable_verticals text[]`; public catalog endpoints (`/api/v1/public/amenities|features`) accept `?applicableVertical=accommodation|venue|experience` to scope results. **BETA-90** (remove `name` → i18n by slug) is ABSORBED by SPEC-266 — do not plan it separately.
- **Points of interest (POI) catalog (HOS-113 → HOS-138/146)**: `points_of_interest` has NO `name` column (like SPEC-266's amenities/features). Display names come from the admin-editable multilang `nameI18n` column, degrading to a humanized slug when absent — resolve them with `translatePoiName()` (`apps/web/src/lib/poi-labels.ts`), NEVER by i18n key: **HOS-138 removed the legacy `destinations.poiNames.<slug>` keys entirely**. Only `type` (closed 9-value `PointOfInterestTypeEnum`) still resolves via i18n (`destinations.poiTypeLabels.<TYPE>`). Coordinates are plain `doublePrecision` `lat`/`long` columns, **nullable since HOS-138** — NOT the JSONB/string shape `accommodations`/`destinations` use elsewhere, so no `::numeric` casts or `long`/`lng` naming confusion. Relation to destinations is **many-to-many** via `r_destination_point_of_interest` (a POI can belong to several destinations; coordinates live on the POI row, not the join table). The destination detail page renders POIs **twice**: the SSR `list/grid` (`DestinationPOISection.astro`) stays the indexable content source, and **HOS-146** added a multi-marker map (`DestinationPOIMap.client.tsx`) below it as enrichment. Three things to know before touching that map: (1) `LocationMap` now has a `mode: 'multi'`, implemented in a SIBLING chunk (`MultiMarkerMapInner.client.tsx`), NOT by extending `LocationMapInner.client.tsx` — POI pins pull in `react-dom/server` + the icon table, and the split is what keeps the approximate/exact maps from paying for it; (2) the destination payload is **PRIMARY-only** — `NEARBY` POIs are fetched client-side from `GET /api/v1/public/destinations/:id/points-of-interest?relation=NEARBY` (Colón alone has 57; bundling them would inflate every consumer's payload for one toggle); (3) the initial frame is **destination-centre + p90 radius clamped to [1.5, 8]km**, NOT the POI bbox — HOS-141's pipeline marks POIs up to 39km away as PRIMARY, so a bbox fit yields 100-200km viewports on 20 of 22 destinations.
- **Partner tiers are gold/silver, and only gold has a page (HOS-294)**: `/{lang}/partners/<slug>/` is what separates the two paid partner plans — a silver partner has carousel presence and nothing else, and its logo links OUT to its own site with `rel="sponsored nofollow noopener"`. The old filtered directory at `/{lang}/partners/` was retired by owner decision and does not come back; that URL now 404s. The tier is never rendered publicly. Public reads answer 200/410/404, where **410 means `partner.revokedAt` is set and nothing else** (HOS-562, `packages/service-core/src/services/partner/partner.service.ts:608`) — a gold partner who merely stopped paying answers 404, not 410, because "stopped paying" is not "permanently gone" and they can come back. Partners are their own vertical (`VerticalEnum.PARTNER`, no trial — its activation event is `null`); the pre-HOS-1352 `partner_subscriptions` table and `reconcilePartnerForSubscription` are gone (see [Billing and verticals](#billing-and-verticals-hos-1352)). Full reference: [apps/web/CLAUDE.md](apps/web/CLAUDE.md).
- **Benefit usages are the repo's first "A declares, B confirms" flow (HOS-376)**: one party opens a `host_trade_benefit_usages` row and the COUNTERPART resolves it; only a `CONFIRMED` row counts for anything. Four things have no precedent elsewhere and are easy to break by analogy with code that looks similar. (1) `confirm`/`reject`/`reject/undo` are **role-blind** — the row's `declaredBy` decides who may answer, never the actor's role, because an account can be host AND provider at once (`host-provider@local.test` is seeded to prove it). They declare no `requiredPermissions`, and a static guard fails CI if one appears. (2) **Every foreign path answers 404, never 403**, including the declarant answering their own declaration (AC-6) — a 403 would confirm the id exists. On the admin side the same rule means the permission gate runs BEFORE the row lookup. (3) A provider is an ordinary account with no `HOST_TRADE_*` permission, so provider routes authorise by **row ownership**; the QR declaration is the one exception (`HOST_TRADE_VIEW`, which is what stops a passer-by who scanned a sticker). (4) Rejecting is **cheap on purpose** — the note is optional — because it is the only control keeping the public counters honest. Full reference: [apps/api/docs/route-architecture.md](apps/api/docs/route-architecture.md); the moderation asymmetry (host review APPROVED by default, provider reply always PENDING) is in [docs/guides/review-moderation.md](docs/guides/review-moderation.md).
- **Biome `useDefaultParameterLast`**: Params with defaults MUST come after required params
- **Biome `noExplicitAny`**: `biome-ignore` on interface/type properties does NOT work.. use proper types
- **Biome `useExhaustiveDependencies`**: Pass whole objects (e.g. `[config]`) not individual properties
- **Pagination**: Admin routes use `page`+`pageSize` (NOT `limit`). `createAdminListRoute` rejects unknown params
- **Env vars**: Server-side use `HOSPEDA_` prefix, client-side use `PUBLIC_` prefix (web) or `VITE_` prefix (admin)
- **No legacy env aliasing**: Per SPEC-035, env vars are validated by Zod against `HOSPEDA_*` names exclusively in `apps/api/src/utils/env.ts` (`ApiEnvBaseSchema`). There is NO runtime mapping from unprefixed names. The only accepted exceptions are platform-injected vars (`NODE_ENV`, `CI`, `API_PORT`, `API_HOST`) which are read as-is. See [docs/guides/environment-variables.md](docs/guides/environment-variables.md) for the full policy.
- **Auth**: NEVER check roles directly.. always use `PermissionEnum`
- **Three migration carriles** — (1) structural changes (tables/columns/indexes/FKs/enums) go to `packages/db/src/migrations/` via `pnpm db:generate` + `pnpm db:migrate`; (2) Drizzle-invisible objects (triggers, materialized views, CHECK constraints, special indexes) go to `packages/db/src/migrations/extras/` (hand-written, idempotent, re-applied by `pnpm db:apply-extras`); (3) **seed DATA changes** go to `packages/seed/src/data-migrations/` (numbered TS modules, ledgered in `seed_migrations`, run by `pnpm db:seed:migrate` — HOS-25). Run order on a live env: `db:migrate` → `db:apply-extras` → `db:seed:migrate`. **That order satisfies one direction only** — it is right for a data-migration that needs a column the schema carril ADDS, and wrong for one that needs a column the schema carril REMOVES, because `db:migrate` applies the whole pending batch before any data change runs. A backfill shipped in the same release as the `DROP COLUMN` of its source therefore reads nothing, moves zero rows, and is ledgered applied forever (HOS-433, measured in production: 18ms and `ok`). The fix is not a different order but the expand/contract split the structural carril already requires — backfill in release N, drop in N+1 — plus `meta.requiresColumns` on the migration so the runner aborts loudly if it is violated anyway (it refuses only when the column is missing AND its table still holds rows — an absent column over an empty table lost nothing). See [packages/db/CLAUDE.md](packages/db/CLAUDE.md), [packages/seed/CLAUDE.md](packages/seed/CLAUDE.md), and [docs/guides/migrations.md](docs/guides/migrations.md).
- **Seed dual-write rule (MANDATORY, HOS-25)** — when a change modifies **seed DATA that already lives in a live env** (add/rename/remove a `required` catalog row — amenity, feature, attraction, destination — or any `example` row with a deterministic id), the SAME PR MUST do BOTH: (1) edit the **baseline** (JSON fixture / TS constant) so a fresh DB is built correct, AND (2) add a numbered **data-migration** via `pnpm db:seed:make <slug>` so already-seeded staging/prod get the same delta. Editing only the baseline is a silent bug: fresh DBs are correct but live DBs never receive the change. A CI drift guard enforces this (`scripts/check-seed-dual-write.sh`, **fail-closed** since HOS-173: everything under `packages/seed/src/data/**` is guarded by default minus an explicit demo-only exemption list). Does NOT apply to seed **infrastructure** (seedFactory, utils, orchestrator), tests, types, or **demo-only synthetic `example` data** (fake accommodations, events, posts, reviews — content that must never represent a real environment). It DOES apply to curated `example` content bound for a live env (`partner`, `venue`, `hostTrade`, `postSponsor`, `postSponsorship`, `experiences`) — every fixture here has a deterministic id, so "non-deterministic example data" is not a real exemption. See [packages/seed/CLAUDE.md](packages/seed/CLAUDE.md).
- **`db:push` is dev-only** — NEVER run `drizzle-kit push` against the VPS. Use `pnpm db:migrate` for staging and production. On VPS use `hops db-migrate --target=staging|prod`.
- **`db:generate` before a schema PR** — the drift guard blocks CI if the TS schema changed without a committed migration file.
- **LIKE wildcard injection**: NEVER use raw `ilike()` from `drizzle-orm`. Always use `safeIlike()` from `@repo/db`, which auto-escapes `%`, `_`, and `\` metacharacters. CI will reject PRs with raw `ilike()` in production source. See `packages/db/src/utils/drizzle-helpers.ts`.
- **Querying `PermissionEnum` values: `lower()`, never a bare `LIKE`** — the enum does NOT use one convention. 13 values across 8 families spell a multi-word entity with dots (`event.organizer.manage`) while their own family uses camelCase (`eventOrganizer.create` + 6 siblings). Postgres `LIKE` is **case-sensitive**, so `where permission::text like '%organizer%'` returns **1 of 8** — and that partial result reads exactly like "the family is seeded to zero roles", which is the most believable false negative there is. Use `lower(permission::text)`. Both spellings are live in production and renaming means migrating real `role_permission` rows, so the split stays; `packages/schemas/test/enums/permission-naming-convention.guard.test.ts` freezes the 13 so a 14th cannot appear unnoticed.
- **API error contract** — what a route answers when it refuses is fixed by [`apps/api/docs/error-contract.md`](apps/api/docs/error-contract.md): the ORDER (auth 401 → permission 403 → input shape 400 → existence/ownership 404 → business rules) and the status/`error.code` pair for each case. Three rules bite most often: a 4xx is **never** `INTERNAL_ERROR`; a resource owned by somebody else answers **404, not 403** (a 403 confirms the id exists); and the guest actor carries a **real UUID**, so an auth guard must ask `isGuestActor(actor)` and never `!actor?.id`. Static guards enforce it and `createProtectedRoute` refuses to boot a route that leaves it.

## Single Source of Truth

Every piece of data, logic, or configuration MUST have exactly ONE canonical location. Never duplicate definitions.

| Aspect | Canonical Source | Never Duplicate In |
|--------|-----------------|-------------------|
| Types & validation | `@repo/schemas` (Zod schemas) | API routes, frontend, services |
| Business logic | `@repo/service-core` | API routes, frontend |
| Auth logic | `@repo/auth-ui` + Better Auth | Custom auth code in apps |
| Styling tokens | `@repo/tailwind-config` | Hardcoded values in components |
| i18n strings | `@repo/i18n` locale files | Hardcoded strings in components |
| Icons | `@repo/icons` | Inline SVGs, direct phosphor imports |
| DB access | `@repo/db` models | Raw SQL in services or routes |
| Env config | `@repo/config` | Per-app env parsing |
| Logging | `@repo/logger` | `console.log` in apps |

When introducing a new pattern, utility, or constant.. first check if it already exists in a shared package. If it does, use it. If it should be shared, add it to the right package instead of duplicating locally.

## Spec & Task Management

**Since 2026-07-01, Linear is the single source of truth for spec/roadmap tracking.**
All non-trivial work MUST go through Linear + `.specs/`. This replaced the old
in-repo tracking system (index.json + CSV) to eliminate desync across worktrees/agents —
see "Legacy system" below for why.

### Terminology: "spec" vs "issue"

These two words are used precisely in this repo and are NOT interchangeable:

- **"spec"** = a formal spec tracked in Linear team **`Hospeda`** (key `HOS`, e.g.
  `HOS-123`), with a `.specs/HOS-123-slug/` folder in this repo. Created via
  `/spec`, `/task-master:spec`, or resumed via `/startIssue`. This is what
  `/closeIssue` closes and what the rest of this section governs.
- **"issue"** (bare, with no other qualifier) = an item in Linear team **`Beta
  Feedback`** (key `BETA`, e.g. `BETA-96`) — a user/QA-reported bug or small item
  filed via the `/linear-backlog` skill. It has no `.specs/` folder and is not
  implemented through the workflow below. `/startIssue` and `/closeIssue` operate
  on Hospeda specs (`HOS-NNN`) despite the word "issue" in their names — Linear
  itself calls every tracked item an "issue" regardless of team, which is the
  source of the ambiguity; in this file, a bare "issue" always means `BETA-NNN`.
- If the team isn't clear from context, ask before creating or searching — never
  guess `HOS` vs `BETA` from the word "issue" alone.
- `Beta Feedback`'s name/key is under active reconsideration
  ([HOS-70](https://linear.app/hospeda-beta/issue/HOS-70)). If it's renamed,
  update every `BETA`/"Beta Feedback" reference in this file to match — this
  section is provisional on that key until HOS-70 resolves.

### Model

- **Linear** (workspace `hospeda-beta`, team **`Hospeda`**, key **`HOS`**) owns: which
  specs exist, their macro status (Backlog/In Progress/Done/Canceled), priority,
  dependencies/relations between specs, bugs, small tasks, "needs spec" ideas, owner
  decisions, env vars added/changed, migrations added, and global architecture/product
  decisions. Team **`Beta Feedback`** (key `BETA`) is the separate, pre-existing team
  for user/QA-reported bugs and small items (via the `/linear-backlog` skill) — it is
  NOT used for formal specs.
- **`.specs/HOS-<n>-<slug>/`** (repo root) owns: the technical spec (`spec.md`),
  Task Master's internal implementation tracking (`tasks/`), auxiliary docs (`docs/`),
  and an optional `closeout.md`. Read [`.specs/README.md`](.specs/README.md) before
  creating or resolving a spec — it has the full layout, frontmatter, and resolution
  rules ("spec 123" → `HOS-123` → `.specs/HOS-123-*/spec.md`).
- **Task Master** (the `task-master` plugin) is used ONLY for internal implementation
  tracking inside one spec's `tasks/` folder (task-from-spec, next-task, quality-gate,
  task-atomizer). It does NOT track specs globally anymore — do not treat any Task
  Master dashboard/index as authoritative for roadmap, priority, or macro status.
  `task-master:spec-allocation` (SPEC-NNN numbering) is retired for new specs: Linear's
  issue counter is the collision-free ID source now.
  - Hospeda's `.claude/project.config.json` already declares `taskMaster.backend: "linear"`
    (team `Hospeda`, key `HOS`), so `/spec`, `/tasks`, `/next-task`, etc. resolve
    against Linear. `qazuor/claude-code-plugins` task-master's Linear backend
    ([PR #2](https://github.com/qazuor/claude-code-plugins/pull/2)) merged
    2026-07-01; the plugin is live (verify locally installed version ≥ 2.4.0).
    The sync mechanism is the `index-sync` skill: on the Linear backend it calls
    `mcp__linear__save_issue` to move the issue's state, but **only when a real
    task-master command runs** (`/task-master:next-task`, `task-from-spec`,
    `quality-gate`, `replan`, `auto-loop`, ...). Hand-rolling the flow — reading
    `tasks/state.json` directly and skipping the actual slash command — silently
    skips the Linear write. When delegating "start/continue implementing spec
    HOS-N" to an agent, always instruct it to invoke the real task-master command
    as the first step, not to read the task state file directly.

### Workflow

1. **Before creating anything new** — search Linear first (`mcp__linear__list_issues`
   or the Hospeda team views) for an existing spec: a `kind-needs-spec` idea, an
   existing `kind-spec`, a related bug, or a pending owner decision. Don't create a
   duplicate.
2. **New feature/change, no `spec.md` written yet** → create (or use an existing)
   Linear issue in team `Hospeda` labeled **`kind-needs-spec`** (the default — see
   the labeling table below). Only once the spec is actually drafted and
   `.specs/HOS-<n>-<slug>/spec.md` exists (frontmatter `linear: HOS-<n>` +
   `statusSource: linear`) does the label change to **`kind-spec`**. Do NOT apply
   `kind-spec` at creation time — that's the exact bug that mislabeled
   HOS-68/69/70 (fixed in the `task-master` plugin's `spec-allocation` skill and
   `/task-master:spec` command, which now create with `kind-needs-spec` and
   relabel to `kind-spec` only after `spec.md` is published).

#### Labels when creating a Hospeda (`HOS`) issue

| Label | When |
|---|---|
| `kind-needs-spec` | **Default.** A new idea/request with NO `spec.md` written yet (Phase 1 not started). |
| `kind-spec` | Only once `.specs/HOS-<n>-slug/spec.md` already exists — the issue tracks an already-written formal spec. |
| `kind-owner-decision` | What's needed is an owner decision, not implementation work. |
| `area-*` (`area-web`, `area-admin`, `area-api`, `area-db`, `area-auth`, `area-billing`, `area-content`, `area-devops`) | Per which apps/packages the request touches — infer from context, apply as many as fit. |
| `source-*` (`source-owner`, `source-agent`, `source-promoted-from-beta`) | Reflects the issue's origin (owner request, an agent noticed it, or promoted from a `BETA-NN` item). |

Never guess a label that doesn't exist in Linear — validate against
`mcp__linear__list_issue_labels({team: "Hospeda"})` first if unsure.
3. **Implementing** → use `/task-master:task-from-spec` and `/task-master:next-task` as
   before, but tracking lives inside `.specs/HOS-<n>-<slug>/tasks/`, not a global index.
4. **Task completed** → quality gate (`/task-master:quality-gate`) before marking done.
5. **Macro status changes** (started / blocked / done / needs owner decision) → update
   the Linear issue's state + labels directly. Do not write status anywhere in the repo.
6. **Env vars / migrations / global decisions** discovered mid-implementation → record
   them on the Linear issue's "Env vars added/changed" / "Migrations added" / "Global
   decision log" sections, not in `.specs/`.
7. **Promoting an internal task to a Linear issue**: do this when a task blocks another
   spec, needs a second agent in parallel, survives as an out-of-scope follow-up,
   represents an owner decision, or must be visible on the roadmap independent of this
   spec's closure. Don't create a Linear issue per microtask — see [`.specs/README.md`](.specs/README.md).
8. **Closing a spec** → fill `.specs/HOS-<n>-<slug>/closeout.md` if warranted, update
   the Linear issue with what shipped/PRs/tests/smoke/follow-ups, and mark it Done.

### Resolving "spec N"

If the user says "work on spec 123", resolve it as Linear issue `HOS-123`, then open
`.specs/HOS-123-*/spec.md`. Never invent a new `SPEC-NNN` identifier for new work —
that numbering belongs to the retired legacy spec system (see below). If ambiguous
(could be a legacy `SPEC-123` still in flight), say so and ask.

### State Management Rules

- **ALWAYS** update task status when starting work (`pending` → `in_progress`) inside the spec's own `tasks/` folder
- **ALWAYS** run quality gate before marking a task `completed`
- **ALWAYS** update the Linear issue's state when starting/finishing a spec — this is now the ONLY place macro status lives
- **NEVER** leave a task as `in_progress` at the end of a session without documenting progress via `mem_session_summary`
- **NEVER** start working on code without first checking Linear + `.specs/` for a relevant spec/task
- If requirements change mid-work, use `/task-master:replan` instead of ad-hoc modifications, then reflect the change on the Linear issue

### Closing a spec — Linear state, not local files

Running `/closeSpec HOS-N` at the end of a spec's implementation is a standing
personal-workflow rule from the user's global `~/.claude/CLAUDE.md` (not repeated
here — that file is the source of truth for when it applies). What follows is
Hospeda-specific: how `/closeSpec` actually writes the state, and a live incident
worth knowing about before touching PR titles.

`/closeSpec` marks the Linear issue `Done` deterministically via the `index-sync`
skill's Linear backend (`mcp__linear__save_issue({id, state: "Done"})`) — see
`~/.claude/commands/closeSpec.md`. Do not hand-roll this with a raw
`mcp__linear__save_issue` call outside the command; keep the write path centralized.

**PR magic-word convention (belt-and-suspenders, not a replacement for
`/closeSpec`)**: the ONE pull request that truly completes a spec's implementation
(whichever PR that is — the only PR for a single-PR spec, or the final one for a
multi-PR spec) should include the literal phrase **`Closes HOS-N`** somewhere in
its PR **description** (GitHub/Linear only recognize magic words in the PR body,
never in a comment or the title alone). Merging that PR then auto-transitions the
Linear issue to Done via the GitHub integration, independent of whether
`/closeSpec` gets run afterward. **Never** put `Closes`/`Fixes`/`Resolves`/
`Implements` (or any other Linear magic word) in a partial/incremental PR that
does NOT complete the spec — doing so prematurely closes the issue on an unrelated
merge.

**Known-live footgun (hit twice already, 2026-07-02)**: Hospeda's Linear team has
`Settings → Workflows & automations → Pull request and commit automations →
"On PR merge, move to..."` set to `Done`, and this fires on ANY PR whose **title**
links an issue — no magic word required, no completeness check. PR #1982 (a batch
doc-migration PR) had `HOS-36` in its title and closed that issue with zero real
work done; PR #1983 did the identical thing to `HOS-54` (an Urgent-priority issue)
the very next attempt. Both were manually reverted to Backlog. **Until the owner
disables this automation** (set `On PR merge, move to...` to `No action`, leaving
only `/closeSpec` and deliberate `Closes HOS-N` magic words as valid close paths),
treat any bare `HOS-N` mention in a PR **title** as a live risk: after merging such
a PR, spot-check `mcp__linear__get_issue` on every issue named in that title before
trusting its state, and prefer NOT putting an HOS-N in a PR title unless that PR is
genuinely the completing work for that issue.

**The same automation also fires on PR OPEN, not only on merge** (measured
2026-09-05). Opening PR #3237 — a docs-only PR publishing a spec, carrying no magic
word — with `[HOS-1183]` in its title moved that issue straight from `Backlog` to
`In Progress` on its own. So the spot-check above is needed at BOTH ends: once when
the PR is opened, and again after it merges. This matters most for the Phase 1
docs PR, whose title the `Validate PR Title` check REQUIRES to carry the tag — the
tag is not optional, so the state drift is not avoidable by naming, only by
correcting it afterwards. A spec whose implementation has not started belongs in
`Backlog`; move it back by hand.

**When a merge does NOT move the issue, suspect the automation, not the labels.**
The `smoke-gate-sync` Action calls the Linear API over `curl`, and a degraded API
that answers 5xx with an HTML body used to abort that job with a bare
`Process completed with exit code 5`, leaving the issue in its pre-merge state with
its `status-needs-smoke-*` labels intact — invisible from Linear's side, where the
issue simply looks untouched. The job now validates the response and exits naming
every issue it could not move, but the check that catches this in one step is the
same either way: compare the issue's `updatedAt` against the merge time. If it is
older, no automation touched it, and the state has to be set by hand.

### Legacy system — do not use for new work

The in-repo tracking system that preceded Linear (a specs index, a tasks index and
a prioritization CSV) was retired as a source of truth on 2026-07-01 and its folder
was deleted from the repo by HOS-1352 (U1). So:

- **NEVER** create a new `SPEC-NNN` identifier for new work.
- **NEVER** trust a status recorded by that retired system without verifying against
  `gh pr list` / actual code — the migration audit found several specs silently
  shipped-but-never-closed there (real precedent, not hypothetical:
  SPEC-239/285/289/291 were fully merged while the index still said `in-progress`).
- `scripts/render-specs-prioritization.py` (the CSV viewer/editor) was removed
  entirely along with the `pnpm specs:board` script — it has no replacement, since
  live tracking now lives in Linear directly.
- If you finish a legacy `SPEC-NNN` spec that never got a Linear issue, migrate it on
  close: create the `HOS-xxx` issue (kind-spec, state Done) summarizing what shipped,
  and optionally move its `spec.md` into `.specs/HOS-xxx-slug/`.

## Important Notes

- Default locale is Spanish (`es`) for the Argentina market. Supported locales: es, en, pt
- Billing integration uses MercadoPago (Argentina payment processor)
- All packages are tree-shakeable with ESM
- Schemas package (`@repo/schemas`) is the single source of truth for types
- Service-core package contains all business logic.. API routes are thin wrappers

## App-Specific Documentation

Each app/package has its own `CLAUDE.md` with detailed instructions:

- [Admin App](apps/admin/CLAUDE.md) - TanStack Start dashboard
- [API App](apps/api/CLAUDE.md) - Hono REST API
- [Web App](apps/web/CLAUDE.md) - Astro frontend
- [Database](packages/db/CLAUDE.md) - Drizzle ORM
- [Schemas](packages/schemas/CLAUDE.md) - Zod validation
- [Service Core](packages/service-core/CLAUDE.md) - Business logic
- [i18n](packages/i18n/CLAUDE.md) - Internationalization
- [i18n Docs](packages/i18n/docs/README.md) - i18n guides and API reference
- [Icons](packages/icons/CLAUDE.md) - Icon components
- [Logger](packages/logger/CLAUDE.md) - Logging
- [Auth UI](packages/auth-ui/CLAUDE.md) - Auth components
- [Auth UI Docs](packages/auth-ui/docs/README.md) - Auth UI guides and quick start
- [Notifications Docs](packages/notifications/docs/README.md) - Notification system guides
- [Tailwind Config](packages/tailwind-config/CLAUDE.md) - Design tokens
- [Seed](packages/seed/CLAUDE.md) - Database seeding

## Project Documentation

- [Architecture Decisions (ADRs)](docs/decisions/README.md) - Why we chose each technology
- [Guides](docs/guides/README.md) - Step-by-step development guides
- [Dependency Policy](docs/guides/dependency-policy.md) - What to use for what
- [Full Documentation Index](docs/index.md)

## Spec Workflow + Worktrees

Hay **DOS fases separadas**, y el worktree se crea SOLO en la segunda. Crear un
worktree clona node_modules (cientos de MB) + una DB por worktree; hacerlo solo
para escribir los docs de una spec desperdicia disco al pedo. Por eso el worktree
se difiere hasta que realmente se arranca la implementación.

> **Desde 2026-07-01**: el número de spec sale de Linear (`HOS-<n>`), no de una skill
> de allocation local. Ver [Spec & Task Management](#spec--task-management) para el
> modelo completo. Lo que sigue solo cambió en la numeración/paths; la lógica de
> "worktree recién en Fase 2" sigue igual.

#### Fase 1 — Crear la spec (NUNCA se crea worktree)

Cuando el usuario pide una **spec nueva** (vía `/task-master:spec`, `/spec`, o creando
un dir nuevo en `.specs/HOS-<n>-slug/`):

1. **NO crear worktree ni el branch de implementación.** Trabajar en una **branch
   ligera de docs**, sin worktree. Una branch de git es gratis (unos KB); lo caro
   es el worktree (node_modules + DB), y eso NO se crea en esta fase.
2. **Crear (o reusar) el issue en Linear primero** (team `Hospeda`, label
   `kind-needs-spec` por default — recién pasa a `kind-spec` cuando ya existe
   `spec.md`, ver [Spec & Task Management](#spec--task-management) → "Labels when
   creating a Hospeda issue") — el número `HOS-<n>` sale de ahí, nunca se inventa.
3. **Generar los docs** en `.specs/HOS-<n>-slug/spec.md` (frontmatter con
   `linear: HOS-<n>` + `statusSource: linear`). Sin índices que actualizar — el
   macro-estado vive en el issue de Linear, no en el repo.
4. **Versionar y mergear sin worktree**: desde el working tree actual,
   `git fetch origin staging` + `git checkout -b spec/HOS-<n>-docs origin/staging`,
   commitear SOLO los archivos de la spec, y abrir PR a `staging` con título
   `[HOS-<n>] docs(spec): ...`. La spec queda en staging sin haber materializado
   un worktree.
5. La spec existe y está versionada, pero **sin entorno de desarrollo todavía**.
   Eso es deliberado: el entorno se arma recién al implementar.

#### Fase 2 — Implementar la spec (RECIÉN acá se crea el worktree)

Cuando se arranca la **implementación** de una spec ya creada (el usuario lo pide
explícitamente, o se empieza a tocar código):

1. **Crear worktree + branch de implementación por default, sin preguntar** (la
   política global de `~/.claude/CLAUDE.md` "preguntar primero" NO aplica para
   implementación de specs formales — el usuario eligió default-on para este caso).
2. **Nombre**: `spec-hos-<n>-<slug>` (ej: `spec-hos-12-booking-calendar-ui`).
3. **Path**: `../hospeda-spec-hos-<n>-<slug>` (al lado del repo, no dentro).
4. **Branch**: `spec/HOS-<n>-<slug>` (Linear matchea el ID en cualquier parte del
   nombre de branch, así que este prefijo sigue auto-linkeando en GitHub).

Specs legacy todavía en curso desde antes de la migración (del sistema de specs
retirado, sin issue `HOS-xxx` propio) siguen usando la convención vieja (`spec-<NNN>-<slug>`,
branch `spec/SPEC-<NNN>-<slug>`) hasta que cierren o se migren.
5. **Antes de crear**: correr `git worktree list` y revisar. Si ya existe una worktree para esa spec (matching nombre o branch), USAR esa en lugar de crear nueva. Avisar al usuario "ya existe la worktree X en path Y, sigo ahí".
6. **Después de crear (OBLIGATORIO copiar env)**: ejecutar SIEMPRE, desde la raíz del repo, `./scripts/copy-env-to-worktree.sh <ruta-ABSOLUTA-del-worktree>`. El script lee `.worktreeinclude` y copia los `.env.local` / `docker/.env` gitignored que `git worktree add` NO copia solo. Sin esto la worktree no arranca. **Usar ruta ABSOLUTA siempre** (tanto en `git worktree add` como acá): `git worktree add ../foo` resuelve el `..` contra el cwd del shell, NO contra la raíz del repo, y si el cwd es un subdir crea el worktree anidado en el lugar equivocado. Después avisar al usuario el path absoluto y sugerir abrir nueva terminal o `cd` ahí. **Atajo**: `bash ~/.claude/skills/worktree/scripts/wt-create.sh <type> <slug>` hace `git worktree add` + esta copia de env + `pnpm install` + build de packages en un solo paso (respeta los patrones de `.claude/project.config.json`).
7. **Guardar nota** en engram con `topic_key: spec/HOS-<n>-<slug>/worktree` con path + branch + estado, para que futuras sesiones la encuentren.

### Operar el worktree (levantar / bajar la app)

Para correr la app en un worktree (los 3 servers con puertos + DB aislados), **NO levantes los servers ni armes la DB a mano** — usá los comandos del skill `worktree` (vive en `~/.claude/skills/worktree/`, manejado por `.claude/project.config.json`). Los scripts que corren de verdad son los del repo, en `scripts/worktree/`: `hops` los usa directo y los del skill les delegan. Un arreglo a esos scripts va acá, por PR; tocar la copia del skill no cambia nada en este repo. Guía completa: [`docs/guides/worktree-dev-environments.md`](docs/guides/worktree-dev-environments.md).

Dos pares simétricos:

- `hops servers-up` — levanta todo: puertos libres, DB por worktree clonada del template (o auto-heal), env, build de packages, 3 servers, health wait. Idempotente.
- `hops servers-down` — para los servers **solamente** (DB + worktree quedan; `servers-up` reinicia al instante).
- `hops wt-clean` — borrado interactivo de worktrees: teardown total (servers + DB + worktree + branch); funciona desde adentro del worktree.
- Para crear: `bash ~/.claude/skills/worktree/scripts/wt-create.sh <type> <slug>` directo, o `hops start-issue HOS-N`, que arma el worktree del issue.

Bootstrap (una vez por máquina): `bash ~/.claude/skills/worktree/scripts/wt-db.sh build-template` crea `hospeda_template` desde `hospeda_dev` para que los worktrees clonen la DB al instante.

> Sub-agentes: NO heredan el catálogo de skills. Si delegás trabajo de worktree, pasales en el prompt el path `~/.claude/skills/worktree/SKILL.md` y esta sección.

### Excepciones (NO crear worktree ni siquiera al implementar)

Incluso en la Fase 2, NO crear worktree cuando:

- Es una spec **delta** o continuación de una spec existente — ya tiene su worktree.
- Specs marcadas como `status: draft-exploration` en frontmatter (todavía exploratorias, no formales).
- Trabajo de SOLO documentación / lectura (sin edits a código) — incluida la Fase 1 (crear la spec), que por definición NUNCA crea worktree.

Para cualquier OTRO trabajo que NO sea spec formal, aplica la política global "Worktree Policy" en `~/.claude/CLAUDE.md` (preguntar primero al usuario si quiere worktree).
