/**
 * Admin-only i18n configuration for the Hospeda platform.
 *
 * This module contains ONLY the admin-* namespace imports. It is kept separate
 * from `config.shared.ts` so that the `@repo/i18n/web` subpath export can
 * exclude it entirely from the web client bundle via static import analysis.
 *
 * This module is composed into the full catalog by `config.ts` only.
 * It must NEVER be imported by web-facing code.
 */

import type { Locale } from './config.shared';
import { flattenObject } from './config.shared';

// ---------------------------------------------------------------------------
// Admin namespaces
// ---------------------------------------------------------------------------
export const adminNamespaces = [
    'admin-ai',
    'admin-auth',
    'admin-billing',
    'admin-newsletter',
    'admin-nav',
    'admin-dashboard',
    'admin-menu',
    'admin-pages',
    // Redirectable QR codes manager (HOS-981). Admin-only: 3.3 KB per locale of
    // panel copy that no web visitor ever renders.
    'admin-qr-codes',
    'admin-tables',
    'admin-common',
    // Direct emails module (HOS-2685). Admin-only.
    'admin-direct-email',
    // Commercial proposal builder and management (HOS-3250). Admin-only.
    'admin-commercial-proposals',
    // Outbound integrations section (HOS-2780). Admin-only.
    'admin-integrations',
    'admin-entities',
    'admin-filters',
    'admin-tabs',
    // What's New / Release Notes (admin panel only, SPEC-175)
    'admin-whats-new'
] as const;

export type AdminNamespace = (typeof adminNamespaces)[number];

// ---------------------------------------------------------------------------
// Spanish — admin namespaces only
// ---------------------------------------------------------------------------
import adminAiEs from './locales/es/admin-ai.json';
import adminAuthEs from './locales/es/admin-auth.json';
import adminBillingEs from './locales/es/admin-billing.json';
import adminCommercialProposalsEs from './locales/es/admin-commercial-proposals.json';
import adminCommonEs from './locales/es/admin-common.json';
import adminDashboardEs from './locales/es/admin-dashboard.json';
import adminDirectEmailEs from './locales/es/admin-direct-email.json';
import adminEntitiesEs from './locales/es/admin-entities.json';
import adminFiltersEs from './locales/es/admin-filters.json';
import adminIntegrationsEs from './locales/es/admin-integrations.json';
import adminMenuEs from './locales/es/admin-menu.json';
import adminNavEs from './locales/es/admin-nav.json';
import adminNewsletterEs from './locales/es/admin-newsletter.json';
import adminPagesEs from './locales/es/admin-pages.json';
import adminQrCodesEs from './locales/es/admin-qr-codes.json';
import adminTablesEs from './locales/es/admin-tables.json';
import adminTabsEs from './locales/es/admin-tabs.json';
import adminWhatsNewEs from './locales/es/admin-whats-new.json';

// ---------------------------------------------------------------------------
// Raw admin translations (admin-* namespaces only)
// ---------------------------------------------------------------------------

const rawAdminTranslations = {
    es: {
        'admin-ai': adminAiEs,
        'admin-auth': adminAuthEs,
        'admin-billing': adminBillingEs,
        'admin-newsletter': adminNewsletterEs,
        'admin-nav': adminNavEs,
        'admin-dashboard': adminDashboardEs,
        'admin-direct-email': adminDirectEmailEs,
        'admin-commercial-proposals': adminCommercialProposalsEs,
        'admin-menu': adminMenuEs,
        'admin-pages': adminPagesEs,
        'admin-qr-codes': adminQrCodesEs,
        'admin-tables': adminTablesEs,
        'admin-common': adminCommonEs,
        'admin-entities': adminEntitiesEs,
        'admin-filters': adminFiltersEs,
        'admin-integrations': adminIntegrationsEs,
        'admin-tabs': adminTabsEs,
        'admin-whats-new': adminWhatsNewEs
    },
    en: {},
    pt: {}
} as const;

// Flatten all admin translations for easier access
const adminTranslationsFlat: Record<string, Record<string, string>> = {};
for (const locale in rawAdminTranslations) {
    adminTranslationsFlat[locale] = flattenObject(
        rawAdminTranslations[locale as keyof typeof rawAdminTranslations]
    );
}

/**
 * Flattened translations for all admin-* namespaces.
 * Composed into the full catalog by `config.ts`.
 *
 * Structure: `{ [locale]: { "admin-namespace.key": "value" } }`
 */
export const adminTrans = adminTranslationsFlat as Record<Locale, Record<string, string>>;
