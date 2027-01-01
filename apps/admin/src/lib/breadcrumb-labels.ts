/**
 * The two fallback dictionaries `Breadcrumbs` consults after the menu label
 * index (HOS-4241): route patterns for detail pages and trailing-segment
 * labels for suffix pages. No full-path prefixes live here any more — the
 * menu index is the source of those names, and a rename in the menu changes
 * the breadcrumbs by itself (AC-F6-6.3).
 */

/**
 * Route `fullPath` pattern → i18n key for breadcrumb paths whose last segment
 * is a dynamic id.
 *
 * Keys are route patterns, not concrete pathnames: a `$name` segment accepts
 * any value (e.g. `/clientes/suscripciones/<uuid>` resolves through
 * `/clientes/suscripciones/$subscriptionId` to show «Suscripción» instead of
 * the raw uuid). Consulted after the menu index and before the
 * trailing-segment dictionary.
 */
export const breadcrumbRoutePatternLabels: Readonly<Record<string, string>> = {
    // Literal entries go before `$id`, which would also match them.
    '/clientes/acuerdos': 'admin-menu.billing.agreements',
    '/clientes/acuerdos/nuevo': 'admin-billing.agreements.list.newAgreement',
    '/clientes/acuerdos/ajustes': 'admin-menu.billing.agreementSettings',
    '/clientes/acuerdos/$agreementId': 'admin-billing.agreements.detail.title',
    '/clientes/propuestas/ajustes': 'admin-menu.billing.proposalSettings',
    '/clientes/propuestas/$id': 'admin-menu.billing.proposal',
    '/clientes/suscripciones/$subscriptionId': 'admin-menu.billing.subscription'
};

/**
 * Trailing-segment labels appended after an entity ID in breadcrumbs, used
 * for nested routes like `/catalogo/alojamientos/<id>/amenities`. The breadcrumb
 * resolves the entity portion separately via `entityContext`, then maps the
 * trailing segment through this dictionary. The keys are the literal suffix
 * segments of real routes.
 */
export const breadcrumbSegmentLabels: Readonly<Record<string, string>> = {
    dashboard: 'admin-nav.topbar.admin',
    edit: 'admin-menu.accommodations.edit',
    new: 'admin-menu.accommodations.add',
    amenities: 'admin-menu.accommodations.amenities',
    departures: 'admin-tabs.departures',
    features: 'admin-menu.accommodations.features',
    faqs: 'admin-tabs.faqs',
    gallery: 'admin-menu.accommodations.gallery',
    occupancy: 'admin-tabs.occupancy',
    pricing: 'admin-menu.accommodations.pricing',
    reviews: 'admin-menu.accommodations.reviews',
    seo: 'admin-tabs.seo',
    sponsorship: 'admin-tabs.sponsorship',
    contact: 'admin-tabs.contact',
    categories: 'admin-tabs.categories',
    destinations: 'admin-tabs.destinations',
    events: 'admin-tabs.events',
    marketing: 'admin-pages.marketing.title',
    runs: 'admin-pages.marketing.newsletter.schedules.runs',
    'change-password': 'admin-pages.me.changePassword.title',
    'cambiar-clave': 'admin-pages.me.changePassword.title',
    'feature-flags': 'admin-menu.platform.featureFlags',
    permissions: 'admin-menu.access.permissions',
    cancellation: 'admin-menu.billing.subscriptionCancellation',
    revocation: 'admin-menu.billing.subscriptionRevocation',
    pause: 'admin-menu.billing.subscriptionPause',
    'plan-change': 'admin-menu.billing.subscriptionPlanChange',
    courtesy: 'admin-menu.billing.subscriptionCourtesy',
    refunds: 'admin-menu.billing.subscriptionRefunds'
};
