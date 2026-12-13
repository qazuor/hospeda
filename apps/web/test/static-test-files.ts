/**
 * @file static-test-files.ts
 * @description The test files of this app's `static` vitest project (HOS-2799 T-7.6).
 *
 * The `static` project runs tests that read source files and assert a rule, in `node`,
 * with NO setupFiles and no globalSetup: they pay neither `test/setup.ts` (jest-dom,
 * `auth-client`, nanostores) nor the i18n catalog serialisation.
 *
 * `vitest.config.ts` resolves the exact file list with `resolveStaticTestFiles`
 * (`vitest.shared.config.ts`). `unit-node` excludes that list, so a file runs in exactly
 * one project. Files in `test/dom-test-files.ts` are never static.
 *
 * A NEW file matching {@link STATIC_TEST_PATTERNS} lands in `static` by default. If it
 * needs the setup (a jest-dom matcher, the lazy i18n catalog, a stubbed `window`), it
 * fails there; add it to {@link STATIC_KEEP_IN_MAIN} with the reason.
 *
 * Paths are relative to the app root. A stale entry in either list throws when the
 * config loads.
 */

/** Globs whose matches run in the `static` project. */
export const STATIC_TEST_PATTERNS: readonly string[] = [
    'test/static-guards/**/*.test.ts',
    'test/**/*.guard.test.ts'
];

/**
 * Source-reading tests outside {@link STATIC_TEST_PATTERNS} that run in `static`.
 *
 * HOS-2799 T-7.6 criterion: the file reads a file from disk, imports something beyond
 * `node:*` and `vitest` (a constant, a helper from `src`, `@repo/*` or `typescript`),
 * renders nothing, mocks nothing, and passes in `static`. Source scans that import only
 * `node:*` are NOT listed: T-7.3 ports them to `scripts/check-web-*.ts`.
 */
export const STATIC_EXTRA_FILES: readonly string[] = [
    'integrations/csp-soft-nav-hashes/test/union-build-checks.test.ts',
    'src/lib/__tests__/csp-astro-runtime-hashes.test.ts',
    'src/lib/__tests__/csp-middleware.test.ts',
    'src/lib/__tests__/entitlement-label-coverage.test.ts',
    'src/lib/__tests__/inline-fallback-veracity.test.ts',
    'src/lib/accommodation-listing-filters/__tests__/parse-listing-filters.test.ts',
    'test/components/OpeningHoursSection.test.ts',
    'test/components/SocialLinks.test.ts',
    'test/components/accommodation/ListingPriceAlert.no-price.test.ts',
    'test/components/accommodation/QuickFacts.test.ts',
    'test/components/accommodation/ReviewPreview.avatar.test.ts',
    'test/components/accommodation/WhatsAppContact.test.ts',
    'test/components/account/DiscoveryDoorHub.test.ts',
    'test/components/billing/PlanComparisonTable.test.ts',
    'test/components/billing/PricingCardsGrid.subscribe-button.test.ts',
    'test/components/billing/plan-comparison-catalog-rows.test.ts',
    'test/components/billing/plan-description-upcoming-parity.test.ts',
    'test/components/destination/DestinationFaqAccordion.test.ts',
    'test/components/experience/ListingPriceCard.test.ts',
    'test/components/host/PropertyCard.test.ts',
    'test/components/host/host-trades/ReviewReplyForm.bounds.test.ts',
    'test/components/listing/ClampedText.test.ts',
    'test/components/listing/ListingPill.details.source.test.ts',
    'test/components/listing/SupportEditNotice.test.ts',
    'test/components/listing/editor/listing-section-payload.test.ts',
    'test/components/sections/hero-avatar.test.ts',
    'test/components/seo/OrganizationJsonLd.test.ts',
    'test/components/shared/cards/audit-cards.test.ts',
    'test/components/shared/ui/AccommodationTypeBadge.test.ts',
    'test/components/venue/VenueCard.test.ts',
    'test/components/venue/VenueEvents.ticket.test.ts',
    'test/components/venue/VenueFilterOptionsDegradation.test.ts',
    'test/components/venue/venue-price-card-phone-click.test.ts',
    'test/layouts/BaseLayout.ssr-guard.test.ts',
    'test/layouts/account-layout-ai-assistants-nav.test.ts',
    'test/layouts/account-layout-discovery-doors.test.ts',
    'test/layouts/account-layout-owner-nav.test.ts',
    'test/layouts/account-layout-provider-nav.test.ts',
    'test/layouts/account-layout-whats-new.test.ts',
    'test/layouts/account-shell.test.ts',
    'test/layouts/audit-chrome.test.ts',
    'test/layouts/i18n-client-data-coverage.test.ts',
    'test/layouts/icon-sprite-client-data-coverage.test.ts',
    'test/layouts/marketing-layout-breadcrumbs.test.ts',
    'test/layouts/theme-color.test.ts',
    'test/lib/account-nav-tabs.test.ts',
    'test/lib/account-not-found.test.ts',
    'test/lib/account/card-regressions.test.ts',
    'test/lib/account/publisher-affordances.test.ts',
    'test/lib/api/faqs-in-page-language.test.ts',
    'test/lib/billing/audience-card-content.test.ts',
    'test/lib/billing/dashboard-plan-stat.test.ts',
    'test/lib/catalog-attribute-badges.test.ts',
    'test/lib/catalog-categories.test.ts',
    'test/lib/catalog-retired-slugs.test.ts',
    'test/lib/collection-entity-types.test.ts',
    'test/lib/conversation-bubble-side.test.ts',
    'test/lib/editor/accommodation-editor-sections.test.ts',
    'test/lib/editor/accommodation-section-locks.test.ts',
    'test/lib/editor/listing-section-presentation.test.ts',
    'test/lib/experience/type-labels.test.ts',
    'test/lib/features-content.test.ts',
    'test/lib/hos2059-catalog-visibility.test.ts',
    'test/lib/landline-public-contact.hos2042.test.ts',
    'test/lib/listing-contact/listing-contact-block.test.ts',
    'test/lib/listing-slug-refresh.test.ts',
    'test/lib/noindex-hosts.test.ts',
    'test/lib/owner-inbox-gate.test.ts',
    'test/lib/pricing-page-paths.test.ts',
    'test/lib/seo/author-indexable.test.ts',
    'test/lib/seo/entity-public-urls.test.ts',
    'test/lib/seo/faq-jsonld-sections.test.ts',
    'test/lib/seo/profile-page-json-ld.test.ts',
    'test/lib/seo/tourist-attraction-jsonld.test.ts',
    'test/pages/accommodation-detail-render-rule.test.ts',
    'test/pages/accommodation-detail-section-anchors.test.ts',
    'test/pages/account-dashboards-closure.test.ts',
    'test/pages/alojamientos-facet-seo.test.ts',
    'test/pages/alojamientos-multiselect-wiring.test.ts',
    'test/pages/alojamientos-type-chips-active.test.ts',
    'test/pages/author-pagination-routes.test.ts',
    'test/pages/comer-y-salir-rubro.test.ts',
    'test/pages/contacto-social-links.test.ts',
    'test/pages/contacto-whatsapp-degradation.test.ts',
    'test/pages/directorio-proveedores-detail.test.ts',
    'test/pages/editor-routes.test.ts',
    'test/pages/editor-save-signal.test.ts',
    'test/pages/eventos-category-chips-active.test.ts',
    'test/pages/eventos-detail-byline.test.ts',
    'test/pages/eventos-facet-seo.test.ts',
    'test/pages/eventos-multiselect-wiring.test.ts',
    'test/pages/experience-contact-block.test.ts',
    'test/pages/experiencias-index-catalog-filters.test.ts',
    'test/pages/funcionalidades/index.test.ts',
    'test/pages/go-short-link.test.ts',
    'test/pages/guest-messages-token-receipt.test.ts',
    'test/pages/help-pages.test.ts',
    'test/pages/home-food-events-tile.test.ts',
    'test/pages/icon-sprite-endpoint.test.ts',
    'test/pages/listing-audit.test.ts',
    'test/pages/listing-editor-routes.test.ts',
    'test/pages/mi-cuenta-comercio-nuevo.astro.test.ts',
    'test/pages/mi-cuenta-index.astro.test.ts',
    'test/pages/mi-cuenta-ofertas-exclusivas.astro.test.ts',
    'test/pages/mi-cuenta-partner.astro.test.ts',
    'test/pages/mi-cuenta-pr5-kit-pages.test.ts',
    'test/pages/owner-commercial-copy.test.ts',
    'test/pages/partners-directory-removed.test.ts',
    'test/pages/plans-index.test.ts',
    'test/pages/presentacion-experiencias-contact-copy.test.ts',
    'test/pages/privacy-ai-assistants-section.test.ts',
    'test/pages/publicaciones-category-chips-active.test.ts',
    'test/pages/publicaciones-facet-seo.test.ts',
    'test/pages/publicaciones-multiselect-wiring.test.ts',
    'test/pages/registrar-uso-page.test.ts',
    'test/pages/suscriptores/planes-index.test.ts',
    'test/seo/regional-locale-signals.test.ts'
];

/** Files matched by {@link STATIC_TEST_PATTERNS} that need the main project's setup. */
export const STATIC_KEEP_IN_MAIN: readonly string[] = [];
