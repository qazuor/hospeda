# F7. Guards out of vitest

Parent: [spec.md](../spec.md) (HOS-2799). Linear phase issue: `HOS-<F7>`.
Hard dependency: F0. Soft dependency: F1 T-1.7, the Guards split. Follows spec section 6.4.

## Goal

Tests that only read source files and assert a rule (static guards) stop paying vitest's
per-file import and setup cost in the unit shards. Each one becomes one of:

- a fast `scripts/check-*.ts` guard;
- a test in a dedicated `static` vitest project with no setupFiles and the node
  environment.

Cheap, staged-scoped guards also run in pre-commit through one runner. `test:scripts` and
the bun suites run only when their inputs change.

## Rationale (estimates, E)

- **apps/api:** 77 pure static guard files, ~278 tests (report 03 D).
- **apps/web:** 545 files read source or data from disk without rendering; 277 of them are
  pure string scans (report 04 B). Each pays web's jsdom setup and lazy i18n bootstrap.
- **Packages:** ~28 scanners and the seed fixture checks (report 05 E).
- **admin:** the route-permission tests (report 04 C3) assert the same rule per route file.
- **Guards job:** `test:scripts` takes 98 s and runs on every PR, even when nothing under
  `scripts/` changed (measured, report 01).
- **Pre-commit:** the ilike scan greps the whole repo on every commit. It is not
  staged-scoped (verified, `.husky/pre-commit` step 1.5).

## Scope: files to touch

- New `scripts/precommit/run-staged-guards.ts`, `scripts/precommit/registry.ts` and their tests.
- `.husky/pre-commit`: replace step 1.5 with the runner.
- New `scripts/check-api-static-guards.ts`, `scripts/check-web-*.ts` (clusters),
  `scripts/check-package-scanners.ts` and `scripts/check-admin-route-permissions.ts`, each
  with a non-vacuity test under `scripts/__tests__/`.
- The deleted vitest guard files.
- `apps/web/vitest.config.ts` and `apps/api/vitest.config.ts`: a `static` project.
- `.github/workflows/ci.yml` and root `package.json`.

## Design

### T-7.1 Staged-file pre-commit runner

- **`registry.ts`** exports
  `readonly GuardEntry[] = [{ id, globs, run: ({ files }) => Promise<{ ok, messages }>, budgetMs }]`.
- **`run-staged-guards.ts`:**
  1. reads `git diff --cached --name-only --diff-filter=ACMR`;
  2. matches each entry's globs;
  3. runs the matching entries in-process (imported `run()`, never `spawn tsx`);
  4. prints per-guard timings and fails on any `ok: false`.
- **Budget.** When a guard exceeds `budgetMs` (≤ 2000), the runner prints a warning naming
  it. A test asserts every registered guard's `budgetMs` ≤ 2000.
- **Initial entries**, each staged-scoped:
  - unsafe-ilike (a port of `check-unsafe-ilike.sh` logic over the staged files only);
  - `check-vitest-worker-cap`;
  - `check-no-disabled-tests`;
  - `check-permissive-status-asserts` (if F4 has landed);
  - `check-one-test-location` (if F6 has landed).
- **CI still runs every guard repo-wide** in the Guards jobs. Pre-commit is a fast subset,
  never the gate.

### T-7.2 api static guards → one script

- **Inventory.** List the api tests that only `readFileSync`/`readdirSync`/`glob` source
  files and assert a pattern, with no `initApp`, no mocks and no imports from `src` beyond
  constants. Commit the list in this doc.
- **Port** them into `scripts/check-api-static-guards.ts`, one named rule each (~55 after
  merging rules that are the same). Each rule keeps its original header text and blind
  spots.
- **Non-vacuity tests**: one failing and one passing fixture per rule, table-driven.
- **Wiring:** its own Guards step and in `check:guards` (spec section 6.4 wiring rule).
  `check-ci-guard-wiring` (T-3.7) enforces it.

#### T-7.2 inventory (measured on `staging` at `df5f8f841d`)

**Method.** Of the 1,796 api unit test files (`apps/api/test` and `apps/api/src`, integration
and e2e excluded), 127 read files (`readFileSync`, `readdirSync`, `readFile`, `globSync`). 91
of them use no `initApp`, `vi.mock`, `vi.fn`, `vi.spyOn` or `.request(`. Each of the 91 was
read and classified by what it imports.

**Ported: 59 files into 58 rules** of `scripts/check-api-static-guards.ts` (rule modules under
`scripts/api-static-guards/`). They import only `node:*` and `vitest` (one also `glob`).
`venue-public-list-no-contact-info` and `experience-public-list-no-contact-info` were the same
rule for two verticals and are merged into `public-list-no-contact-info`. Each rule keeps its
original header and blind spots. The inline detector cases of the old files are in
`scripts/__tests__/check-api-static-guards.helpers.test.ts`. The 59 files are the rows of the
deletion ledger below.

**Left for T-7.6 (static, but a plain script would be lossy): 13.**

| File (`apps/api/test/…`) | Why it stays in vitest |
|---|---|
| `static-guards/image-size-patched.guard.test.ts` | Resolves the installed `image-size` through Node's module resolution (`createRequire`). The fixture overlay cannot model installed packages. |
| `static-guards/better-auth-expo-bundled.guard.test.ts` | Same: its last case resolves the installed plugin's entries and walks their chunks. |
| `guards/no-umami-write-credential.guard.test.ts` | Imports `ENV_REGISTRY` (`@repo/config`). |
| `lib/auth-email-layout-wiring.guard.test.ts` | Imports `AUTH_EMAIL_KEYS` from `src`. |
| `cron/entity-views-retention.guard.test.ts` | Imports `ENTITY_VIEWS_RETENTION_DAYS` (`@repo/service-core`). |
| `routes/video-gate-shape.guard.test.ts` | Imports `LISTING_SECTIONS` (`@repo/schemas`). |
| `routes/conversation-pending-message-leak.guard.test.ts` | Walks the runtime Zod schemas of `@repo/schemas`. |
| `utils/error-contract.guard.test.ts` | Imports `MAPPED_HTTP_STATUSES` from `src` and a test helper. |
| `routes/u1-gate-inventory.guard.test.ts` | TypeScript AST (`typescript`). |
| `scripts/scripts-tsx-load.test.ts` | TypeScript AST. |
| `scripts/tsx-jsx-coverage.guard.test.ts` | TypeScript AST. |
| `static-guards/integration-suite-coverage.guard.test.ts` | Imports the integration vitest config and suite module. |
| `scripts/ai-sweep-feature-coverage.guard.test.ts` | Imports the AI sweep generator and `@repo/schemas`. |

**Not static guards: 19.** They import and run product code (or a database), and read files
only as fixtures or as one half of a mixed test. T-7.6's split of mixed files decides whether
any has a static half worth moving: `cron/conversation-email-urls.test.ts`,
`cron/email-outbox-template-registry.guard.test.ts`, `cron/mp-cron-stagger.guard.test.ts`,
`integration/trial/trial-clock.test.ts` (database), `lib/auth-admin-access.test.ts`,
`lib/indexnow-visibility.test.ts`, `mcp/tools/activity-labels.registry.test.ts`,
`mcp/tools/required-permissions.registry.test.ts`, `routes/ai/protected/poi-allowlist.test.ts`,
`routes/email-unverified-staff-bypass.guard.test.ts`, `scripts/ai-sweep-contexts-parity.test.ts`,
`scripts/ai-sweep-tasks-parity.test.ts`, `services/listing-brochure-render.test.ts`,
`services/listing-brochure.test.ts`, `utils/provider-watch/provider-watch-measurement-id.test.ts`,
`utils/zod-i18n-flow.test.ts`, `whatsapp/agent/confirmation-resolver-cancel-and-ownership.test.ts`,
`whatsapp/channel/ogg-opus-duration.test.ts`, `whatsapp/copy-link-review.test.ts`.

Guard-named files that read no file at all (registry and prompt-key checks over runtime values,
for example `mcp/tool-names-registry.guard.test.ts`) are outside T-7.2's scope.

**Wiring.** `pnpm check:api-static-guards` is its own step at the end of `Guards (1/2)` and is
in `pnpm check:guards`. `Guards (1/2)` is the lighter job: 230 s against 315 s for
`Guards (2/2)` on staging run 49085199948. `check-ci-guard-wiring` is green.

**Fixtures.** Every rule has a passing fixture and a failing one in
`scripts/__tests__/check-api-static-guards.test.ts`. The passing fixture is the real tree. The
failing one is the real tree with one overlaid change. A failing fixture whose replacement no
longer applies fails the test. A fixture must also fail through the rule's predicate, not
through the rule crashing.

**Real-source mutations.** Each was reverted after the run. The script exited 1 and named the
rule for these seven: `listing-qr-sheet-no-entitlement-gate`, `entity-qr-purpose`,
`auth-handler-lockout-gate`, `ai-usage-chat-consumer`, `protected-get-write-permission`,
`coverage-step-coverage` and `payment-provider-traffic-class`.

**Fixture step.** The fixture tests read real api files, so Guards (1/2) runs them on every PR in their own step, outside the filtered `test:scripts`.

### T-7.3 web clusters

Port these clusters, each to one script:

- **cache contract:** session-blind pages, cache tags and `ssr-protected-cookie-forwarding`.
  The guard `apps/web/test/pages/cacheable-pages-are-session-blind.guard.test.ts` is
  referenced by CLAUDE.md. Update that reference in a separate docs commit if it moves.
- **retired surfaces:** retired routes or words.
- **css:** vanilla CSS rules, no Tailwind in web.
- **listing composition.**
- **i18n usage:** no hardcoded strings, key presence.

Tests that must keep TypeScript AST semantics may stay in the `static` vitest project
(T-7.6) instead of becoming scripts. Decide per cluster, with the measured time of each.

#### T-7.3 result

Five scripts, one per cluster, each a set of named rules over the overlay-able `SourceTree` of
T-7.4 (`scripts/package-scanners/core.ts`), with a shared runner in
`scripts/web-source-contracts/runner.ts`. A rule that throws is reported as a violation. Every
scanned directory throws when it is missing and carries a floor, so an emptied or moved tree
fails instead of passing vacuously. Same regexes, thresholds and allowlists as the originals;
no new exemption.

| Cluster | Script | Rules | Deleted vitest files | Script wall, local | Fixture tests |
|---|---|---|---|---|---|
| cache contract | `scripts/check-web-cache-contract.ts` | 5 | 4 | 0.06 s | 33 tests, 0.29 s |
| retired surfaces | `scripts/check-web-retired-surfaces.ts` | 6 | 6 | 2.10 s | 29 tests, 5.2 s |
| css | `scripts/check-web-css.ts` | 6 | 6 | 0.17 s | 19 tests, 0.54 s |
| listing composition | `scripts/check-web-listing-composition.ts` | 5 | 5 | 0.16 s | 27 tests, 0.53 s |
| i18n usage | `scripts/check-web-i18n-usage.ts` | 4 | 4 | 0.11 s | 19 tests, 0.45 s |

Each script has its own step at the end of Guards (1/2), the lighter job (3 min 21 s against
5 min 18 s on staging run 49107741185), and is chained into `pnpm check:guards`. One more step
with no `if:` runs the five fixture files, pinned by `scripts/__tests__/ci-guards-split.test.ts`.

**What stays in vitest, per cluster, and why.**

- cache contract: `ssr-protected-cookie-forwarding` needs the TypeScript AST; the
  `cacheable-responses-*` and deploy-purge family import runtime modules
  (`@repo/cache-tags`, route tables). All are already in `static`.
- retired surfaces: `old-billing-client-removed`, `catalog-retired-slugs`,
  `partners-directory-removed` and `no-legacy-trade-category-i18n` import runtime constants.
  They stay in `static`.
- css: `driver-css-lazy` and `feedback-lazy-css` (the latter is in `dom-test-files.ts`). No
  vitest file asserted "no Tailwind in web"; nothing to port.
- listing composition: `listing-detail-section-order` imports `LISTING_DETAIL_SLOTS`; the
  per-page listing contracts are one-page tests, not cluster rules.
- i18n usage: `i18n-plural-shape` (595 lines, its own parser) and the import-based namespace
  guards stay in `static`. No node-only file asserted "no hardcoded strings".

**The node-only web scans (inventory).** T-7.6 counted 263 unit-node files that import only
`node:*` and `vitest` and read sources. Re-measured on `ae4dd94440` with a looser predicate
(reads via `readFileSync`, `readdirSync`, `readFile(` or `globSync`; no `vi.mock`, `vi.fn`,
`vi.spyOn`, `vi.stub*` or `render`) there are **300**. The 37 extra are files that read
through `readFile(` or `globSync`, which the T-7.6 count did not match. A further 68 node-only
scans were already in `static`.

| Set | Count | Disposition |
|---|---|---|
| unit-node, node-only | 300 | 5 ported, 294 moved to `static` (`STATIC_EXTRA_FILES`), 1 kept in unit-node |
| static, node-only | 68 | 18 ported, 50 stay in `static` |
| static, not node-only (`git grep` through `node:child_process`) | 2 | ported (`removed-old-billing-urls`, `retired-pricing-urls`) |

The one kept in unit-node is `test/pages/publicar-restaurante-index.test.ts`: its path names the
retired word, so listing it in `static-test-files.ts` would need a new exemption in
`scripts/guards/venue-retired-word.json` (rule 4). It still runs, in unit-node.

The 294 are per-page and per-component source contracts (one file, one page or component).
They share no rule a cluster script could hold, so porting them is a rewrite of each, not a
move. In `static` they skip the setup-heavy unit-node project: 31.6 s there (setup 90%)
against 11.7 s in `static`, local, warm second run. The "before" run had 295 files and 3,982
tests; the 4 extra tests are `publicar-restaurante-index`, which stayed in unit-node.

<details><summary>The 294 moved to <code>static</code> (paths under <code>apps/web/test/</code>)</summary>

`src/lib/__tests__/plan-copy-veracity.test.ts`, `beta-201-tourist-upsell-links.test.ts`, `brand/wordmark-integration.test.ts`, `components/AccommodationCard.test.ts`, `components/CategoryTiles.test.ts`, `components/FilterSidebar.dock.test.ts`, `components/GlobalAnnouncements.test.ts`, `components/ImageGallery.lightbox-scrim.source.test.ts`, `components/ImageGallery.tap-feedback.source.test.ts`, `components/MapPlaceholder.test.ts`, `components/ResetPasswordTokenError.test.ts`, `components/SEOHead.test.ts`, `components/accommodation/ContactHostShell.test.ts`, `components/accommodation/ExternalReputation.astro.test.ts`, `components/accommodation/MobileBookingSummary.test.ts`, `components/accommodation/RelatedCarousel.test.ts`, `components/accommodation/desktop-card-visual-consistency.source.test.ts`, `components/accommodation/host-reviews-amenities.source.test.ts`, `components/account/ListingGoneNotice.test.ts`, `components/account/MySubscriptions.astro.test.ts`, `components/account/PartnerEditForm.css.test.ts`, `components/account/ProfileCompletion.layout.test.ts`, `components/account/SubscriptionCancel.styles.test.ts`, `components/account/TrialSummary.test.ts`, `components/account/account-hub-cards.test.ts`, `components/account/birth-date-hint.test.ts`, `components/account/kit-gallery.test.ts`, `components/account/section-does-not-clip-card-menu.test.ts`, `components/account/ui/AccountSidebar.density.test.ts`, `components/account/ui/account-kit-primitives.test.ts`, `components/alliance/AllianceLead.styles.test.ts`, `components/analytics/umami-script.test.ts`, `components/analytics/umami-tag.test.ts`, `components/auth/SignIn.test.ts`, `components/auth/SignUp.test.ts`, `components/billing/PricingCardsGrid.card-cta.test.ts`, `components/billing/PricingCardsGrid.tourist-trial.test.ts`, `components/billing/pricing-interval-contract.test.ts`, `components/contributions/ContributionBackLink.test.ts`, `components/contributions/ContributionBanner.test.ts`, `components/destination/DestinationAttractionsGrid.test.ts`, `components/destination/DestinationClimateCard.test.ts`, `components/destination/DestinationGallery.test.ts`, `components/destination/DestinationNearbySection.test.ts`, `components/destination/DestinationPOISection.test.ts`, `components/destination/DestinationRatingBreakdown.test.ts`, `components/destination/DestinationRelatedPosts.test.ts`, `components/destination/DestinationReviewsSection.test.ts`, `components/destination/DestinationStatsCard.test.ts`, `components/destination/destination-report-link.test.ts`, `components/event/EventDetailHeader.test.ts`, `components/experience/ExperienceCard.test.ts`, `components/experience/ExperienceFaqs.test.ts`, `components/faq/faq-line-breaks.test.ts`, `components/host/PublishPrecheckPanel.test.ts`, `components/host/editor/EditorHub.test.ts`, `components/host/editor/ListingHub.publish-slot.test.ts`, `components/host/editor/ListingHub.test.ts`, `components/host/editor/RichTextEditor.theme.test.ts`, `components/host/editor/ServicesForm.mobile-overflow.test.ts`, `components/host/host-trades/HostTradesAccessDenied.test.ts`, `components/listing/ListingDetailSlot.test.ts`, `components/listing/ListingEditor.cards.test.ts`, `components/listing/ListingNotices.test.ts`, `components/listing/contact/ListingContactBlock.test.ts`, `components/listing/editor/EditorLayouts.g17.test.ts`, `components/listing/header/ListingHeader.test.ts`, `components/listing/listing-action-bar-island-size.test.ts`, `components/listing/listing-action-bar-secondary-look.test.ts`, `components/listing/listing-header-badge-contract.source.test.ts`, `components/listing/listing-summaries.test.ts`, `components/listing/location/LocationSection.test.ts`, `components/maps/MapCardsSidebar.dock.test.ts`, `components/maps/hos95-map-regressions.test.ts`, `components/marketing/tourist-landing-contract.test.ts`, `components/outbound-href-migration.test.ts`, `components/post/post-author-card-avatar.test.ts`, `components/post/post-related-entity-card.test.ts`, `components/sections/FeaturedAccommodationsSection.test.ts`, `components/sections/HeroSection.test.ts`, `components/sections/StatsSection.test.ts`, `components/sections/TestimonialsSection.test.ts`, `components/seo/AboutPageJsonLd.test.ts`, `components/seo/ArticleJsonLd.test.ts`, `components/seo/FAQPageJsonLd.test.ts`, `components/seo/ItemListJsonLd.test.ts`, `components/seo/PlaceJsonLd.test.ts`, `components/seo/PriceSpecificationJsonLd.test.ts`, `components/seo/WebSiteJsonLd.test.ts`, `components/seo/facet-canonical.test.ts`, `components/seo/facet-noindex.test.ts`, `components/seo/listing-itemlist.test.ts`, `components/seo/spec-268-seo-regressions.test.ts`, `components/shared/ImageAttribution.astro.test.ts`, `components/shared/ThemeFoucScript.test.ts`, `components/shared/cards/AccommodationCard.linkQuery.test.ts`, `components/shared/cards/AccommodationCard.test.ts`, `components/shared/cards/ArticleCard.test.ts`, `components/shared/cards/DestinationCard.test.ts`, `components/shared/cards/DestinationRating.test.ts`, `components/shared/cards/EventCards.a11y.test.ts`, `components/shared/cards/FeaturedArticleCard.test.ts`, `components/shared/cards/RelatedPostCard.test.ts`, `components/shared/cards/post-card-image-fallback.test.ts`, `components/shared/compare/CompareModeControls.test.ts`, `components/shared/compare/CompareModeToggle.compact.test.ts`, `components/shared/critical-styles-consistency.test.ts`, `components/shared/feedback/Pagination.test.ts`, `components/shared/feedback/SearchContextBanner.test.ts`, `components/shared/feedback/listing-feedback.test.ts`, `components/shared/filters/dual-range-unbounded-contrast.test.ts`, `components/shared/filters/filter-types/SelectSearchFilter.scrollbar.test.ts`, `components/shared/layout/ListingPageHeader.test.ts`, `components/shared/layout/ListingViewToggle.test.ts`, `components/shared/navigation/HeaderNavSubmenu.test.ts`, `components/shared/navigation/SkipToContent.test.ts`, `components/shared/preferences/ThemeControl.icon.test.ts`, `components/shared/ui/Badge.test.ts`, `components/shared/ui/FilterChips.test.ts`, `components/shared/ui/HeaderBackButton.test.ts`, `components/venue/VenueMenu.photo.test.ts`, `components/venue/VenueMenu.translations.test.ts`, `components/venue/VenueNightInfo.test.ts`, `components/venue/VenuePromotions.test.ts`, `components/venue/VenuePromotionsManager.styles.test.ts`, `components/venue/VenueReviewsPreview.overall-rating.test.ts`, `components/venue/VenueReviewsPreview.test.ts`, `components/venue/venue-interaction-attributes.test.ts`, `components/venue/venue-stats-panel-mount.test.ts`, `docs/session-replay-privacy-doc.test.ts`, `integration/cjs-esm-bridges.test.ts`, `integration/json-ld-coverage.test.ts`, `integration/lighthouse-config.test.ts`, `layouts/BaseLayout.compare-mode-clear.test.ts`, `layouts/BaseLayout.test.ts`, `layouts/Footer.test.ts`, `layouts/Header.test.ts`, `layouts/ListingLayout.test.ts`, `layouts/account-layout-collapsible-groups.test.ts`, `layouts/account-tab-bar.test.ts`, `layouts/base-layout-chrome.test.ts`, `layouts/editor-identity.test.ts`, `layouts/editor-shell-breadcrumbs.test.ts`, `layouts/focus-shell.test.ts`, `layouts/full-width-account-screens.test.ts`, `layouts/head-priority-slot.test.ts`, `layouts/hos-2666-audit-remainders.test.ts`, `layouts/mobile-dock-css-contract.test.ts`, `layouts/mobile-dock-single-row-contract.test.ts`, `lib/api/endpoints-categories-param.test.ts`, `lib/api/owner-conversations-api.test.ts`, `lib/seo/author-indexability-parity.test.ts`, `lib/seo/partner-indexability-shared.test.ts`, `lib/seo/venue-jsonld-no-video.test.ts`, `pages/acceso-denegado.test.ts`, `pages/account-breadcrumbs.test.ts`, `pages/account-load-failure-states.test.ts`, `pages/account-login-return-url.test.ts`, `pages/alliance-lead-landings.test.ts`, `pages/alojamiento-detail-cache.test.ts`, `pages/alojamientos-cache-headers.test.ts`, `pages/alojamientos-comodidades-slug.test.ts`, `pages/alojamientos-empty-state.test.ts`, `pages/alojamientos-mapa-fallback.test.ts`, `pages/alojamientos-slug-compare-bar.test.ts`, `pages/alojamientos-slug-whats-nearby.test.ts`, `pages/auth/signin.test.ts`, `pages/auth/signup.test.ts`, `pages/author-page.test.ts`, `pages/beneficios-five-items.test.ts`, `pages/beneficios-index.test.ts`, `pages/beneficios-tourist-details.test.ts`, `pages/breadcrumbs-coverage.test.ts`, `pages/cambiar-contrasena-forced-source.test.ts`, `pages/catalog-cache.test.ts`, `pages/checkout-pages.test.ts`, `pages/colaborar-editores.test.ts`, `pages/colaborar-fotos.test.ts`, `pages/colaborar-hub.test.ts`, `pages/colaborar-reportar.test.ts`, `pages/coleccion-detail.test.ts`, `pages/comer-y-salir-carta.astro.test.ts`, `pages/comer-y-salir-detail.test.ts`, `pages/comer-y-salir-index.test.ts`, `pages/comercio-index-publish-affordance.test.ts`, `pages/comercio-index-usage.test.ts`, `pages/comercio-index-vertical.test.ts`, `pages/compare-mode-controls-listing-pages.test.ts`, `pages/consultas-index-mobile-layout.test.ts`, `pages/consultas-propietario-index.test.ts`, `pages/consultas-propietario-thread.test.ts`, `pages/consultas-thread.test.ts`, `pages/contribution-banner-mounts.test.ts`, `pages/dedicated-landings-unchanged.test.ts`, `pages/destinos-atraccion-landing.test.ts`, `pages/destinos-attractions-filter-chip.test.ts`, `pages/destinos-detail-counts.test.ts`, `pages/destinos-detail-i18n-fallback.test.ts`, `pages/destinos-mapa.test.ts`, `pages/destinos-no-op-regression.test.ts`, `pages/destinos-poi-section.test.ts`, `pages/destinos-single-events-call.test.ts`, `pages/detail-contact-links.test.ts`, `pages/detail-pages-typed-jsonld.test.ts`, `pages/directorio-proveedores-catalog-order.test.ts`, `pages/directorio-proveedores-categories.test.ts`, `pages/directorio-proveedores-detail-page.test.ts`, `pages/editor-hub-listing-notices.test.ts`, `pages/editor-location-notices.test.ts`, `pages/effective-set-degraded-cache.test.ts`, `pages/error-pages.test.ts`, `pages/event-detail-attribution.test.ts`, `pages/eventos-mi-cuenta-editar.test.ts`, `pages/eventos-mi-cuenta-index.test.ts`, `pages/eventos-mi-cuenta-nuevo.astro.test.ts`, `pages/eventos-sidebar-categories-id.test.ts`, `pages/eventos-skeleton-swap.test.ts`, `pages/experiencias-detail.test.ts`, `pages/experiencias-index.test.ts`, `pages/false-claims-copy.test.ts`, `pages/favoritos-collection-usage.test.ts`, `pages/feedback.test.ts`, `pages/forgot-password-callback.test.ts`, `pages/funcionalidades/a11y.test.ts`, `pages/gallery-description-mapping.test.ts`, `pages/guest-thread-bubble-radius.source.test.ts`, `pages/home-cache.test.ts`, `pages/homepage-jsonld.test.ts`, `pages/hos-2611-create-actions.source.test.ts`, `pages/hos-2611-thread-and-empty-states.source.test.ts`, `pages/hos2654-public-audit.test.ts`, `pages/host-dashboard-login-redirect.test.ts`, `pages/hosted-video-player.test.ts`, `pages/integraciones/google-calendar.test.ts`, `pages/lane-d-account-presentation.test.ts`, `pages/legal-arrepentimiento-cta-contrast.test.ts`, `pages/legal-arrepentimiento.test.ts`, `pages/legal-pages-copy.test.ts`, `pages/listing-amenities-render.test.ts`, `pages/listing-qr-page.test.ts`, `pages/mi-cuenta-aliados.astro.test.ts`, `pages/mi-cuenta-asistentes-ia-historial.test.ts`, `pages/mi-cuenta-cambiar-contrasena.astro.test.ts`, `pages/mi-cuenta-directorio-proveedores.access-denied.test.ts`, `pages/mi-cuenta-editar.astro.test.ts`, `pages/mi-cuenta-no-encontrado.astro.test.ts`, `pages/mi-cuenta-proveedor.astro.test.ts`, `pages/mi-cuenta-publica.astro.test.ts`, `pages/mi-cuenta-recibos.test.ts`, `pages/mi-cuenta/publish-hub-plans-link.test.ts`, `pages/mi-cuenta/venue-promotions-entry-page.test.ts`, `pages/nosotros-index.test.ts`, `pages/owner-thread-inquiry-summary.test.ts`, `pages/partner-detail.astro.test.ts`, `pages/planes-precios-trial-surface.test.ts`, `pages/post-detail-attribution.test.ts`, `pages/presentacion-ai-calendar-month-copy.test.ts`, `pages/presentacion-index-share-row.test.ts`, `pages/presentacion-proveedores.test.ts`, `pages/pricing-ssr-runtime.test.ts`, `pages/privacy-email-attribution-section.test.ts`, `pages/privacy-whatsapp-voice-notes-section.test.ts`, `pages/promociones.astro.test.ts`, `pages/propiedades-index.test.ts`, `pages/publicaciones-detail-author-jsonld.test.ts`, `pages/publicaciones-detail-media.test.ts`, `pages/publicaciones-mi-cuenta-editar.test.ts`, `pages/publicaciones-mi-cuenta-index.test.ts`, `pages/publicaciones-mi-cuenta-nuevo.astro.test.ts`, `pages/publicaciones-not-found.test.ts`, `pages/publicaciones-sidebar-categories-id.test.ts`, `pages/publicaciones-skeleton-swap.test.ts`, `pages/publicaciones-tag-filter.test.ts`, `pages/publicar-experiencia-index.test.ts`, `pages/publicar-listing-pages.test.ts`, `pages/publicar.test.ts`, `pages/publish-page-variants.test.ts`, `pages/reset-password.test.ts`, `pages/share-buttons-in-detail-pages.test.ts`, `pages/static-pages-cache.test.ts`, `pages/sumate-partner-index.test.ts`, `pages/sumate-proveedor-index.test.ts`, `pages/sumate-sponsor-index.test.ts`, `pages/suscripcion-declined-signup-notice.test.ts`, `pages/suscripcion-mercadopago-return.test.ts`, `pages/suscripcion-touchups.test.ts`, `pages/suscripcion-trial-summary.test.ts`, `pages/suscriptores-pricing-empty-state.test.ts`, `pages/suscriptores/comparar.test.ts`, `pages/venue-events-cta.test.ts`, `pages/venue-videos-wiring.test.ts`, `styles/driver-tour-close-button.test.ts`, `styles/home-contrast-tokens.test.ts`, `styles/unhydrated-island-controls.test.ts`

</details>

<details><summary>The 50 node-only scans that were already in <code>static</code> and stay</summary>

`brand/no-handwritten-wordmark.guard.test.ts`, `components/ImageGallery.cls.guard.test.ts`, `components/a11y-label-in-name.guard.test.ts`, `components/accommodation/AiChatWidget.mobile-expand.guard.test.ts`, `components/account/ui/nested-cards-hos2892.guard.test.ts`, `components/partner-stats-section.guard.test.ts`, `components/sections/destinations-island-props.guard.test.ts`, `components/type-and-highlight-badge-unified.guard.test.ts`, `components/venue/menu-qr-forbidden-wording.guard.test.ts`, `components/venue/venue-contact-block-whatsapp.guard.test.ts`, `components/venue/venue-editor-upsell-no-plan-names.guard.test.ts`, `components/venue/venue-menu-upsell-copy.guard.test.ts`, `integration/email-link-targets.guard.test.ts`, `lib/analytics/recorder-placement.guard.test.ts`, `lib/billing/trial-offer-from-catalog.guard.test.ts`, `lib/filters/facet-url-space.guard.test.ts`, `lib/i18n-plural-shape.guard.test.ts`, `lib/placeholder-assets.guard.test.ts`, `lib/publish/subscribe-button-canonical.guard.test.ts`, `pages/accommodation-listing-forwards-availability.guard.test.ts`, `pages/hos2667-visual-bugs.guard.test.ts`, `pages/listing-contact-channels-no-whatsapp.guard.test.ts`, `pages/listing-filter-gate.guard.test.ts`, `pages/listing-landing-cta.guard.test.ts`, `pages/listing-pagination.guard.test.ts`, `pages/no-relative-api-fetch.guard.test.ts`, `pages/publish-pages-trial-parity.guard.test.ts`, `pages/publisher-access.guard.test.ts`, `pages/rendering-comment-honesty.guard.test.ts`, `pages/sales-pages-family.guard.test.ts`, `pages/ssr-fetch-parallelism.guard.test.ts`, `static-guards/account-panel-heading-levels.test.ts`, `static-guards/account-settings-single-source.test.ts`, `static-guards/account-subscription-stat-labels.test.ts`, `static-guards/auth-return-url-absolute-href.guard.test.ts`, `static-guards/card-view-transition-names.test.ts`, `static-guards/client-visible-null-first-render.test.ts`, `static-guards/entitlements-cache-browser-only.guard.test.ts`, `static-guards/functional-accent-ctas.guard.test.ts`, `static-guards/locale-segment-not-from-lang.test.ts`, `static-guards/old-billing-client-removed.guard.test.ts`, `static-guards/onboarding-return-url.guard.test.ts`, `static-guards/pricing-pages-derive-price-mode.guard.test.ts`, `static-guards/save-bar-single-error.guard.test.ts`, `static-guards/search-bar-breakpoint-sync.test.ts`, `static-guards/theme-single-source.guard.test.ts`, `static-guards/utm-only-through-helper.guard.test.ts`, `static-guards/venue-contact-links-carry-interaction-kind.guard.test.ts`, `static-guards/venue-vertical-icons.test.ts`, `static-guards/wave-header-anim-sync.test.ts`

</details>

**Blind spots kept on purpose (doubts).**

- `dialog-panel-padding`: `NONZERO_PADDING` (`/\bpadding\s*:\s*(?!0\s*[;}])[^;}]+/`)
  backtracks over the space after the colon and accepts `padding: 0;` as non-zero. The
  original regex is kept unchanged; a fixture pins the quirk so a fix is a visible decision.
- `removed-old-billing-urls` and `retired-pricing-urls`: the originals' pathspecs had no
  `:(glob)` magic, so `**/` needed at least one directory and files directly under
  `scripts/` or `apps/web/src/` were never searched. The walk reproduces that (`nested`).
  Widening it would flag `scripts/check-venue-retired-word.ts`, i.e. a new exemption.
- `retired-surfaces` is slower as a script (2.1 s) than its vitest files were (0.95 s): the
  originals asked `git grep`, the script walks the tree. Still inside the Guards budget.
- `lazy-vendor-css`: the original returned `[]` for a missing directory; the rule now throws.

### T-7.4 package scanners and seed fixtures

Port the ~28 package scanners (report 05 E list; re-count) and the seed fixture
consistency checks. Some may already have script twins; check `scripts/check-*` first.
When a vitest test and a script assert the same rule, delete the test (justification d).

#### T-7.4 implementation

`scripts/check-package-scanners.ts` (`pnpm check:package-scanners`, own step at the end of
Guards (1/2), in `check:guards`) runs 75 rules over one shared, overlay-able tree; modules
under `scripts/package-scanners/`. About 3 s on the real tree. Its fixture tests are
`scripts/__tests__/check-package-scanners{,.mutations,.helpers}.test.ts` (174 cases): one
failing overlay per rule, the real tree passing, 34 directory scans failing both when
their directory is absent and when it is emptied, the two optional directories staying
green when absent, and the in-file detector cases of the originals. Those cases are ported
with their inputs and expectations unchanged, except `help`'s two-hop graph case: it
built a temp directory, and is now an overlay fixture over the real `src/index.ts`
(`check-package-scanners.test.ts > branches with no fixture of their own`). That block
also covers three branches the per-rule mutations do not reach: a fourth locale with
`listing.json`, the contract entry reaching `src/testing/`, and an
`afterSubscriptionActivated` call left only in a comment.
Those fixtures overlay real `apps/**` files, which the `scripts_tests` filter does not
match, so like T-7.2's they run in an unconditional step of Guards (1/2), `Test the package
scanners' fixtures (HOS-2808 T-7.4)`, pinned in `scripts/__tests__/ci-guards-split.test.ts`.

**Re-count (worktree cut from `origin/staging` at `ebf101fcd0`).** 204 test files under
`packages/*` read files from disk. 81 of them use no `vi.mock`/`vi.fn`/`vi.spyOn` and
import no repo module; 92 import a repo module; 31 mock.

| Outcome | Files | Notes |
|---|---|---|
| Ported and deleted | 74 | one rule each (the ledger below) |
| Ported, file kept | 1 | `packages/payments/test/fake-never-in-production.test.ts`: the scan moved, the runtime case (imports the entry points) stays |
| Already covered by a script, deleted | 1 | `packages/i18n/test/validation-key-sync.test.ts` → `scripts/extract-zod-keys.ts --verify` (its own header says it mirrors that step) |
| Left for T-7.6 (runtime import or AST) | 13 | listed below |
| Excluded | 3 | listed below |

Ported rules keep the original regexes, thresholds and allowlists. Changes, all
stricter or equal:

- The four repo-wide scans that listed candidates with `git grep`/`git ls-files` walk
  `packages/*/src` and `apps/*/src` instead; a walk also sees the dozen git-ignored files
  there.
- `i18n-key-coverage` ports the placeholder, empty-value and extra-key checks. Its
  missing-key half is already `pnpm --filter @repo/i18n check-locales` (step `Verify i18n
  locale parity`), which only warns on extra keys, so that half stays here.
- `seed-venue-*` resolve their data-migration counterpart by its `NNNN-hos-N-` prefix, so
  no retired word is spelled in `scripts/` (G-FAC-R1).
- `provider-cancel-sites` drops the original's assertion that a constant list holds
  exactly one entry: it tested the test.
- Dropped, never ran in CI (b): the two `describe.skipIf` blocks of
  `packages/feedback/test/integration/web-integration.test.ts` (BaseLayout FAB, removed by
  SPEC-096; FeedbackIslandWrapper, unused), gated on env flags no CI job sets.

Left for T-7.6 (they import product modules or need the TypeScript AST):
`packages/db/test/schemas/business-lines.guard.test.ts` (imports the `BUSINESS_LINES`
constants), `packages/service-core/test/services/newsletter/dynamic/source-predicate.guard.test.ts`
(TS AST), `packages/payments/test/probe-manifest.test.ts`,
`packages/schemas/test/integration-events/integration-examples.test.ts`,
`packages/notifications/test/templates/email-components.guard.test.ts`,
`packages/seed/test/data-migrations/0015-hos-177-poi-geocode-guard-backfill.test.ts`
(executes the migration), and the seed fixture checks that validate against runtime
schemas or seed modules: `catalog-categories-baseline`, `host-trade-category-baseline`,
`partner-type-baseline`, `contact-phone-fixtures`, `accommodation-seeds-realism`,
`destination-climate-seed`, `required-staff-system-account`
(`packages/seed/test/*.test.ts`), and `validate-manifest-vs-folder` (imports the
validator it tests).

Excluded: `packages/service-core/test/services/newsletter/newsletter-token.helpers.test.ts`
(executes product code); `packages/i18n/test/untranslated-spanish.guard.test.ts` (a
ratchet with an `UPDATE_UNTRANSLATED_BASELINE` write mode, a 289 KB baseline and a
developer-edited allowlist; moving it changes that workflow, owner decision);
`packages/typescript-config/test/smoke.test.ts` (the package's only test, a config smoke,
not a source rule).

### T-7.5 admin route permissions

- **`check-admin-route-permissions.ts`** asserts that every `apps/admin/src/routes/**`
  route with a `beforeLoad` guard declares its permission per the admin convention.
- **Delete the per-route C3 tests.** Mutation: remove one route's permission and the
  script fails.

### T-7.6 `static` vitest project + triage of web page-source contracts

- **Add a project** named `static` to `apps/web` and `apps/api`: `environment: 'node'`,
  no setupFiles, `include: ['test/static-guards/**', 'test/**/*.guard.test.ts']`. It runs
  in the same turbo `test` task.
- **Move the remaining source-reading tests that need vitest** (AST, imports of
  constants) there.
- **Triage the A21 "halves"**: files that mix a render test and a source scan. Split each
  into a render part, which stays in the main project, and a static part.
- **Measure** web unit wall time before and after.

#### T-7.6 result

**Projects.** `apps/web` runs `unit-node`, `unit-dom` and `static`. `apps/api` runs `unit` and
`static`. `static` is `node`, with no setupFiles and no globalSetup. It inherits everything else,
including the `DurationSequencer`.

- **Where setup lives.** Inline projects inherit the root `test` block and concatenate its
  arrays (measured with a probe file). A root `setupFiles` therefore cannot be removed for one
  project. `setupFiles` and web's i18n `globalSetup` moved from the root into each main project.
- **One list, two projects.** Each app's `test/static-test-files.ts` declares three things:
  - the patterns `test/static-guards/**/*.test.ts` and `test/**/*.guard.test.ts`;
  - `STATIC_EXTRA_FILES`;
  - `STATIC_KEEP_IN_MAIN`.

  `resolveStaticTestFiles` (`vitest.shared.config.ts`) resolves them into one sorted list.
  `static` includes the list and the main project excludes it. Vitest's `exclude` cannot
  re-include a file, so this is the only way to keep a guard-named file in main. A stale entry
  throws when the config loads, and so does a path that vitest would read as a glob. Web DOM
  files (`test/dom-test-files.ts`) are never static.
- **Partition check.** `vitest list --filesOnly` lists the same files as with the static lists
  emptied (web 1,650, api 1,349), and no file appears twice. Web: static 226, unit-node 784,
  unit-dom 640. Api: static 31, unit 1,318.
- **Turbo and sharding.** Same `test` task and same package script, so the
  `VITEST_SHARD`/`--shard` split covers all the projects together. The duration sequencer keys
  files by path, not by project, so `test-durations/*.json` stay valid. A moved file keeps its
  measured weight until the next refresh. `vitest.shared.config.ts` is already a shared input
  of every test task, and `glob` (which it now imports) is a root dependency.

**Moved (no file renamed or relocated).**

| App | Files in `static` | How |
|---|---|---|
| api | 31 | 30 by pattern; the 13 T-7.2 left are all here. 12 match the patterns and `scripts/scripts-tsx-load.test.ts` is the one extra |
| web | 226 | 106 by pattern; 117 extras (they read a file and import a constant, a `src` helper, `@repo/*` or `typescript`, with no render and no mock); 3 split halves |

Every moved file passed in `static`: api 31 files and 1,024 tests, web 226 files.

**Kept in the main project.**

- `apps/api/test/services/email-preview/email-catalog-attribution.guard.test.ts`. Its
  non-vacuity case (`ioGuardsAreArmed()`) needs the global `@repo/db` mock of
  `test/setup.ts`.
- `apps/web/test/static-guards/feedback-lazy-css.test.ts`. It is in `dom-test-files.ts`.
- **Web source scans that import only `node:*` (263 files).** They pass in node but belong to
  T-7.3, which ports them to `scripts/check-web-*.ts`. Listing them now would make T-7.3 edit a
  263-entry list.

**Mixed halves.** A file counts as mixed when it reads a file and renders
(`@testing-library/react`, `render(`, `AstroContainer`). Web has 65 such files and api has none.

- **Split (3):** `ImageGallery.cls`, `pages/hos2667-visual-bugs` and
  `account/ui/nested-cards-hos2892`. Each source half became a sibling `*.guard.test.ts`. The
  cases are the same before and after: 21 → 16 + 5, 23 → 21 + 2 and 28 → 19 + 9. The
  `turbo-test-inputs.json` reader moved with the i18n scan of `hos2667`.
- **Not split (62).** A split does not lower wall time on its own. The render half still pays
  jsdom and the setup, and the new file adds one module import. The only gain is a separable
  static half for T-7.3. These three had whole `describe` blocks of source scans. The other 62
  interleave scans inside render `describe` blocks or are mostly render with one scan. They are
  listed for T-7.3 (paths under `apps/web/test/`): `components/AiSearchEntry.dock.test.tsx`, `components/Dialog.sheet.test.tsx`, `components/ImageGallery.network.test.tsx`, `components/ImageGalleryMobileTrack.test.tsx`, `components/accommodation/AiChatFab.test.tsx`, `components/accommodation/AiChatWidget.dock.test.tsx`, `components/accommodation/AiChatWidget.test.tsx`, `components/accommodation/DetailCompareButton.test.tsx`, `components/accommodation/WhatsNearbySection.test.ts`, `components/account/ConversationReply.noReload.test.tsx`, `components/account/ExpiredDeclinedSignupNotice.test.tsx`, `components/account/OwnerListingsByState.test.ts`, `components/account/PartnerMentionsSection.test.ts`, `components/account/PartnerTrafficSection.test.tsx`, `components/account/alliance-applications-section.test.tsx`, `components/account/favorites/CollectionDetailView.test.tsx`, `components/account/ui/Composer.test.tsx`, `components/account/ui/DataList.test.tsx`, `components/account/ui/ListingCard.test.tsx`, `components/account/ui/LockedState.test.tsx`, `components/account/ui/Repeater.test.tsx`, `components/account/ui/Section.test.tsx`, `components/account/ui/Skeleton.test.tsx`, `components/account/ui/account-kit-audit-fixes.test.tsx`, `components/analytics/EntityViewTracker.test.tsx`, `components/analytics/InternalEntryTracker.test.tsx`, `components/auth/AuthRequiredPopover.test.tsx`, `components/auth/OAuthConsent.client.test.tsx`, `components/billing/PlanCardCta.test.tsx`, `components/contributions/ContributionForm.test.tsx`, `components/gallery/GalleryCounter.test.tsx`, `components/gallery/gallery-tap-bridge.test.tsx`, `components/host/ImportFromUrl.test.tsx`, `components/host/editor/PhotoSection.limit.test.tsx`, `components/host/editor/RichTextEditor.placeholder-position.test.tsx`, `components/host/editor/amenity-catalog/AmenityCatalogBrowser.test.tsx`, `components/host/editor/editor-i18n-hos-2436.test.tsx`, `components/listing/ListingActions.publish.test.tsx`, `components/listing/ListingContactBar.test.tsx`, `components/listing/ListingContactCard.test.tsx`, `components/listing/ListingSectionTabs.test.tsx`, `components/maps/ListingMap.test.tsx`, `components/newsletter/NewsletterForm.authed-email.test.tsx`, `components/newsletter/ScheduleOptOuts.test.tsx`, `components/partner/PartnerClaim.client.test.tsx`, `components/sections/HeroImageRotator.test.tsx`, `components/shared/cards/ReviewCard.react.test.tsx`, `components/shared/compare/CompareBar.dock.test.tsx`, `components/shared/compare/CompareBar.test.tsx`, `components/shared/favorite/FavoriteButton.test.tsx`, `components/shared/filters/filter-types/StarsFilter.test.tsx`, `components/shared/navigation/UserMenu.test.tsx`, `components/shared/navigation/user-menu-viewport-fit.test.tsx`, `components/ui/PasswordField.test.tsx`, `components/ui/ToastViewport.test.tsx`, `components/umami-block-markers.test.tsx`, `components/venue/VenueMenuManager.locked-intro.test.tsx`, `components/venue/VenueMenuManager.test.tsx`, `components/venue/VenueWhatsAppButton.test.tsx`, `lib/auth-client.session-teardown.test.ts`, `lib/cookie-consent.session-recording-copy.test.tsx`, `pages/facet-popstate-coherence.test.tsx`.

**Local measurement.** Each file set ran twice, before (static lists emptied, so the files ran
in `unit-node` / `unit`) and after (`--project static`), with 3 workers. The table shows the
warm second run.

| File set | Before | After |
|---|---|---|
| web, 106 pattern files | 29.1 s (setup 30%) | 21.8 s |
| web, 117 extras | 69.1 s (setup 12%) | 59.5 s |
| api, 31 files | 31.5 s | 33.5 s (within noise: api setup only sets variables) |

**CI measurement (one run, inconclusive).** The method is the same as F8's: the vitest
`Duration` of each package, summed over the 5 unit shards. The runs are full misses without
coverage. The setup seconds are each shard's `Duration` × its `setup` share, summed.

| Run | web summed | web setup (est.) | api summed |
|---|---|---|---|
| staging push 49098022687 (this branch's base, `39bc3a62ab`) | 4845 s | 436 s | 5181 s |
| staging push 49099324843 (`d366f367f4`, next) | 4334 s | 375 s | 4476 s |
| this branch, `workflow_dispatch` 49100938654 (`f7f032e5bf`) | 4739 s | 351 s | 4723 s |

Two staging runs of nearly the same code differ by 511 s (web) and 705 s (api). The branch's
totals fall inside that range, so one run cannot show the drop. Shard 4/5 of the branch run
took 1274 s (web) and 1336 s (api), against 697–1085 s on the other shards, which points to a
slow runner. Web's setup share fell from 8–10% to 7–8% per shard. T-7.8 has to re-measure over
several runs before AC-F7-6 can be called met.

### T-7.7 Path-filtered `test:scripts` and bun suites

- **In the Guards job,** gate `pnpm test:scripts` and the bun test steps behind a
  `dorny/paths-filter` step (same mechanism as T-3.8 and F9).
- **Filter:** `scripts/**`, `package.json`, `pnpm-lock.yaml`, `.github/workflows/**`,
  `turbo.json`, `vitest*.ts`, and the paths the script tests read (audited the same way
  as T-1.4).
- **Always run them** on pushes to `staging`/`main` and on PRs to `main`.
- The `check-ci-guard-wiring` guard learns that a filtered step still counts as wired.

### T-7.8 Re-measure and close

Measure the Guards jobs and the unit shards, and complete the ledger.

#### T-7.8 result

**Method.** Same as F8 and T-7.6: the vitest `Duration` line of each package's `test`
task, summed over the 5 unit shards. A shard counts only if its log shows
`cache miss, executing` inside that package's `##[group]`, and a run counts only if all 5
shards missed for the package. A cache hit replays the log of the run that filled the cache,
so its `Duration` is that other run's, not a new measurement. Runs with coverage are kept
apart. `@repo/service-core` is summed the same way as a control.

- **Why PR runs count.** A `push` to `staging` usually hits: its tree is the merge ref the
  PR run already tested, and the turbo cache is remote. The first push on `a7eaa66a45`
  (49116557763) hit on every shard. Of the 24 staging pushes before it, 10 missed (one
  only on 4 of 5 web shards).
  F8 measured on PR runs for the same reason.
- **Why no extra dispatch.** A plain `workflow_dispatch` on an already-tested SHA has the
  same turbo hash (`test` hashes `VITEST_SHARD` and `VITEST_ARGS`, not the event or the
  SHA), so it hits. The one dispatch on `a7eaa66a45` (49116701545) missed only because
  `coverage-watch` sent it with `coverage=true`.
- **Before** is every full-miss run on code without any F7 unit change: staging pushes and PR
  runs whose base predates `39bc3a62ab` (T-7.2, 2026-12-13 10:24Z), back to 2026-12-12 22:52Z.
  Run 49059796578 is left out (failed, web 4/5).
- **Control.** service-core changed little (T-7.4 deleted 22 of its files), and the ratio
  package ÷ service-core on the same run is stable: web/sc 1.425–1.486 and api/sc
  1.534–1.632 over the 12 before runs, against ±12% for the raw sums.

**Unit wall, summed over 5 shards, full miss, no coverage.**

| Run | Event, SHA / base | web | web setup (est.) | api | service-core | web/sc | api/sc |
|---|---|---|---|---|---|---|---|
| 49036787911 | push `3ae13bd276` | 4494 s | 405 s | 4861 s | 3024 s | 1.486 | 1.607 |
| 49041361649 | push `212fa483ea` | 3900 s | 351 s | 4260 s | 2636 s | 1.480 | 1.616 |
| 49045652519 | push `6ea1387935` | 4659 s | 410 s | 5051 s | 3249 s | 1.434 | 1.555 |
| 49051836557 | push `acc37745fb` | 4369 s | 374 s | 4684 s | 3012 s | 1.451 | 1.555 |
| 49067201880 | push `c54e00df4e` | 4354 s | 399 s | 4746 s | 2936 s | 1.483 | 1.616 |
| 49071894327 | push `b9ce830d74` | 3844 s | 339 s | 4221 s | 2602 s | 1.477 | 1.622 |
| 49073759792 | push `947322c136` | 4015 s | 361 s | 4405 s | 2729 s | 1.471 | 1.614 |
| 49081211485 | PR (whats-new dates) | 3669 s | 330 s | 4044 s | 2478 s | 1.481 | 1.632 |
| 49082495936 | PR (seed 0201 fix) | 4603 s | 398 s | 4956 s | 3231 s | 1.425 | 1.534 |
| 49085882052 | PR T-7.1 | 4263 s | 373 s | 4649 s | 2915 s | 1.462 | 1.595 |
| 49093642509 | PR (HOS-2803 isolation) | 4235 s | 374 s | 4578 s | 2922 s | 1.449 | 1.567 |
| 49096873254 | PR (HOS-2803 tour flake) | 4457 s | 384 s | 4737 s | 3028 s | 1.472 | 1.564 |
| **Before, median (range), n = 12** | | **4309 s** (3669–4659) | 374 s | **4667 s** (4044–5051) | 2929 s | **1.472** (1.425–1.486) | **1.601** (1.534–1.632) |
| 49114654592 | PR T-7.3, last run (tree = `a7eaa66a45`) | 2928 s | 217 s | 3699 s | hit | n/a | n/a |
| 49116913401 | PR #5216, base `a7eaa66a45` | 4045 s | 251 s | 3981 s | 2906 s | 1.392 | 1.370 |
| **After, median (range), n = 2** | | **3487 s** (2928–4045) | 234 s | **3840 s** (3699–3981) | | 1.392 | 1.370 |

**With coverage (one pair, apart).** Dispatch 48946559112 (2026-12-12, post-F8, pre-F7): web
5022 s, api 4599 s, sc 4199 s. Dispatch 49116701545 (`a7eaa66a45`): web 4454 s, api 4427 s,
sc 3349 s. The raw sums fall 11% and 4%, but sc fell 20% between the two, so the ratios rise
(web/sc 1.196 → 1.330). One pair on different runners says nothing either way.

**Reading.** The spec asked for at least 3 after runs. Only 2 full-miss, no-coverage runs on
F7-complete code existed by 2026-12-13 15:07Z, after about 90 min of waiting. The one CI run
that started in that window, push 49120007770, was a full cache hit.

- **api fell.** Both after runs are below all 12 before runs, and the median fell 18%
  (4667 → 3840 s). On the run with the control, api/sc is 1.370, against 1.534–1.632 before
  (−14%). The api suite lost 59 files (1408 → 1349) to T-7.2, and 31 more moved to `static`.
- **web fell less, and that is not proven beyond noise.** One after run (2928 s) is below the
  whole before range. The other (4045 s) is inside it. On that run, web/sc is 1.392, just under
  the before minimum of 1.425 (−5% against the median). Two runs are not enough to call a 5%
  drop real when the raw sums swing ±12%.
- **What did fall, measurably:**
  - the files in jsdom-capable projects (`unit-node` 784 → 485, total 1650 → 1625);
  - the estimated setup seconds, 374 s → 217–251 s (setup share 8.6–9.2% → 6.2–7.4% per
    shard);
  - the ported files' local wall (31.6 s → 11.7 s, T-7.3).
- **The spec's "before" (4172 s / 3073 s)** came from a different method (F8 says so too), so
  it is not compared here. The same-method before is the table above.

**Guards jobs (G-12: ≤ 300 s each).** Duration = `completedAt − startedAt`.

| Runs | Guards (1/2) | Guards (2/2) | Over 300 s |
|---|---|---|---|
| Before F7: 15 staging pushes, 2026-12-12 21:04Z to 2026-12-13 05:52Z | median 235 s (204–316 s) | median 274 s (214–316 s) | 1/2: 4 of 15; 2/2: 6 of 15 |
| After: push 49116557763 | 351 s | 320 s | both |
| After: push 49120007770 (`d5a0d89f45`) | 348 s | 321 s | both |
| After: dispatch 49116701545 (coverage) | 266 s | 326 s | 2/2 |
| After: PR 49114654592 | 255 s | 271 s | none |
| After: PR 49116913401 | 291 s | 277 s | none |
| #5217 (guard speed-ups): dispatch 49130903070 | 210 s | 255 s | none |
| #5217: first staging push 49134812453 (`d124862e75`) | 230 s | 306 s | 2/2 |
| Rebalance (T-7.8): PR #5218 run 49135839698 (`a94fba4bc2`), attempt 1 | 327 s | 228 s | 1/2 |
| Rebalance: same run, Guards (1/2) re-run (attempt 2) | 256 s | — | none |

- G-12 was not met before F7 either: 10 of 30 Guards jobs went over 300 s.
- **#5217 (`d124862e75`)** made the slowest guards faster without changing what they
  detect: G-FAC-03 94 → 38–62 s, G-FAC-R1 23 → 5 s, the shared `maskSource` (G17, G12,
  G10), G-R1-A/B, G19 and G5. It moved no steps. On its first staging push Guards (1/2) fell
  348 → 230 s, but Guards (2/2) stayed at 306 s: 138 s of it is `Test scripts/ tooling
  and guards`, which #5217 did not touch.
- **Rebalance (T-7.8).** Four steps that need only the checkout and the pnpm install moved
  from the end of Guards (2/2) to the end of Guards (1/2). Their times on 49134812453:
  `Check schema drift (SPEC-178)` 16 s, `Env registry parity (SPEC-035)` 9 s,
  `Check reconciliation mark discipline (GUARD:G-R1-F)` 8 s, `Check 'as unknown as'
  type-cast count (SPEC-039)` 7 s: 40 s in total. Expected on a 49134812453-speed runner:
  Guards (1/2) about 270 s, Guards (2/2) about 266 s. `ci-guards-split.test.ts` and
  `check-ci-guard-wiring` are green; no third job.
- **What F7 added.** The 10 HOS-2808 steps in Guards (1/2) add 35 s on push 49116557763. They
  are the T-7.2 to T-7.4 checks and their fixture tests. The single step in Guards (2/2) adds 1 s.
- **What dominates.** The largest single step is pre-existing: `Check business line
  decisions and readers (G-FAC-03)`, at 62–94 s. In Guards (2/2), `Test scripts/ tooling and
  guards` takes 147 s on a push.
- **T-7.7's saving.** It applies only to PRs whose diff misses the `scripts_tests` filter.
  Both after PR runs matched the filter, so their Guards (2/2) ran the suites.
- **Step by step.** Push 49120007770 (348 s) set against pre-F7 push 49045652519 (316 s):
  every common step is within a few seconds, and the 10 new F7 steps add 36 s. The rest of
  the before spread (204–316 s) is runner speed. On a slow runner the 36 s push Guards (1/2)
  past 300 s.
- **The PR run.** Attempt 1 put Guards (1/2) at 327 s. That runner was slow: the 41 steps
  it shares with 49134812453 took 286 s there, against 227 s (+59 s, G-FAC-03 60 s against
  44 s, checkout 22 s against 15 s). The four moved steps took 37 s, as expected. A re-run of
  the same job on the same commit took 256 s. Guards (2/2) took 228 s with `test:scripts`
  running (109 s). On 49134812453's numbers the split is 267/262 s, about even, so moving
  more steps would only push the other job over on a slow runner.
- **Verdict.** G-12 is not met reliably. On a normal runner both jobs now sit under 300 s
  (256/228 s). On a slow one either job can still go over, as attempt 1 did. Neither job has much margin: runner speed alone moved the
  same job by about 100 s before F7 (204–316 s), so one slow runner can still push a job
  past 300 s. G-12 needs several runs, not one, before it can be called met.
- **Follow-ups (Backlog).**
  - HOS-2932: G-FAC-03 is near the Node heap limit and still the largest guard step.
  - HOS-3012: G-FAC-03 may not flag a `switch` on `BusinessLine` in apps/api.
  - HOS-3009: some CI guards pass without checking anything when the repo path has
    spaces or a symlink.
  - HOS-3010: the web dialog padding guard never fails (its regex lets `padding: 0;`
    through).

#### HOS-3013: real-tree cases skipped in CI (2026-12-15)

**Rule (owner decision, 2026-12-15).** In CI only, a "green over the real tree" case is
skipped when the guard it runs already has its own Guards step. Locally every case still
runs. The work is removed, not moved: the guard's own step already gives the same verdict
over the same tree in the same workflow run.

**Mechanism.** One helper, `skipInCiWhenGuardHasOwnStep({ guard: 'check:x' })` in
`scripts/__tests__/helpers/guard-own-ci-step.ts`, used as `it.skipIf(...)`. It returns true
only when both hold:

- `GITHUB_ACTIONS === 'true'`. `CI` alone is not read, because agents set `CI=true`
  locally so pnpm does not prompt. `vitest.shared.config.ts` reads the same variable.
- `ci.yml`, parsed now with `yaml`, has a step in a `guards`/`guards-<n>` job, with no
  `if:` of its own, whose command is the guard. Commands compare through
  `resolveCommand` from `check:ci-guard-wiring`, so `pnpm check:x` and the command it runs
  are the same guard.

A step that is deleted, changed to another command, or put behind an `if:` turns the helper
false, and the case runs in CI again without any edit. An unknown guard name throws, also
locally.

`scripts/__tests__/guard-own-ci-step.test.ts` proves the mapping. It reads every call from
the test sources (literal guard only, floor of 47 calls). Each call must name a guard with
its own step, and its file must name that guard's script. Mutations:

- a workflow copy without the steps: every call is reported and the helper turns false;
- one step deleted: exactly the 2 G-R1-F calls are reported;
- a step behind `if:`: does not count;
- an unknown or a wrong guard is reported.

By hand, deleting the G-R1-F step from the real `ci.yml` made the test fail on 2 cases, and
`reconciliation-mark-listing-and-inventory.test.ts` then ran 11 of 11 with
`GITHUB_ACTIONS=true`. Pointing `check-succession-close.test.ts` at `check:no-such-guard`,
then at `check:succession-retention`, made it fail too.

**Skipped cases** (47 cases in 46 files, local seconds, one file per run, `CI=true`):

| Guard | Case(s) | Local s |
|---|---|---|
| G-R1-F `check:reconciliation-mark-discipline` | its real-tree case, plus `reconciliation-mark-listing-and-inventory` (the same half, same inventories) | 10.23 + 6.68 |
| G6 `check:role-never-decides` | real tree and cited exceptions | 8.84 |
| `check:partner-no-tier-and-dates` | its real-tree case, plus `v7-readers-read-the-key` (split from its synthetic checks) | 6.38 + 6.66 |
| G-R1-E `check:live-term-inventories` | real tree | 5.87 |
| `check:listing-old-columns` | (iv) real tree | 5.85 |
| G2 a/b `check:vertical-context`, G-R3-C `check:step5-declared` | real repository (each split from its minimal-tree case) | 4.44, 4.38 |
| G20 `check:analytics-catalog-emitters` | real tree | 4.34 |
| `check:no-legacy-billing-tables` | zero hits | 4.26 |
| `check:api-static-guards` | every rule clean | 3.58 |
| `check:integration-capture-flag-local`, G17 `check:decision-rereads-by-id` | green over the repo | 3.38, 3.28 |
| G2 c `check:vertical-immutable` | current branch (split) | 3.23 |
| G16 `check:payments-boundary`, `check:package-scanners`, G12 `check:sdk-outside-adapter` | green over the repo | 3.06, 2.78, 2.58 |
| G19 `check:system-actor-factory`, G5 `check:surplus-reconciler`, G10 `check:approval-url-sanitized` | green over the repo | 2.48, 2.34, 2.20 |
| `check:web-retired-surfaces`, `check:no-legacy-billing-package`, G15 `check:fake-lies` | green over the repo | 2.04, 1.83, 1.78 |
| `check:integration-outbox-writers`, G3 `check:catalog-key-usage`, `check:user-event-delay` | green over the repo | 1.74, 1.71, 1.54 |
| G9 `check:reason-is-copy`, `check:promo-redemption-end`, `check:listing-delete-doors` | green over the repo | 1.52, 1.50, 1.42 |
| `check:mergeable-contact-info`, G11 `check:no-provider-trial` | green over the repo | 1.33, 1.31 |
| G-FAC-09 `check:business-lines-single-validator`, G14 `check:billing-verticals-boundary` (twice: its file and G-FAC-07 in the G-FAC-09 file) | passes the repository (split from fixtures) | 1.28, 1.28 + 0.69 |
| G-R1-A, G-R1-B, G1, `check:no-native-dialogs`, G-R1-D | green over the repo | 1.13, 1.09, 1.06, 1.03, 0.93 |
| `check:api-calls-registered`, HELD-ROWS, G-R1-C, `check:form-error-cleared`, `check:no-coerce-boolean`, `check:permissive-status-asserts`, `check:one-test-location` | green over the repo | 0.85, 0.49, 0.49, 0.48, 0.46, 0.44, 0.44 |
| **Total** | 47 cases | **126.7** |

**Saving.** Summed test time of the 46 files, before against with `GITHUB_ACTIONS=true`:
147.7 → 22.9 s (−124.8 s). Two files keep part of it: `check-api-static-guards` and
`check-web-retired-surfaces` now warm their shared cache in the next case (6.66 → 4.01 s,
5.12 → 3.83 s). `test:scripts` runs on 3 workers, so the expected CI saving is about
40 s of wall: `Test scripts/ tooling and guards` from 109–138 s to about 70–95 s, and
Guards (2/2) from 228–306 s to about 190–265 s. Local runs lose nothing (147.7 → 144.9 s,
noise). G-R1-F measured 10.5 s in CI and 10.2–11.3 s here, so local seconds are a fair
proxy. G-12 still needs CI runs to be called met.

**Not skipped, on purpose.**

- `check-bootstrap-answers-never-in-production` (2.64 s): the case runs with
  `HOSPEDA_PRODUCTION_BUILD=1`; the CI step sets `1` only for `main`, so the case checks a
  mode the step does not check on `staging`.
- `script-entry-guard` (12 s in CI, the slowest file): it runs guard CLIs through a
  symlinked path with a space, which no Guards step does (HOS-3009).
- `check-venue-retired-word` "derives the real history list" (3.73 s),
  `check-mergeable-contact-info` "one owning model per table", `check-no-native-dialogs`
  "more files than its floor", `check-listing-clock` (facts beyond the exit code),
  `check-held-payment-readers` "reddens when…" (a mutation): they assert more than the
  guard's verdict.
- G-FAC-03 (`check-business-line-decisions`): left to HOS-2932.
- Real-tree cases under 0.4 s each (not counted): too cheap to matter. The rule allows
  them; add the helper when one grows.

**What the skip costs.** Some skipped cases assert more than the exit code, such as an
`OK` line, a scanned-file count or a door count. In CI those extra assertions no longer
run; locally they still do.

**Pre-commit (AC-F7-1), owner's machine** (Ryzen 7 7435HS, 16 threads, warm, 3 runs each).
The worktree was on `a7eaa66a45`. Each run appended a line to the file, staged it, ran
`sh -e .husky/pre-commit` as husky does, then `git reset` and restore. No commit was made.

| Staged | Hook wall | `tsx scripts/precommit/cli.ts` process | Guards run | Guard time (runner's own line) |
|---|---|---|---|---|
| one `.md` (`docs/guides/test-performance.md`) | 1.45–1.48 s | 0.22–0.24 s | 0 of 5 | — |
| one api test (`apps/api/test/routes/accommodation-add-media.test.ts`) | 1.18–1.21 s | 0.25–0.27 s | 4 of 5 | 27–30 ms |

- The rest of the hook is lint-staged: biome for `.ts`, markdownlint for `.md`. The runner's
  part is the tsx start-up plus under 30 ms of guard work.
- **Mutation.** Staging a new `packages/service-core/src` file that imports and calls raw
  `ilike` from `drizzle-orm` made the runner exit 1. It named both lines:
  `1 of 5 ran in 11 ms, 1 failed`.

**AC-F7-5 evidence.**

- **Skipped on a web-only PR.** PR #5203 changed only
  `apps/web/src/components/ContactForm.module.css`, on a base that already had T-7.7. On run
  49075744503, `Guards (2/2)` (job 150959404145 for `changes`, job 150959444402 for the
  guards) skipped steps 58–63. Those are `test:scripts`, bun setup, the two installs and the
  two hops CLI suites. Every guard step before them ran.
- **Ran on a push.** On push 49116557763 (`a7eaa66a45`), job 151088080039 ran the same six
  steps (59–64), all `success`.
- **Gap.** No organic web-only PR to `staging` has run since T-7.7 merged. #5203 is the only
  evidence.

## Acceptance criteria

- **AC-F7-1.** The pre-commit runner runs only guards whose globs match staged files. A
  commit staging one `.md` file runs zero guards. A commit staging one api test file runs
  the matching guards in ≤ 2 s total on the owner's machine (measured, posted).
- **AC-F7-2.** `.husky/pre-commit` no longer greps the whole repo for ilike. The staged
  port catches a raw `ilike(` in a staged file (mutation).
- **AC-F7-3.** Every ported rule has a failing fixture and a passing fixture.
  `check-ci-guard-wiring` is green, so every new script is its own CI step and is in
  `check:guards`.
- **AC-F7-4.** The deleted vitest guard files are in the ledger, with justification (d)
  naming the script and its CI step.
- **AC-F7-5.** On a PR that touches only `apps/web/src`, the Guards job skips
  `test:scripts` and the bun suites (log shows them skipped). On a push to `staging` they
  run.
- **AC-F7-6.** The web and api unit wall times (summed shards, full miss) fall. Record the
  numbers. The Guards jobs stay ≤ 300 s each (G-12).

### Status (T-7.8, 2026-12-13)

| AC | Status | Evidence |
|---|---|---|
| AC-F7-1 | Met | `.md`: 0 of 5 guards ran, hook 1.45–1.48 s. One api test: 4 of 5 ran in 27–30 ms, runner process 0.25–0.27 s, hook 1.18–1.21 s. Both are ≤ 2 s (T-7.8 result). |
| AC-F7-2 | Met | The hook has no repo-wide grep; `ilike` appears only in a comment. A staged raw `ilike` import and call made the runner exit 1 (T-7.8 result). |
| AC-F7-3 | Met | Each of the 167 (d) rows records a failing fixture, a real-source mutation, or both. The fixture suites also hold passing cases; this was spot-checked in `check-admin-route-permissions.test.ts` and `extract-zod-keys-floor.test.ts`, not audited row by row. `check-ci-guard-wiring` is green on push 49116557763 (Guards (1/2), step 53), and each F7 script has its own step there (steps 68–77, plus admin route permissions in Guards (2/2)). |
| AC-F7-4 | Met | 168 ledger rows. 167 are (d), each naming its script and CI step. 1 is (b), the feedback `describe.skipIf` blocks that no CI job enables. |
| AC-F7-5 | Met, one sample | Skipped on web-only PR #5203 (run 49075744503, job 150959444402, steps 58–63). Ran on push 49116557763 (job 151088080039, steps 59–64). |
| AC-F7-6, api wall | Met (n = 2) | Median 4667 → 3840 s (−18%). Both after runs are below all 12 before runs. api/sc 1.601 → 1.370. |
| AC-F7-6, web wall | Not demonstrable beyond noise | Median 4309 → 3487 s, but one of the two after runs is inside the before range. web/sc 1.472 → 1.392 (−5%, one run). Setup and the file counts did fall. |
| AC-F7-6, G-12 | Not met reliably | After F7 both pushes ran over 300 s in both jobs (351/320 s, 348/321 s). #5217 sped the guards up: dispatch 49130903070 210/255 s, push 49134812453 230/306 s. The T-7.8 rebalance moved 40 s from (2/2) to (1/2): PR #5218 run 49135839698 327/228 s on attempt 1 (slow runner, +59 s on shared steps), Guards (1/2) 256 s on the re-run. Follow-ups: HOS-2932, HOS-3012, HOS-3009, HOS-3010. |

## Risks and mitigations

- **R-F7-1. A ported guard loses a case the regex test caught.**
  - Mitigation: port the old test's fixtures as the script's fixtures before deleting it.
- **R-F7-2. The pre-commit runner slows commits.**
  - Mitigation: the budget assertion and staged scoping. CI remains the gate.
- **R-F7-3. The path filter skips `test:scripts` when a script reads a changed file
  elsewhere.**
  - Mitigation: an audited filter list, and full runs on push.

## Rollback

Restore the vitest files from git. Remove the runner step from `.husky/pre-commit` and
restore step 1.5.

## Local-resource impact

Positive. Cheaper unit runs (no jsdom for scans), and faster, staged-scoped commits.

## Staging-mergeability

Every port adds the script first, then deletes the tests in the same PR, with CI green.

## PR plan

1. `[HOS-<F7>] chore(precommit): one staged-file guard runner with a 2 s budget` (T-7.1)
2. `[HOS-<F7>] ci(guards): move api static guard tests to one script` (T-7.2)
3. `[HOS-<F7>] ci(guards): move web source-contract clusters to scripts` (T-7.3, one PR per cluster)
4. `[HOS-<F7>] ci(guards): move package scanners and seed fixture checks to scripts` (T-7.4)
5. `[HOS-<F7>] ci(guards): one admin route-permission guard` (T-7.5)
6. `[HOS-<F7>] test(web,api): add a static vitest project and split mixed files` (T-7.6)
7. `[HOS-<F7>] ci(guards): run script and bun suites only when their inputs change` (T-7.7)
8. `[HOS-<F7>] chore(test): close guards migration with measurements` (T-7.8). The last PR carries `Closes HOS-<F7>`.

## Tasks

| ID | Title | Est. | Deps |
|---|---|---|---|
| T-7.1 | Staged-file pre-commit runner + ilike port | M | T-0.7 |
| T-7.2 | api static guards → script | L | T-3.7 |
| T-7.3 | web clusters → scripts | L | T-3.7 |
| T-7.4 | package scanners + seed fixtures → scripts | M | T-3.7 |
| T-7.5 | admin route-permission guard | S | — |
| T-7.6 | `static` vitest project + mixed-file split | M | — |
| T-7.7 | path-filter `test:scripts` and bun | S | T-1.7 |
| T-7.8 | Re-measure + ledger | S | T-7.2 to T-7.7 |

### Verification (targeted only)

| Task | Command |
|---|---|
| T-7.1 | `pnpm exec vitest run --config scripts/vitest.config.ts __tests__/precommit`; a scratch commit with one staged `.ts` file |
| T-7.2-7.5 | `pnpm check:<name>`; `pnpm exec vitest run --config scripts/vitest.config.ts __tests__/check-<name>.test.ts` |
| T-7.6 | `pnpm --filter hospeda-web exec vitest run --project static` |
| T-7.7 | one scratch PR touching only `apps/web/src` |

**Definition of done for every task:** its ACs are met and its ledger rows are filled.

## Measurements (fill during implementation)

| Metric | Before | After |
|---|---|---|
| web unit summed wall (full miss) | 4172 s (spec, other method); same method: median 4309 s, 3669–4659 s (12 runs) | median 3487 s, 2928–4045 s (2 runs: 49114654592, 49116913401). Not beyond noise; web/sc 1.472 → 1.392 (T-7.8) |
| api unit summed wall (full miss) | 3073 s (spec, other method); same method: median 4667 s, 4044–5051 s (12 runs) | median 3840 s, 3699–3981 s (2 runs), −18%; api/sc 1.601 → 1.370 (T-7.8) |
| web setup seconds, summed (est.) | median 374 s, 330–410 s | 217–251 s (T-7.8) |
| api unit test files (T-7.2) | 1408 | 1349 |
| `check:api-static-guards` wall, local (T-7.2) | | 3.0 s (58 rules) |
| its tests in `test:scripts`, local (T-7.2) | | 5.7 s (81 tests, 2 files) |
| web static-project files, local, 3 workers (T-7.6) | 98.2 s (223 files) | 81.3 s |
| api static-project files, local, 3 workers (T-7.6) | 31.5 s (31 files) | 33.5 s |
| web / api unit summed wall, CI, one run (T-7.6) | 4334–4845 s / 4476–5181 s (two staging runs) | 4739 s / 4723 s (run 49100938654; inside the noise) |
| web unit-node test files (T-7.3) | 784 | 485 |
| web static-project test files (T-7.3) | 226 | 500 |
| web test files, all projects (T-7.3) | 1650 | 1625 |
| the 25 ported files in vitest vs their 5 scripts, local (T-7.3) | 3.51 s (cache 0.86, retired 0.95, css 0.35, listing 0.30, i18n 1.06) | 2.60 s (0.06 + 2.10 + 0.17 + 0.16 + 0.11) |
| the moved files, unit-node vs `static`, local (T-7.3) | 31.6 s (295 files) | 11.7 s (294 files) |
| full web `static` project, local (T-7.3) | | 86.1 s (500 files, 6,931 tests) |
| Guards jobs | (1/2) median 235 s, (2/2) median 274 s; 10 of 30 jobs over 300 s (15 staging pushes) | pushes 49116557763 and 49120007770: 351/320 s and 348/321 s; 5 of 10 jobs over 300 s over 5 runs. After #5217: dispatch 49130903070 210/255 s, push 49134812453 230/306 s. After the T-7.8 rebalance: PR run 49135839698 327/228 s, Guards (1/2) re-run 256 s; 1 of 3 jobs over 300 s (T-7.8) |
| Pre-commit wall (1 staged api test `.ts`) | | hook 1.18–1.21 s; runner 0.25–0.27 s, of which guards 27–30 ms (4 of 5) |
| Pre-commit wall (1 staged `.md`) | | hook 1.45–1.48 s (markdownlint); runner 0.22–0.24 s, 0 guards |

## Result

- **Delivered.**
  - 168 vitest files left the unit shards, as one row each in the ledger below: api 59,
    web 25, packages 77, admin 7.
  - 167 of them are now rules in CI-wired scripts. One was a dead `skipIf`.
  - The static tests that stay in vitest run in a node-only `static` project: web 500 files,
    api 31.
  - Pre-commit runs only the guards that match the staged files, in under 0.3 s of runner
    time.
  - `test:scripts` and the bun suites skip on PRs whose diff misses their inputs.
- **Wall time.**
  - The api unit sum fell beyond noise: −18% median, and both after runs are below every
    before run.
  - The web unit sum did not fall beyond noise in two runs. web/sc fell about 5%, and setup
    seconds fell from about 374 s to 217–251 s.
  - Re-check web over the next full-miss runs. Use the package ÷ service-core ratio: it
    varies ±2–3%, against ±12% for the raw sum.
- **G-12.** It was not met before F7 either (10 of 30 jobs over 300 s). F7 put about 35 s
  of new steps in Guards (1/2), and both pushes after it took 348–351 s / 320–321 s. #5217
  made the slowest guards faster (push 49134812453: 230/306 s), and T-7.8 moved 40 s of
  independent steps from Guards (2/2) to Guards (1/2) (PR run 49135839698: 327/228 s, then 256 s on a re-run of Guards (1/2)).
  So on a normal runner both jobs are under 300 s, but one slow runner still takes a job
  over. G-12 is not met reliably; what is left is less work, not more moves.
  The largest steps are still G-FAC-03 (HOS-2932) and `test:scripts` (138 s
  on a push).

## Deletion ledger

**Totals.** 168 rows: api static guards 59 (T-7.2), web source contracts 25 (T-7.3), package
scanners 77 (T-7.4), admin route permissions 7 (T-7.5). Justification: 167 (d), 1 (b).

| Deleted / merged (path > test) | Category | Justification | Mutation check | PR |
|---|---|---|---|---|
| `apps/api/test/cron/one-time-charge-no-clock.guard.test.ts` | api static guard | (d) rule `one-time-charge-no-clock` of `scripts/check-api-static-guards.ts`, CI step "Check the apps/api static guards (HOS-2808)" in Guards (1/2) | failing fixture | T-7.2 |
| `apps/api/test/guards/ai-quota-month-argentina.guard.test.ts` | api static guard | (d) rule `ai-quota-month-argentina` of `scripts/check-api-static-guards.ts`, CI step "Check the apps/api static guards (HOS-2808)" in Guards (1/2) | failing fixture | T-7.2 |
| `apps/api/test/guards/ai-usage-chat-consumer.guard.test.ts` | api static guard | (d) rule `ai-usage-chat-consumer` of `scripts/check-api-static-guards.ts`, CI step "Check the apps/api static guards (HOS-2808)" in Guards (1/2) | failing fixture + real-source mutation | T-7.2 |
| `apps/api/test/guards/payment-provider-traffic-class.guard.test.ts` | api static guard | (d) rule `payment-provider-traffic-class` of `scripts/check-api-static-guards.ts`, CI step "Check the apps/api static guards (HOS-2808)" in Guards (1/2) | failing fixture + real-source mutation | T-7.2 |
| `apps/api/test/lib/auth-cookie-prefix-wiring.guard.test.ts` | api static guard | (d) rule `auth-cookie-prefix-wiring` of `scripts/check-api-static-guards.ts`, CI step "Check the apps/api static guards (HOS-2808)" in Guards (1/2) | failing fixture | T-7.2 |
| `apps/api/test/lib/auth-partner-claim-hook.test.ts` | api static guard | (d) rule `auth-partner-claim-hook` of `scripts/check-api-static-guards.ts`, CI step "Check the apps/api static guards (HOS-2808)" in Guards (1/2) | failing fixture | T-7.2 |
| `apps/api/test/lib/auth-schema-validation.guard.test.ts` | api static guard | (d) rule `auth-schema-validation` of `scripts/check-api-static-guards.ts`, CI step "Check the apps/api static guards (HOS-2808)" in Guards (1/2) | failing fixture | T-7.2 |
| `apps/api/test/lib/lead-intake-wiring.guard.test.ts` | api static guard | (d) rule `lead-intake-wiring` of `scripts/check-api-static-guards.ts`, CI step "Check the apps/api static guards (HOS-2808)" in Guards (1/2) | failing fixture | T-7.2 |
| `apps/api/test/mcp/tools/promotion/list-promotions.vertical-agnostic.guard.test.ts` | api static guard | (d) rule `list-promotions-vertical-agnostic` of `scripts/check-api-static-guards.ts`, CI step "Check the apps/api static guards (HOS-2808)" in Guards (1/2) | failing fixture | T-7.2 |
| `apps/api/test/routes/admin-list-search-schema.guard.test.ts` | api static guard | (d) rule `admin-list-search-schema` of `scripts/check-api-static-guards.ts`, CI step "Check the apps/api static guards (HOS-2808)" in Guards (1/2) | failing fixture | T-7.2 |
| `apps/api/test/routes/ai/quota-enforcement.test.ts` | api static guard | (d) rule `ai-quota-enforcement` of `scripts/check-api-static-guards.ts`, CI step "Check the apps/api static guards (HOS-2808)" in Guards (1/2) | failing fixture | T-7.2 |
| `apps/api/test/routes/auth/handler.lockout-gate.guard.test.ts` | api static guard | (d) rule `auth-handler-lockout-gate` of `scripts/check-api-static-guards.ts`, CI step "Check the apps/api static guards (HOS-2808)" in Guards (1/2) | failing fixture + real-source mutation | T-7.2 |
| `apps/api/test/routes/chargeback-detection-wiring.guard.test.ts` | api static guard | (d) rule `chargeback-detection-wiring` of `scripts/check-api-static-guards.ts`, CI step "Check the apps/api static guards (HOS-2808)" in Guards (1/2) | failing fixture | T-7.2 |
| `apps/api/test/routes/content-edit-gate-coverage.guard.test.ts` | api static guard | (d) rule `content-edit-gate-coverage` of `scripts/check-api-static-guards.ts`, CI step "Check the apps/api static guards (HOS-2808)" in Guards (1/2) | failing fixture | T-7.2 |
| `apps/api/test/routes/coverage-step-coverage.guard.test.ts` | api static guard | (d) rule `coverage-step-coverage` of `scripts/check-api-static-guards.ts`, CI step "Check the apps/api static guards (HOS-2808)" in Guards (1/2) | failing fixture + real-source mutation | T-7.2 |
| `apps/api/test/routes/email-unverified-declarations.guard.test.ts` | api static guard | (d) rule `email-unverified-declarations` of `scripts/check-api-static-guards.ts`, CI step "Check the apps/api static guards (HOS-2808)" in Guards (1/2) | failing fixture | T-7.2 |
| `apps/api/test/routes/faq-payload-schema.guard.test.ts` | api static guard | (d) rule `faq-payload-schema` of `scripts/check-api-static-guards.ts`, CI step "Check the apps/api static guards (HOS-2808)" in Guards (1/2) | failing fixture | T-7.2 |
| `apps/api/test/routes/host-trade/usage-endpoint-shape.guard.test.ts` | api static guard | (d) rule `host-trade-usage-endpoint-shape` of `scripts/check-api-static-guards.ts`, CI step "Check the apps/api static guards (HOS-2808)" in Guards (1/2) | failing fixture | T-7.2 |
| `apps/api/test/routes/isverified-badge-gate.guard.test.ts` | api static guard | (d) rule `isverified-badge-gate` of `scripts/check-api-static-guards.ts`, CI step "Check the apps/api static guards (HOS-2808)" in Guards (1/2) | failing fixture | T-7.2 |
| `apps/api/test/routes/listing-admin-action-parity.guard.test.ts` | api static guard | (d) rule `listing-admin-action-parity` of `scripts/check-api-static-guards.ts`, CI step "Check the apps/api static guards (HOS-2808)" in Guards (1/2) | failing fixture | T-7.2 |
| `apps/api/test/routes/listing-content-call.guard.test.ts` | api static guard | (d) rule `listing-content-call` of `scripts/check-api-static-guards.ts`, CI step "Check the apps/api static guards (HOS-2808)" in Guards (1/2) | failing fixture | T-7.2 |
| `apps/api/test/routes/listing-moderation-permission.guard.test.ts` | api static guard | (d) rule `listing-moderation-permission` of `scripts/check-api-static-guards.ts`, CI step "Check the apps/api static guards (HOS-2808)" in Guards (1/2) | failing fixture | T-7.2 |
| `apps/api/test/routes/media/remove-media-deletes-asset.guard.test.ts` | api static guard | (d) rule `remove-media-deletes-asset` of `scripts/check-api-static-guards.ts`, CI step "Check the apps/api static guards (HOS-2808)" in Guards (1/2) | failing fixture | T-7.2 |
| `apps/api/test/routes/partners/partner-billing-setup-gate.guard.test.ts` | api static guard | (d) rule `partner-billing-setup-gate` of `scripts/check-api-static-guards.ts`, CI step "Check the apps/api static guards (HOS-2808)" in Guards (1/2) | failing fixture | T-7.2 |
| `apps/api/test/routes/partners/partner-empty-presence-gate.guard.test.ts` | api static guard | (d) rule `partner-empty-presence-gate` of `scripts/check-api-static-guards.ts`, CI step "Check the apps/api static guards (HOS-2808)" in Guards (1/2) | failing fixture | T-7.2 |
| `apps/api/test/routes/partners/partner-presence-moderation-gate.guard.test.ts` | api static guard | (d) rule `partner-presence-moderation-gate` of `scripts/check-api-static-guards.ts`, CI step "Check the apps/api static guards (HOS-2808)" in Guards (1/2) | failing fixture | T-7.2 |
| `apps/api/test/routes/partners/partner-role-never-revoked.guard.test.ts` | api static guard | (d) rule `partner-role-never-revoked` of `scripts/check-api-static-guards.ts`, CI step "Check the apps/api static guards (HOS-2808)" in Guards (1/2) | failing fixture | T-7.2 |
| `apps/api/test/routes/partners/partner-stats-gates.guard.test.ts` | api static guard | (d) rule `partner-stats-gates` of `scripts/check-api-static-guards.ts`, CI step "Check the apps/api static guards (HOS-2808)" in Guards (1/2) | failing fixture | T-7.2 |
| `apps/api/test/routes/plan-change-route-requires-succession-wiring.guard.test.ts` | api static guard | (d) rule `plan-change-succession-wiring` of `scripts/check-api-static-guards.ts`, CI step "Check the apps/api static guards (HOS-2808)" in Guards (1/2) | failing fixture | T-7.2 |
| `apps/api/test/routes/protected-get-write-permission.guard.test.ts` | api static guard | (d) rule `protected-get-write-permission` of `scripts/check-api-static-guards.ts`, CI step "Check the apps/api static guards (HOS-2808)" in Guards (1/2) | failing fixture + real-source mutation | T-7.2 |
| `apps/api/test/routes/provider-watch-admin-gate.guard.test.ts` | api static guard | (d) rule `provider-watch-admin-gate` of `scripts/check-api-static-guards.ts`, CI step "Check the apps/api static guards (HOS-2808)" in Guards (1/2) | failing fixture | T-7.2 |
| `apps/api/test/routes/public-read-floor-coverage.guard.test.ts` | api static guard | (d) rule `public-read-floor-coverage` of `scripts/check-api-static-guards.ts`, CI step "Check the apps/api static guards (HOS-2808)" in Guards (1/2) | failing fixture | T-7.2 |
| `apps/api/test/routes/public-review-overall-rating.guard.test.ts` | api static guard | (d) rule `public-review-overall-rating` of `scripts/check-api-static-guards.ts`, CI step "Check the apps/api static guards (HOS-2808)" in Guards (1/2) | failing fixture | T-7.2 |
| `apps/api/test/routes/public-review-readers.guard.test.ts` | api static guard | (d) rule `public-review-readers` of `scripts/check-api-static-guards.ts`, CI step "Check the apps/api static guards (HOS-2808)" in Guards (1/2) | failing fixture | T-7.2 |
| `apps/api/test/routes/rich-description-strip.guard.test.ts` | api static guard | (d) rule `rich-description-strip` of `scripts/check-api-static-guards.ts`, CI step "Check the apps/api static guards (HOS-2808)" in Guards (1/2) | failing fixture | T-7.2 |
| `apps/api/test/routes/webhooks/mercadopago-ports-callers.test.ts` | api static guard | (d) rule `mercadopago-ports-callers` of `scripts/check-api-static-guards.ts`, CI step "Check the apps/api static guards (HOS-2808)" in Guards (1/2) | failing fixture | T-7.2 |
| `apps/api/test/services/ai-context/venue-no-video.test.ts` | api static guard | (d) rule `ai-context-no-video` of `scripts/check-api-static-guards.ts`, CI step "Check the apps/api static guards (HOS-2808)" in Guards (1/2) | failing fixture | T-7.2 |
| `apps/api/test/services/calendar-sync/revocation-port-registration.guard.test.ts` | api static guard | (d) rule `calendar-revocation-port-registration` of `scripts/check-api-static-guards.ts`, CI step "Check the apps/api static guards (HOS-2808)" in Guards (1/2) | failing fixture | T-7.2 |
| `apps/api/test/services/email-preview/email-assets-registration.guard.test.ts` | api static guard | (d) rule `email-assets-registration` of `scripts/check-api-static-guards.ts`, CI step "Check the apps/api static guards (HOS-2808)" in Guards (1/2) | failing fixture | T-7.2 |
| `apps/api/test/services/partner-application/partner-link-claim.static.test.ts` | api static guard | (d) rule `partner-link-claim-constant-time` of `scripts/check-api-static-guards.ts`, CI step "Check the apps/api static guards (HOS-2808)" in Guards (1/2) | failing fixture | T-7.2 |
| `apps/api/test/static-guards/cached-public-routes-guest-actor.guard.test.ts` | api static guard | (d) rule `cached-public-routes-guest-actor` of `scripts/check-api-static-guards.ts`, CI step "Check the apps/api static guards (HOS-2808)" in Guards (1/2) | failing fixture | T-7.2 |
| `apps/api/test/static-guards/experience-public-list-no-contact-info.guard.test.ts` | api static guard | (d) rule `public-list-no-contact-info` of `scripts/check-api-static-guards.ts`, CI step "Check the apps/api static guards (HOS-2808)" in Guards (1/2) | failing fixture | T-7.2 |
| `apps/api/test/static-guards/listing-qr-sheet-no-entitlement-gate.guard.test.ts` | api static guard | (d) rule `listing-qr-sheet-no-entitlement-gate` of `scripts/check-api-static-guards.ts`, CI step "Check the apps/api static guards (HOS-2808)" in Guards (1/2) | failing fixture + real-source mutation | T-7.2 |
| `apps/api/test/static-guards/no-cache-ttl-route-option.guard.test.ts` | api static guard | (d) rule `no-cache-ttl-route-option` of `scripts/check-api-static-guards.ts`, CI step "Check the apps/api static guards (HOS-2808)" in Guards (1/2) | failing fixture | T-7.2 |
| `apps/api/test/static-guards/protected-routes-resolve-session-actor.test.ts` | api static guard | (d) rule `protected-routes-resolve-session-actor` of `scripts/check-api-static-guards.ts`, CI step "Check the apps/api static guards (HOS-2808)" in Guards (1/2) | failing fixture | T-7.2 |
| `apps/api/test/static-guards/utm-only-through-helper.guard.test.ts` | api static guard | (d) rule `utm-only-through-helper` of `scripts/check-api-static-guards.ts`, CI step "Check the apps/api static guards (HOS-2808)" in Guards (1/2) | failing fixture | T-7.2 |
| `apps/api/test/static-guards/venue-public-list-no-contact-info.guard.test.ts` | api static guard | (d) rule `public-list-no-contact-info` of `scripts/check-api-static-guards.ts`, CI step "Check the apps/api static guards (HOS-2808)" in Guards (1/2) | failing fixture | T-7.2 |
| `apps/api/test/static-guards/venue-public-reads-gate-menu-file.guard.test.ts` | api static guard | (d) rule `venue-public-reads-gate-menu-file` of `scripts/check-api-static-guards.ts`, CI step "Check the apps/api static guards (HOS-2808)" in Guards (1/2) | failing fixture | T-7.2 |
| `apps/api/test/utils/app-import-timeout.guard.test.ts` | api static guard | (d) rule `app-import-timeout` of `scripts/check-api-static-guards.ts`, CI step "Check the apps/api static guards (HOS-2808)" in Guards (1/2) | failing fixture | T-7.2 |
| `apps/api/test/utils/effective-set-coverage-invalidation.guard.test.ts` | api static guard | (d) rule `effective-set-coverage-invalidation` of `scripts/check-api-static-guards.ts`, CI step "Check the apps/api static guards (HOS-2808)" in Guards (1/2) | failing fixture | T-7.2 |
| `apps/api/test/utils/email-sender.guard.test.ts` | api static guard | (d) rule `email-sender-deployment-marker` of `scripts/check-api-static-guards.ts`, CI step "Check the apps/api static guards (HOS-2808)" in Guards (1/2) | failing fixture | T-7.2 |
| `apps/api/test/utils/entity-qr-purpose.guard.test.ts` | api static guard | (d) rule `entity-qr-purpose` of `scripts/check-api-static-guards.ts`, CI step "Check the apps/api static guards (HOS-2808)" in Guards (1/2) | failing fixture + real-source mutation | T-7.2 |
| `apps/api/test/utils/existence-disclosure.guard.test.ts` | api static guard | (d) rule `existence-disclosure` of `scripts/check-api-static-guards.ts`, CI step "Check the apps/api static guards (HOS-2808)" in Guards (1/2) | failing fixture | T-7.2 |
| `apps/api/test/utils/listing-access/accommodation-import-access-ports.guard.test.ts` | api static guard | (d) rule `accommodation-import-access-ports` of `scripts/check-api-static-guards.ts`, CI step "Check the apps/api static guards (HOS-2808)" in Guards (1/2) | failing fixture | T-7.2 |
| `apps/api/test/utils/listing-faq-visibility.guard.test.ts` | api static guard | (d) rule `listing-faq-visibility` of `scripts/check-api-static-guards.ts`, CI step "Check the apps/api static guards (HOS-2808)" in Guards (1/2) | failing fixture | T-7.2 |
| `apps/api/test/utils/listing-featured/featured-sync-listener.guard.test.ts` | api static guard | (d) rule `featured-sync-listener` of `scripts/check-api-static-guards.ts`, CI step "Check the apps/api static guards (HOS-2808)" in Guards (1/2) | failing fixture | T-7.2 |
| `apps/api/test/utils/listing-publication/ports-completeness.test.ts` | api static guard | (d) rule `listing-publication-ports-completeness` of `scripts/check-api-static-guards.ts`, CI step "Check the apps/api static guards (HOS-2808)" in Guards (1/2) | failing fixture | T-7.2 |
| `apps/api/test/utils/zod-barrel.guard.test.ts` | api static guard | (d) rule `zod-barrel` of `scripts/check-api-static-guards.ts`, CI step "Check the apps/api static guards (HOS-2808)" in Guards (1/2) | failing fixture | T-7.2 |
| `apps/api/test/whatsapp/linking/link-service.static.test.ts` | api static guard | (d) rule `whatsapp-link-service-no-contact-info` of `scripts/check-api-static-guards.ts`, CI step "Check the apps/api static guards (HOS-2808)" in Guards (1/2) | failing fixture | T-7.2 |
| `apps/admin/test/billing-deadlines-route.guard.test.ts` > protects and renders the deadlines screen | admin route permission (C3) | (d) `scripts/check-admin-route-permissions.ts` asserts the same permission and screen from `EXPECTED_ROUTES`, CI step `Check admin route permissions (HOS-2808)` in Guards (2/2). The file stays: its sidebar, breadcrumb and feature-isolation cases are not permission declarations | Removed `requireAdminPermission(context, PermissionEnum.X)` from `billing/deadlines.tsx`: the script exits 1; renamed a member in `billing/promo-codes.tsx`: exits 1 | T-7.5 |
| `apps/admin/test/billing-addon-catalog-route.guard.test.ts` > requires the existing permission and mounts the single screen | admin route permission (C3) | (d) `scripts/check-admin-route-permissions.ts` asserts the same permission and screen from `EXPECTED_ROUTES`, CI step `Check admin route permissions (HOS-2808)` in Guards (2/2). The file stays: its sidebar, breadcrumb and feature-isolation cases are not permission declarations | Removed `requireAdminPermission(context, PermissionEnum.X)` from `billing/deadlines.tsx`: the script exits 1; renamed a member in `billing/promo-codes.tsx`: exits 1 | T-7.5 |
| `apps/admin/test/billing-plan-catalog-route.guard.test.ts` > requires maintenance permission and renders the feature screen | admin route permission (C3) | (d) `scripts/check-admin-route-permissions.ts` asserts the same permission and screen from `EXPECTED_ROUTES`, CI step `Check admin route permissions (HOS-2808)` in Guards (2/2). The file stays: its sidebar, breadcrumb and feature-isolation cases are not permission declarations | Removed `requireAdminPermission(context, PermissionEnum.X)` from `billing/deadlines.tsx`: the script exits 1; renamed a member in `billing/promo-codes.tsx`: exits 1 | T-7.5 |
| `apps/admin/test/billing-settings-route.guard.test.ts` > requires billing settings view permission and renders the signup freeze card | admin route permission (C3) | (d) `scripts/check-admin-route-permissions.ts` asserts the same permission and screen from `EXPECTED_ROUTES`, CI step `Check admin route permissions (HOS-2808)` in Guards (2/2). The file stays: its sidebar, breadcrumb and feature-isolation cases are not permission declarations | Removed `requireAdminPermission(context, PermissionEnum.X)` from `billing/deadlines.tsx`: the script exits 1; renamed a member in `billing/promo-codes.tsx`: exits 1 | T-7.5 |
| `apps/admin/test/billing-subscriptions-route.guard.test.ts` > protects the list route / protects the detail index route with the inspection permission | admin route permission (C3) | (d) `scripts/check-admin-route-permissions.ts` asserts the same permission and screen from `EXPECTED_ROUTES`, CI step `Check admin route permissions (HOS-2808)` in Guards (2/2). The file stays: its sidebar, breadcrumb and feature-isolation cases are not permission declarations | Removed `requireAdminPermission(context, PermissionEnum.X)` from `billing/deadlines.tsx`: the script exits 1; renamed a member in `billing/promo-codes.tsx`: exits 1 | T-7.5 |
| `apps/admin/test/listing-fix-requests-route.guard.test.ts` > requires LISTING_MODERATE and renders the screen | admin route permission (C3) | (d) `scripts/check-admin-route-permissions.ts` asserts the same permission and screen from `EXPECTED_ROUTES`, CI step `Check admin route permissions (HOS-2808)` in Guards (2/2). The file stays: its sidebar, breadcrumb and feature-isolation cases are not permission declarations | Removed `requireAdminPermission(context, PermissionEnum.X)` from `billing/deadlines.tsx`: the script exits 1; renamed a member in `billing/promo-codes.tsx`: exits 1 | T-7.5 |
| `apps/admin/test/partner-applications-route.guard.test.ts` > requires PARTNER_RESOLVE_APPLICATION and renders the screen | admin route permission (C3) | (d) `scripts/check-admin-route-permissions.ts` asserts the same permission and screen from `EXPECTED_ROUTES`, CI step `Check admin route permissions (HOS-2808)` in Guards (2/2). The file stays: its sidebar, breadcrumb and feature-isolation cases are not permission declarations | Removed `requireAdminPermission(context, PermissionEnum.X)` from `billing/deadlines.tsx`: the script exits 1; renamed a member in `billing/promo-codes.tsx`: exits 1 | T-7.5 |
| `packages/db/test/models/domain-event-order-tiebreak.guard.test.ts` (whole file) | package scanner (static, reads files) | (d) `scripts/check-package-scanners.ts` rule `domain-event-order-tiebreak`, CI step `Check package scanners and seed fixtures (HOS-2808 T-7.4)` in Guards (1/2) | fixture `check-package-scanners.mutations.test.ts > domain-event-order-tiebreak fails on its defect` | T-7.4 |
| `packages/service-core/test/guards/share-provider-read-for-act.guard.test.ts` (whole file) | package scanner (static, reads files) | (d) `scripts/check-package-scanners.ts` rule `share-provider-read-for-act`, CI step `Check package scanners and seed fixtures (HOS-2808 T-7.4)` in Guards (1/2) | fixture `check-package-scanners.mutations.test.ts > share-provider-read-for-act fails on its defect` | T-7.4 |
| `packages/service-core/test/guards/passes-completed-only-with-rows.guard.test.ts` (whole file) | package scanner (static, reads files) | (d) `scripts/check-package-scanners.ts` rule `passes-completed-only-with-rows`, CI step `Check package scanners and seed fixtures (HOS-2808 T-7.4)` in Guards (1/2) | fixture `check-package-scanners.mutations.test.ts > passes-completed-only-with-rows fails on its defect` | T-7.4 |
| `packages/service-core/test/guards/closed-charge-snapshots-single-consumer.guard.test.ts` (whole file) | package scanner (static, reads files) | (d) `scripts/check-package-scanners.ts` rule `closed-charge-snapshots-single-consumer`, CI step `Check package scanners and seed fixtures (HOS-2808 T-7.4)` in Guards (1/2) | fixture `check-package-scanners.mutations.test.ts > closed-charge-snapshots-single-consumer fails on its defect` | T-7.4 |
| `packages/service-core/test/guards/sweep-single-mode-test-only.guard.test.ts` (whole file) | package scanner (static, reads files) | (d) `scripts/check-package-scanners.ts` rule `sweep-single-mode-test-only`, CI step `Check package scanners and seed fixtures (HOS-2808 T-7.4)` in Guards (1/2) | fixture `check-package-scanners.mutations.test.ts > sweep-single-mode-test-only fails on its defect` | T-7.4 |
| `packages/service-core/test/services/billing/payment/record-charge-fact.static.test.ts` (whole file) | package scanner (static, reads files) | (d) `scripts/check-package-scanners.ts` rule `record-charge-insert-discipline`, CI step `Check package scanners and seed fixtures (HOS-2808 T-7.4)` in Guards (1/2) | fixture `check-package-scanners.mutations.test.ts > record-charge-insert-discipline fails on its defect` | T-7.4 |
| `packages/service-core/test/services/billing/reconciliation/zero-call-checks.static.test.ts` (whole file) | package scanner (static, reads files) | (d) `scripts/check-package-scanners.ts` rule `zero-call-checks-no-provider`, CI step `Check package scanners and seed fixtures (HOS-2808 T-7.4)` in Guards (1/2) | fixture `check-package-scanners.mutations.test.ts > zero-call-checks-no-provider fails on its defect` | T-7.4 |
| `packages/service-core/test/services/billing/reconciliation/summary-window-source.guard.test.ts` (whole file) | package scanner (static, reads files) | (d) `scripts/check-package-scanners.ts` rule `summary-window-source`, CI step `Check package scanners and seed fixtures (HOS-2808 T-7.4)` in Guards (1/2) | fixture `check-package-scanners.mutations.test.ts > summary-window-source fails on its defect` | T-7.4 |
| `packages/service-core/test/services/billing/subscription/activation-after-commit.guard.test.ts` (whole file) | package scanner (static, reads files) | (d) `scripts/check-package-scanners.ts` rule `activation-after-commit`, CI step `Check package scanners and seed fixtures (HOS-2808 T-7.4)` in Guards (1/2) | fixture `check-package-scanners.mutations.test.ts > activation-after-commit fails on its defect` | T-7.4 |
| `packages/service-core/test/services/billing/subscription/complement-hooks.guard.test.ts` (whole file) | package scanner (static, reads files) | (d) `scripts/check-package-scanners.ts` rule `complement-hooks`, CI step `Check package scanners and seed fixtures (HOS-2808 T-7.4)` in Guards (1/2) | fixture `check-package-scanners.mutations.test.ts > complement-hooks fails on its defect`; real: `pauseComplementsS32(` renamed in `suspend-for-arrears.service.ts`: script exits 1 | T-7.4 |
| `packages/service-core/test/services/integration/covered-period-insert-sites.guard.test.ts` (whole file) | package scanner (static, reads files) | (d) `scripts/check-package-scanners.ts` rule `covered-period-insert-sites`, CI step `Check package scanners and seed fixtures (HOS-2808 T-7.4)` in Guards (1/2) | fixture `check-package-scanners.mutations.test.ts > covered-period-insert-sites fails on its defect` | T-7.4 |
| `packages/service-core/test/services/billing/grant/permanent-grant-rejections.guard.test.ts` (whole file) | package scanner (static, reads files) | (d) `scripts/check-package-scanners.ts` rule `permanent-grant-rejections`, CI step `Check package scanners and seed fixtures (HOS-2808 T-7.4)` in Guards (1/2) | fixture `check-package-scanners.mutations.test.ts > permanent-grant-rejections fails on its defect` | T-7.4 |
| `packages/service-core/test/services/newsletter/newsletter-footer-contract.test.ts` (whole file) | package scanner (static, reads files) | (d) `scripts/check-package-scanners.ts` rule `newsletter-footer-contract`, CI step `Check package scanners and seed fixtures (HOS-2808 T-7.4)` in Guards (1/2) | fixture `check-package-scanners.mutations.test.ts > newsletter-footer-contract fails on its defect` | T-7.4 |
| `packages/service-core/test/integration/test-files-do-not-import-tests.guard.test.ts` (whole file) | package scanner (static, reads files) | (d) `scripts/check-package-scanners.ts` rule `test-files-do-not-import-tests`, CI step `Check package scanners and seed fixtures (HOS-2808 T-7.4)` in Guards (1/2) | fixture `check-package-scanners.mutations.test.ts > test-files-do-not-import-tests fails on its defect` | T-7.4 |
| `packages/service-core/test/integration/no-random-plan-version-rank.guard.test.ts` (whole file) | package scanner (static, reads files) | (d) `scripts/check-package-scanners.ts` rule `no-random-plan-version-rank`, CI step `Check package scanners and seed fixtures (HOS-2808 T-7.4)` in Guards (1/2) | fixture `check-package-scanners.mutations.test.ts > no-random-plan-version-rank fails on its defect` | T-7.4 |
| `packages/service-core/test/guards/no-static-i18n-import.guard.test.ts` (whole file) | package scanner (static, reads files) | (d) `scripts/check-package-scanners.ts` rule `no-static-i18n-import`, CI step `Check package scanners and seed fixtures (HOS-2808 T-7.4)` in Guards (1/2) | fixture `check-package-scanners.mutations.test.ts > no-static-i18n-import fails on its defect` | T-7.4 |
| `packages/service-core/test/revalidation/entity-revalidation-carries-id.guard.test.ts` (whole file) | package scanner (static, reads files) | (d) `scripts/check-package-scanners.ts` rule `entity-revalidation-carries-id`, CI step `Check package scanners and seed fixtures (HOS-2808 T-7.4)` in Guards (1/2) | fixture `check-package-scanners.mutations.test.ts > entity-revalidation-carries-id fails on its defect` | T-7.4 |
| `packages/service-core/test/base/search-pagination-from-ctx.guard.test.ts` (whole file) | package scanner (static, reads files) | (d) `scripts/check-package-scanners.ts` rule `search-pagination-from-ctx`, CI step `Check package scanners and seed fixtures (HOS-2808 T-7.4)` in Guards (1/2) | fixture `check-package-scanners.mutations.test.ts > search-pagination-from-ctx fails on its defect` | T-7.4 |
| `packages/service-core/test/services/moderation/degraded-is-forwarded.guard.test.ts` (whole file) | package scanner (static, reads files) | (d) `scripts/check-package-scanners.ts` rule `degraded-is-forwarded`, CI step `Check package scanners and seed fixtures (HOS-2808 T-7.4)` in Guards (1/2) | fixture `check-package-scanners.mutations.test.ts > degraded-is-forwarded fails on its defect` | T-7.4 |
| `packages/service-core/test/services/accommodation/publish-eligibility-canonical-predicate.guard.test.ts` (whole file) | package scanner (static, reads files) | (d) `scripts/check-package-scanners.ts` rule `publish-eligibility-canonical-predicate`, CI step `Check package scanners and seed fixtures (HOS-2808 T-7.4)` in Guards (1/2) | fixture `check-package-scanners.mutations.test.ts > publish-eligibility-canonical-predicate fails on its defect` | T-7.4 |
| `packages/service-core/test/utils/write-path-existence-disclosure.guard.test.ts` (whole file) | package scanner (static, reads files) | (d) `scripts/check-package-scanners.ts` rule `write-path-existence-disclosure`, CI step `Check package scanners and seed fixtures (HOS-2808 T-7.4)` in Guards (1/2) | fixture `check-package-scanners.mutations.test.ts > write-path-existence-disclosure fails on its defect` | T-7.4 |
| `packages/service-core/test/services/billing/reconciliation/provider-cancel-sites.guard.test.ts` (whole file) | package scanner (static, reads files) | (d) `scripts/check-package-scanners.ts` rule `provider-cancel-sites`, CI step `Check package scanners and seed fixtures (HOS-2808 T-7.4)` in Guards (1/2) | fixture `check-package-scanners.mutations.test.ts > provider-cancel-sites fails on its defect` | T-7.4 |
| `packages/service-core/test/services/media/featured-media-single-implementation.guard.test.ts` (whole file) | package scanner (static, reads files) | (d) `scripts/check-package-scanners.ts` rule `featured-media-single-implementation`, CI step `Check package scanners and seed fixtures (HOS-2808 T-7.4)` in Guards (1/2) | fixture `check-package-scanners.mutations.test.ts > featured-media-single-implementation fails on its defect` | T-7.4 |
| `packages/db/test/last-swept-at-writer.guard.test.ts` (whole file) | package scanner (static, reads files) | (d) `scripts/check-package-scanners.ts` rule `last-swept-at-writer`, CI step `Check package scanners and seed fixtures (HOS-2808 T-7.4)` in Guards (1/2) | fixture `check-package-scanners.mutations.test.ts > last-swept-at-writer fails on its defect` | T-7.4 |
| `packages/db/test/migrations/business-lines-backfill.test.ts` (whole file) | package scanner (static, reads files) | (d) `scripts/check-package-scanners.ts` rule `business-lines-backfill`, CI step `Check package scanners and seed fixtures (HOS-2808 T-7.4)` in Guards (1/2) | fixture `check-package-scanners.mutations.test.ts > business-lines-backfill fails on its defect`; real: `WHEN 'BOLICHE'` changed in `0191_confused_violations.sql`: exits 1 | T-7.4 |
| `packages/db/test/models/relation-model-table-name-registration.guard.test.ts` (whole file) | package scanner (static, reads files) | (d) `scripts/check-package-scanners.ts` rule `model-table-name-registration`, CI step `Check package scanners and seed fixtures (HOS-2808 T-7.4)` in Guards (1/2) | fixture `check-package-scanners.mutations.test.ts > model-table-name-registration fails on its defect` | T-7.4 |
| `packages/db/test/location-exception-events-append-only.guard.test.ts` (whole file) | package scanner (static, reads files) | (d) `scripts/check-package-scanners.ts` rule `location-exception-events-append-only`, CI step `Check package scanners and seed fixtures (HOS-2808 T-7.4)` in Guards (1/2) | fixture `check-package-scanners.mutations.test.ts > location-exception-events-append-only fails on its defect` | T-7.4 |
| `packages/db/test/models/listing-publication-single-writer.guard.test.ts` (whole file) | package scanner (static, reads files) | (d) `scripts/check-package-scanners.ts` rule `listing-publication-single-writer`, CI step `Check package scanners and seed fixtures (HOS-2808 T-7.4)` in Guards (1/2) | fixture `check-package-scanners.mutations.test.ts > listing-publication-single-writer fails on its defect` | T-7.4 |
| `packages/db/test/db-utils-barrel-stays-schema-free.test.ts` (whole file) | package scanner (static, reads files) | (d) `scripts/check-package-scanners.ts` rule `db-utils-barrel-stays-schema-free`, CI step `Check package scanners and seed fixtures (HOS-2808 T-7.4)` in Guards (1/2) | fixture `check-package-scanners.mutations.test.ts > db-utils-barrel-stays-schema-free fails on its defect` | T-7.4 |
| `packages/db/test/migrations/hos2336-expand-only.test.ts` (whole file) | package scanner (static, reads files) | (d) `scripts/check-package-scanners.ts` rule `hos2336-expand-only`, CI step `Check package scanners and seed fixtures (HOS-2808 T-7.4)` in Guards (1/2) | fixture `check-package-scanners.mutations.test.ts > hos2336-expand-only fails on its defect` | T-7.4 |
| `packages/db/test/migrations/hos919-expand-only.test.ts` (whole file) | package scanner (static, reads files) | (d) `scripts/check-package-scanners.ts` rule `hos919-expand-only`, CI step `Check package scanners and seed fixtures (HOS-2808 T-7.4)` in Guards (1/2) | fixture `check-package-scanners.mutations.test.ts > hos919-expand-only fails on its defect` | T-7.4 |
| `packages/db/test/migrations/hos296-role-backfill.test.ts` (whole file) | package scanner (static, reads files) | (d) `scripts/check-package-scanners.ts` rule `hos296-role-backfill`, CI step `Check package scanners and seed fixtures (HOS-2808 T-7.4)` in Guards (1/2) | fixture `check-package-scanners.mutations.test.ts > hos296-role-backfill fails on its defect` | T-7.4 |
| `packages/schemas/test/common/media-asset-url.guard.test.ts` (whole file) | package scanner (static, reads files) | (d) `scripts/check-package-scanners.ts` rule `media-asset-url`, CI step `Check package scanners and seed fixtures (HOS-2808 T-7.4)` in Guards (1/2) | fixture `check-package-scanners.mutations.test.ts > media-asset-url fails on its defect`; real: `mediaAssetUrl` renamed in `common/content-media.schema.ts`: exits 1 | T-7.4 |
| `packages/schemas/test/common/safe-external-url.guard.test.ts` (whole file) | package scanner (static, reads files) | (d) `scripts/check-package-scanners.ts` rule `safe-external-url`, CI step `Check package scanners and seed fixtures (HOS-2808 T-7.4)` in Guards (1/2) | fixture `check-package-scanners.mutations.test.ts > safe-external-url fails on its defect` | T-7.4 |
| `packages/schemas/test/array-query-param-enum.guard.test.ts` (whole file) | package scanner (static, reads files) | (d) `scripts/check-package-scanners.ts` rule `array-query-param-enum`, CI step `Check package scanners and seed fixtures (HOS-2808 T-7.4)` in Guards (1/2) | fixture `check-package-scanners.mutations.test.ts > array-query-param-enum fails on its defect` | T-7.4 |
| `packages/schemas/test/entities/accommodation/nested-embed.guard.test.ts` (whole file) | package scanner (static, reads files) | (d) `scripts/check-package-scanners.ts` rule `accommodation-nested-embed`, CI step `Check package scanners and seed fixtures (HOS-2808 T-7.4)` in Guards (1/2) | fixture `check-package-scanners.mutations.test.ts > accommodation-nested-embed fails on its defect` | T-7.4 |
| `packages/test-clock/test/never-in-production.test.ts` (whole file) | package scanner (static, reads files) | (d) `scripts/check-package-scanners.ts` rule `test-clock-never-in-production`, CI step `Check package scanners and seed fixtures (HOS-2808 T-7.4)` in Guards (1/2) | fixture `check-package-scanners.mutations.test.ts > test-clock-never-in-production fails on its defect`; real: planted `apps/api/src/zz-mutation-probe.ts` importing `@repo/test-clock`: exits 1 | T-7.4 |
| `packages/billing-verticals-contract/test/testing-never-in-production.test.ts` (whole file) | package scanner (static, reads files) | (d) `scripts/check-package-scanners.ts` rule `contract-testing-never-in-production`, CI step `Check package scanners and seed fixtures (HOS-2808 T-7.4)` in Guards (1/2) | fixture `check-package-scanners.mutations.test.ts > contract-testing-never-in-production fails on its defect` | T-7.4 |
| `packages/payments/test/fake-never-in-production.test.ts` > is absent from production imports across apps and packages (the file stays: its runtime case imports the entry points) | package scanner (static, reads files) | (d) `scripts/check-package-scanners.ts` rule `payments-fake-never-in-production`, CI step `Check package scanners and seed fixtures (HOS-2808 T-7.4)` in Guards (1/2) | fixture `check-package-scanners.mutations.test.ts > payments-fake-never-in-production fails on its defect` | T-7.4 |
| `packages/payments/test/package-boundary.test.ts` (whole file) | package scanner (static, reads files) | (d) `scripts/check-package-scanners.ts` rule `payments-package-boundary`, CI step `Check package scanners and seed fixtures (HOS-2808 T-7.4)` in Guards (1/2) | fixture `check-package-scanners.mutations.test.ts > payments-package-boundary fails on its defect` | T-7.4 |
| `packages/ai-core/test/ac4-isolation-guard.test.ts` (whole file) | package scanner (static, reads files) | (d) `scripts/check-package-scanners.ts` rule `ai-core-isolation`, CI step `Check package scanners and seed fixtures (HOS-2808 T-7.4)` in Guards (1/2) | fixture `check-package-scanners.mutations.test.ts > ai-core-isolation fails on its defect` | T-7.4 |
| `packages/config/src/__tests__/env-schema-purity.guard.test.ts` (whole file) | package scanner (static, reads files) | (d) `scripts/check-package-scanners.ts` rule `env-schema-purity`, CI step `Check package scanners and seed fixtures (HOS-2808 T-7.4)` in Guards (1/2) | fixture `check-package-scanners.mutations.test.ts > env-schema-purity fails on its defect` | T-7.4 |
| `packages/notifications/test/static-guards/utm-only-through-helper.guard.test.ts` (whole file) | package scanner (static, reads files) | (d) `scripts/check-package-scanners.ts` rule `utm-only-through-helper`, CI step `Check package scanners and seed fixtures (HOS-2808 T-7.4)` in Guards (1/2) | fixture `check-package-scanners.mutations.test.ts > utm-only-through-helper fails on its defect` | T-7.4 |
| `packages/auth-ui/test/hooks/use-auth-translations.hos1720.test.ts` (whole file) | package scanner (static, reads files) | (d) `scripts/check-package-scanners.ts` rule `auth-ui-fallback-translations`, CI step `Check package scanners and seed fixtures (HOS-2808 T-7.4)` in Guards (1/2) | fixture `check-package-scanners.mutations.test.ts > auth-ui-fallback-translations fails on its defect` | T-7.4 |
| `packages/verticals/test/publication/subscribe-destination-canonical.guard.test.ts` (whole file) | package scanner (static, reads files) | (d) `scripts/check-package-scanners.ts` rule `subscribe-destination-canonical`, CI step `Check package scanners and seed fixtures (HOS-2808 T-7.4)` in Guards (1/2) | fixture `check-package-scanners.mutations.test.ts > subscribe-destination-canonical fails on its defect` | T-7.4 |
| `packages/help/test/runtime-imports.test.ts` (whole file) | package scanner (static, reads files) | (d) `scripts/check-package-scanners.ts` rule `help-runtime-imports`, CI step `Check package scanners and seed fixtures (HOS-2808 T-7.4)` in Guards (1/2) | fixture `check-package-scanners.mutations.test.ts > help-runtime-imports fails on its defect` | T-7.4 |
| `packages/i18n/test/venue-listing-amenities-i18n.test.ts` (whole file) | package scanner (static, reads files) | (d) `scripts/check-package-scanners.ts` rule `venue-listing-amenities-i18n`, CI step `Check package scanners and seed fixtures (HOS-2808 T-7.4)` in Guards (1/2) | fixture `check-package-scanners.mutations.test.ts > venue-listing-amenities-i18n fails on its defect` | T-7.4 |
| `packages/i18n/test/listing-faq-intro-copy.guard.test.ts` (whole file) | package scanner (static, reads files) | (d) `scripts/check-package-scanners.ts` rule `listing-faq-intro-copy`, CI step `Check package scanners and seed fixtures (HOS-2808 T-7.4)` in Guards (1/2) | fixture `check-package-scanners.mutations.test.ts > listing-faq-intro-copy fails on its defect` | T-7.4 |
| `packages/i18n/test/auth-footer-copyright.guard.test.ts` (whole file) | package scanner (static, reads files) | (d) `scripts/check-package-scanners.ts` rule `auth-footer-copyright`, CI step `Check package scanners and seed fixtures (HOS-2808 T-7.4)` in Guards (1/2) | fixture `check-package-scanners.mutations.test.ts > auth-footer-copyright fails on its defect` | T-7.4 |
| `packages/i18n/test/benefits-whatsapp-support-scope.test.ts` (whole file) | package scanner (static, reads files) | (d) `scripts/check-package-scanners.ts` rule `benefits-whatsapp-support-scope`, CI step `Check package scanners and seed fixtures (HOS-2808 T-7.4)` in Guards (1/2) | fixture `check-package-scanners.mutations.test.ts > benefits-whatsapp-support-scope fails on its defect` | T-7.4 |
| `packages/i18n/test/admin-signin-errors-i18n.test.ts` (whole file) | package scanner (static, reads files) | (d) `scripts/check-package-scanners.ts` rule `admin-signin-errors-i18n`, CI step `Check package scanners and seed fixtures (HOS-2808 T-7.4)` in Guards (1/2) | fixture `check-package-scanners.mutations.test.ts > admin-signin-errors-i18n fails on its defect` | T-7.4 |
| `packages/i18n/test/admin-tour-i18n.test.ts` (whole file) | package scanner (static, reads files) | (d) `scripts/check-package-scanners.ts` rule `admin-tour-i18n`, CI step `Check package scanners and seed fixtures (HOS-2808 T-7.4)` in Guards (1/2) | fixture `check-package-scanners.mutations.test.ts > admin-tour-i18n fails on its defect` | T-7.4 |
| `packages/i18n/test/admin-whats-new-i18n.test.ts` (whole file) | package scanner (static, reads files) | (d) `scripts/check-package-scanners.ts` rule `admin-whats-new-i18n`, CI step `Check package scanners and seed fixtures (HOS-2808 T-7.4)` in Guards (1/2) | fixture `check-package-scanners.mutations.test.ts > admin-whats-new-i18n fails on its defect` | T-7.4 |
| `packages/i18n/test/regional-generic-copy.guard.test.ts` (whole file) | package scanner (static, reads files) | (d) `scripts/check-package-scanners.ts` rule `regional-generic-copy`, CI step `Check package scanners and seed fixtures (HOS-2808 T-7.4)` in Guards (1/2) | fixture `check-package-scanners.mutations.test.ts > regional-generic-copy fails on its defect` | T-7.4 |
| `packages/i18n/test/locale-placeholder-markers.guard.test.ts` (whole file) | package scanner (static, reads files) | (d) `scripts/check-package-scanners.ts` rule `locale-placeholder-markers`, CI step `Check package scanners and seed fixtures (HOS-2808 T-7.4)` in Guards (1/2) | fixture `check-package-scanners.mutations.test.ts > locale-placeholder-markers fails on its defect` | T-7.4 |
| `packages/i18n/test/key-coverage.test.ts` (whole file) | package scanner (static, reads files) | (d) `scripts/check-package-scanners.ts` rule `i18n-key-coverage`, CI step `Check package scanners and seed fixtures (HOS-2808 T-7.4)` in Guards (1/2) | fixture `check-package-scanners.mutations.test.ts > i18n-key-coverage fails on its defect` | T-7.4 |
| `packages/i18n/test/venue-neutral-funnel-copy.test.ts` (whole file) | package scanner (static, reads files) | (d) `scripts/check-package-scanners.ts` rule `venue-neutral-funnel-copy`, CI step `Check package scanners and seed fixtures (HOS-2808 T-7.4)` in Guards (1/2) | fixture `check-package-scanners.mutations.test.ts > venue-neutral-funnel-copy fails on its defect` | T-7.4 |
| `packages/seed/test/data/tag-files.test.ts` (whole file) | package scanner (static, reads files) | (d) `scripts/check-package-scanners.ts` rule `seed-tag-files`, CI step `Check package scanners and seed fixtures (HOS-2808 T-7.4)` in Guards (1/2) | fixture `check-package-scanners.mutations.test.ts > seed-tag-files fails on its defect` | T-7.4 |
| `packages/seed/test/sponsorship-seeds.test.ts` (whole file) | package scanner (static, reads files) | (d) `scripts/check-package-scanners.ts` rule `seed-sponsorship`, CI step `Check package scanners and seed fixtures (HOS-2808 T-7.4)` in Guards (1/2) | fixture `check-package-scanners.mutations.test.ts > seed-sponsorship fails on its defect` | T-7.4 |
| `packages/seed/test/destination-content-faqs.test.ts` (whole file) | package scanner (static, reads files) | (d) `scripts/check-package-scanners.ts` rule `seed-destination-content-faqs`, CI step `Check package scanners and seed fixtures (HOS-2808 T-7.4)` in Guards (1/2) | fixture `check-package-scanners.mutations.test.ts > seed-destination-content-faqs fails on its defect` | T-7.4 |
| `packages/seed/test/destination-coordinates.test.ts` (whole file) | package scanner (static, reads files) | (d) `scripts/check-package-scanners.ts` rule `seed-destination-coordinates`, CI step `Check package scanners and seed fixtures (HOS-2808 T-7.4)` in Guards (1/2) | fixture `check-package-scanners.mutations.test.ts > seed-destination-coordinates fails on its defect`; real: San Justo long `-58.4353` → `-58.55`: exits 1 | T-7.4 |
| `packages/seed/test/listing-fixtures-publication-status.test.ts` (whole file) | package scanner (static, reads files) | (d) `scripts/check-package-scanners.ts` rule `seed-listing-fixtures-publication-status`, CI step `Check package scanners and seed fixtures (HOS-2808 T-7.4)` in Guards (1/2) | fixture `check-package-scanners.mutations.test.ts > seed-listing-fixtures-publication-status fails on its defect` | T-7.4 |
| `packages/seed/test/example-user-slug-ascii.test.ts` (whole file) | package scanner (static, reads files) | (d) `scripts/check-package-scanners.ts` rule `seed-example-user-slug-ascii`, CI step `Check package scanners and seed fixtures (HOS-2808 T-7.4)` in Guards (1/2) | fixture `check-package-scanners.mutations.test.ts > seed-example-user-slug-ascii fails on its defect` | T-7.4 |
| `packages/seed/test/example/no-phone-in-public-text.test.ts` (whole file) | package scanner (static, reads files) | (d) `scripts/check-package-scanners.ts` rule `seed-no-phone-in-public-text`, CI step `Check package scanners and seed fixtures (HOS-2808 T-7.4)` in Guards (1/2) | fixture `check-package-scanners.mutations.test.ts > seed-no-phone-in-public-text fails on its defect` | T-7.4 |
| `packages/seed/test/venue-allergen-features.test.ts` (whole file) | package scanner (static, reads files) | (d) `scripts/check-package-scanners.ts` rule `seed-venue-allergen-features`, CI step `Check package scanners and seed fixtures (HOS-2808 T-7.4)` in Guards (1/2) | fixture `check-package-scanners.mutations.test.ts > seed-venue-allergen-features fails on its defect` | T-7.4 |
| `packages/seed/test/venue-cuisine-features.test.ts` (whole file) | package scanner (static, reads files) | (d) `scripts/check-package-scanners.ts` rule `seed-venue-cuisine-features`, CI step `Check package scanners and seed fixtures (HOS-2808 T-7.4)` in Guards (1/2) | fixture `check-package-scanners.mutations.test.ts > seed-venue-cuisine-features fails on its defect` | T-7.4 |
| `packages/seed/test/venue-night-catalog-items.test.ts` (whole file) | package scanner (static, reads files) | (d) `scripts/check-package-scanners.ts` rule `seed-venue-night-catalog-items`, CI step `Check package scanners and seed fixtures (HOS-2808 T-7.4)` in Guards (1/2) | fixture `check-package-scanners.mutations.test.ts > seed-venue-night-catalog-items fails on its defect` | T-7.4 |
| `packages/seed/test/laura-vega-editorial-bio.test.ts` (whole file) | package scanner (static, reads files) | (d) `scripts/check-package-scanners.ts` rule `seed-laura-vega-editorial-bio`, CI step `Check package scanners and seed fixtures (HOS-2808 T-7.4)` in Guards (1/2) | fixture `check-package-scanners.mutations.test.ts > seed-laura-vega-editorial-bio fails on its defect` | T-7.4 |
| `packages/seed/test/data-migrations/real-directory-identity.guard.test.ts` (whole file) | package scanner (static, reads files) | (d) `scripts/check-package-scanners.ts` rule `seed-data-migrations-identity`, CI step `Check package scanners and seed fixtures (HOS-2808 T-7.4)` in Guards (1/2) | fixture `check-package-scanners.mutations.test.ts > seed-data-migrations-identity fails on its defect` | T-7.4 |
| `packages/seed/test/first-time-setup-doc.test.ts` (whole file) | package scanner (static, reads files) | (d) `scripts/check-package-scanners.ts` rule `seed-first-time-setup-doc`, CI step `Check package scanners and seed fixtures (HOS-2808 T-7.4)` in Guards (1/2) | fixture `check-package-scanners.mutations.test.ts > seed-first-time-setup-doc fails on its defect` | T-7.4 |
| `packages/seed/test/required/pointsOfInterest.orchestration.test.ts` (whole file) | package scanner (static, reads files) | (d) `scripts/check-package-scanners.ts` rule `seed-poi-orchestration`, CI step `Check package scanners and seed fixtures (HOS-2808 T-7.4)` in Guards (1/2) | fixture `check-package-scanners.mutations.test.ts > seed-poi-orchestration fails on its defect` | T-7.4 |
| `packages/seed/test/poi-tourism-weights.test.ts` (whole file) | package scanner (static, reads files) | (d) `scripts/check-package-scanners.ts` rule `seed-poi-tourism-weights`, CI step `Check package scanners and seed fixtures (HOS-2808 T-7.4)` in Guards (1/2) | fixture `check-package-scanners.mutations.test.ts > seed-poi-tourism-weights fails on its defect` | T-7.4 |
| `packages/feedback/test/integration/admin-integration.test.ts` (whole file) | package scanner (static, reads files) | (d) `scripts/check-package-scanners.ts` rule `feedback-admin-integration`, CI step `Check package scanners and seed fixtures (HOS-2808 T-7.4)` in Guards (1/2) | fixture `check-package-scanners.mutations.test.ts > feedback-admin-integration fails on its defect` | T-7.4 |
| `packages/feedback/test/integration/api-integration.test.ts` (whole file) | package scanner (static, reads files) | (d) `scripts/check-package-scanners.ts` rule `feedback-api-integration`, CI step `Check package scanners and seed fixtures (HOS-2808 T-7.4)` in Guards (1/2) | fixture `check-package-scanners.mutations.test.ts > feedback-api-integration fails on its defect` | T-7.4 |
| `packages/feedback/test/integration/web-integration.test.ts` (whole file) | package scanner (static, reads files) | (d) `scripts/check-package-scanners.ts` rule `feedback-web-integration`, CI step `Check package scanners and seed fixtures (HOS-2808 T-7.4)` in Guards (1/2) | fixture `check-package-scanners.mutations.test.ts > feedback-web-integration fails on its defect`; real: `noindex` removed from the feedback page: exits 1 | T-7.4 |
| `packages/i18n/test/validation-key-sync.test.ts` (whole file) | package scanner (static, reads files) | (d) `scripts/extract-zod-keys.ts --verify`, CI step `Verify i18n key sync (GAP-010)` in Guards (2/2). Its floor is restored in the script: `--verify` fails when the static scan finds no file under `packages/schemas/src` or the inventory holds fewer than 100 keys (`scripts/__tests__/extract-zod-keys-floor.test.ts`) | real: `qrCode.description.max` removed from `en/validation.json`: `--verify` exits 1; real: the schemas glob broken to `packages/schemaz/src/**/*.ts`: `--verify` exits 1 on both floors (80 keys left) | T-7.4 |
| `packages/feedback/test/integration/web-integration.test.ts` > Web app — BaseLayout has FeedbackFAB (deferred), Web app — FeedbackIslandWrapper component (deferred) | package scanner (static, reads files) | (b) `describe.skipIf` on `FEEDBACK_FAB_REMOUNTED` / `FEEDBACK_ISLAND_WRAPPER_ENABLED`, which no CI job sets | n/a (b) | T-7.4 |
| `apps/web/test/pages/cacheable-pages-are-session-blind.guard.test.ts` (whole file) | web source contract | (d) `scripts/check-web-cache-contract.ts` rules `cacheable-pages-are-session-blind`, `server-components-are-session-blind`, CI step `Check the apps/web cache contract (HOS-2808 T-7.3)` in Guards (1/2) | fixture `check-web-cache-contract.test.ts > cacheable-pages-are-session-blind fails on its defect`; real: `const __mut = Astro.locals.user;` in `[lang]/contacto/index.astro`: exits 1 | T-7.3 |
| `apps/web/test/pages/photo-editor-pages-are-session-blind.guard.test.ts` (whole file) | web source contract | (d) `scripts/check-web-cache-contract.ts` rule `photo-editor-pages-are-session-blind`, CI step `Check the apps/web cache contract (HOS-2808 T-7.3)` in Guards (1/2) | fixture `check-web-cache-contract.test.ts > photo-editor-pages-are-session-blind fails on its defect` | T-7.3 |
| `apps/web/test/pages/venue-whatsapp-session-blind.test.ts` (whole file) | web source contract | (d) `scripts/check-web-cache-contract.ts` rule `venue-whatsapp-session-blind`, CI step `Check the apps/web cache contract (HOS-2808 T-7.3)` in Guards (1/2) | fixture `check-web-cache-contract.test.ts > venue-whatsapp-session-blind fails on its defect` | T-7.3 |
| `apps/web/test/static-guards/cache-class-matches-tag.test.ts` (whole file) | web source contract | (d) `scripts/check-web-cache-contract.ts` rule `cache-class-matches-tag`, CI step `Check the apps/web cache contract (HOS-2808 T-7.3)` in Guards (1/2) | fixture `check-web-cache-contract.test.ts > cache-class-matches-tag fails on its defect`; real: `cacheClass: 'static'` → `'detail'` in `[lang]/contacto/index.astro`: exits 1 | T-7.3 |
| `apps/web/test/static-guards/retired-account-primitives.guard.test.ts` (whole file) | web source contract | (d) `scripts/check-web-retired-surfaces.ts` rule `retired-account-primitives`, CI step `Check the apps/web retired surfaces (HOS-2808 T-7.3)` in Guards (1/2) | fixture `check-web-retired-surfaces.test.ts > retired-account-primitives fails on its defect` | T-7.3 |
| `apps/web/test/static-guards/no-legacy-listing-media-section.test.ts` (whole file) | web source contract | (d) `scripts/check-web-retired-surfaces.ts` rule `no-legacy-listing-media-section`, CI step `Check the apps/web retired surfaces (HOS-2808 T-7.3)` in Guards (1/2) | fixture `check-web-retired-surfaces.test.ts > no-legacy-listing-media-section fails on its defect` | T-7.3 |
| `apps/web/test/static-guards/no-legacy-mobile-menu-triggers.guard.test.ts` (whole file) | web source contract | (d) `scripts/check-web-retired-surfaces.ts` rule `no-legacy-mobile-menu-triggers`, CI step `Check the apps/web retired surfaces (HOS-2808 T-7.3)` in Guards (1/2) | fixture `check-web-retired-surfaces.test.ts > no-legacy-mobile-menu-triggers fails on its defect`; real: a `data-mobile-toggle` literal in `lib/load-glightbox.ts`: exits 1 | T-7.3 |
| `apps/web/test/static-guards/no-links-to-superseded-publish-urls.guard.test.ts` (whole file) | web source contract | (d) `scripts/check-web-retired-surfaces.ts` rule `no-links-to-superseded-publish-urls`, CI step `Check the apps/web retired surfaces (HOS-2808 T-7.3)` in Guards (1/2) | fixture `check-web-retired-surfaces.test.ts > no-links-to-superseded-publish-urls fails on its defect`; real: a `/es/publicar/nueva/` literal in `lib/load-glightbox.ts`: exits 1 | T-7.3 |
| `apps/web/test/static-guards/removed-old-billing-urls.guard.test.ts` (whole file) | web source contract | (d) `scripts/check-web-retired-surfaces.ts` rule `removed-old-billing-urls`, CI step `Check the apps/web retired surfaces (HOS-2808 T-7.3)` in Guards (1/2) | fixture `check-web-retired-surfaces.test.ts > removed-old-billing-urls fails on its defect`; real: a `/es/planes/aliados/` literal in `lib/load-glightbox.ts`: exits 1 | T-7.3 |
| `apps/web/test/static-guards/retired-pricing-urls.guard.test.ts` (whole file) | web source contract | (d) `scripts/check-web-retired-surfaces.ts` rule `retired-pricing-urls`, CI step `Check the apps/web retired surfaces (HOS-2808 T-7.3)` in Guards (1/2) | fixture `check-web-retired-surfaces.test.ts > retired-pricing-urls fails on its defect` | T-7.3 |
| `apps/web/test/static-guards/web-imports-web-tokens.test.ts` (whole file) | web source contract | (d) `scripts/check-web-css.ts` rule `web-imports-web-tokens`, CI step `Check the apps/web CSS rules (HOS-2808 T-7.3)` in Guards (1/2) | fixture `check-web-css.test.ts > web-imports-web-tokens fails on its defect`; real: `tokens.web.css` → `tokens.css` in `styles/global.css`: exits 1 | T-7.3 |
| `apps/web/test/static-guards/stat-grid-even-columns.test.ts` (whole file) | web source contract | (d) `scripts/check-web-css.ts` rule `stat-grid-even-columns`, CI step `Check the apps/web CSS rules (HOS-2808 T-7.3)` in Guards (1/2) | fixture `check-web-css.test.ts > stat-grid-even-columns fails on its defect` | T-7.3 |
| `apps/web/test/components/account/ui/TextLink.css-order.guard.test.ts` (whole file) | web source contract | (d) `scripts/check-web-css.ts` rule `textlink-css-order`, CI step `Check the apps/web CSS rules (HOS-2808 T-7.3)` in Guards (1/2) | fixture `check-web-css.test.ts > textlink-css-order fails on its defect` | T-7.3 |
| `apps/web/test/static-guards/dialog-centering-margin.test.ts` (whole file) | web source contract | (d) `scripts/check-web-css.ts` rule `dialog-centering-margin`, CI step `Check the apps/web CSS rules (HOS-2808 T-7.3)` in Guards (1/2) | fixture `check-web-css.test.ts > dialog-centering-margin fails on its defect` | T-7.3 |
| `apps/web/test/static-guards/dialog-panel-padding.test.ts` (whole file) | web source contract | (d) `scripts/check-web-css.ts` rule `dialog-panel-padding`, CI step `Check the apps/web CSS rules (HOS-2808 T-7.3)` in Guards (1/2) | fixture `check-web-css.test.ts > dialog-panel-padding fails on its defect` | T-7.3 |
| `apps/web/test/static-guards/lazy-vendor-css.test.ts` (whole file) | web source contract | (d) `scripts/check-web-css.ts` rule `lazy-vendor-css`, CI step `Check the apps/web CSS rules (HOS-2808 T-7.3)` in Guards (1/2) | fixture `check-web-css.test.ts > lazy-vendor-css fails on its defect`; real: a bare glightbox CSS import in `lib/load-glightbox.ts`: exits 1 | T-7.3 |
| `apps/web/test/pages/listing-action-bar-presence.guard.test.ts` (whole file) | web source contract | (d) `scripts/check-web-listing-composition.ts` rule `listing-action-bar-presence`, CI step `Check the apps/web listing composition (HOS-2808 T-7.3)` in Guards (1/2) | fixture `check-web-listing-composition.test.ts > listing-action-bar-presence fails on its defect` | T-7.3 |
| `apps/web/test/static-guards/listing-whatsapp-brand-mark.test.ts` (whole file) | web source contract | (d) `scripts/check-web-listing-composition.ts` rule `listing-whatsapp-brand-mark`, CI step `Check the apps/web listing composition (HOS-2808 T-7.3)` in Guards (1/2) | fixture `check-web-listing-composition.test.ts > listing-whatsapp-brand-mark fails on its defect` | T-7.3 |
| `apps/web/test/pages/accommodation-listing-catalog-via-helper.guard.test.ts` (whole file) | web source contract | (d) `scripts/check-web-listing-composition.ts` rule `accommodation-listing-catalog-via-helper`, CI step `Check the apps/web listing composition (HOS-2808 T-7.3)` in Guards (1/2) | fixture `check-web-listing-composition.test.ts > accommodation-listing-catalog-via-helper fails on its defect`; real: `amenitiesApi.list` in `[lang]/alojamientos/[slug].astro`: exits 1 | T-7.3 |
| `apps/web/test/static-guards/listing-detail-shared-components.guard.test.ts` (whole file) | web source contract | (d) `scripts/check-web-listing-composition.ts` rule `listing-detail-shared-components`, CI step `Check the apps/web listing composition (HOS-2808 T-7.3)` in Guards (1/2) | fixture `check-web-listing-composition.test.ts > listing-detail-shared-components fails on its defect` | T-7.3 |
| `apps/web/test/static-guards/listing-detail-no-glyph-icons.guard.test.ts` (whole file) | web source contract | (d) `scripts/check-web-listing-composition.ts` rule `listing-detail-no-glyph-icons`, CI step `Check the apps/web listing composition (HOS-2808 T-7.3)` in Guards (1/2) | fixture `check-web-listing-composition.test.ts > listing-detail-no-glyph-icons fails on its defect`; real: a `★` in `components/venue/OpeningHoursSection.astro`: exits 1 | T-7.3 |
| `apps/web/test/components/account/user-reviews-listing-gone.i18n.test.ts` (whole file) | web source contract | (d) `scripts/check-web-i18n-usage.ts` rule `user-reviews-listing-gone-i18n`, CI step `Check the apps/web i18n usage (HOS-2808 T-7.3)` in Guards (1/2) | fixture `check-web-i18n-usage.test.ts > user-reviews-listing-gone-i18n fails on its defect` | T-7.3 |
| `apps/web/test/components/host/editor/location-pin-not-set.i18n.test.ts` (whole file) | web source contract | (d) `scripts/check-web-i18n-usage.ts` rule `location-pin-not-set-i18n`, CI step `Check the apps/web i18n usage (HOS-2808 T-7.3)` in Guards (1/2) | fixture `check-web-i18n-usage.test.ts > location-pin-not-set-i18n fails on its defect`; real: blank `pinNotSet` in `en/host.json`: exits 1 | T-7.3 |
| `apps/web/test/pages/eventos-nuevo-no-access.i18n.test.ts` (whole file) | web source contract | (d) `scripts/check-web-i18n-usage.ts` rule `eventos-nuevo-no-access-i18n`, CI step `Check the apps/web i18n usage (HOS-2808 T-7.3)` in Guards (1/2) | fixture `check-web-i18n-usage.test.ts > eventos-nuevo-no-access-i18n fails on its defect` | T-7.3 |
| `apps/web/test/lib/i18n/authors-namespace.test.ts` (whole file) | web source contract | (d) `scripts/check-web-i18n-usage.ts` rule `authors-namespace`, CI step `Check the apps/web i18n usage (HOS-2808 T-7.3)` in Guards (1/2) | fixture `check-web-i18n-usage.test.ts > authors-namespace fails on its defect`; real: an unread key in `es/authors.json`: exits 1 | T-7.3 |
