/**
 * Locales and web namespaces: the plain lists, with no translation text.
 *
 * They live apart from `config.shared.ts` because that module imports every web
 * catalogue. A bundler keeps a whole module once one of its values is used, so a
 * browser script that needed only the list of locales downloaded the texts of the
 * three languages. This module must never import a catalogue, not even through
 * another module.
 */

export const defaultLocale = 'es' as const;

/** BCP 47 locale tag used for Intl formatting (dates, numbers, currency). */
export const defaultIntlLocale = 'es-AR' as const;

export const locales = ['es', 'en', 'pt'] as const;

export type Locale = (typeof locales)[number];

/**
 * Web/shared translation namespaces — excludes all admin-* namespaces.
 * These are the only namespaces shipped to web visitors.
 */
export const webNamespaces = [
    'common',
    'nav',
    'footer',
    'accommodations',
    'accommodation-units',
    'auth',
    'auth-ui',
    'billing',
    'blog',
    'comments',
    'destinations',
    'events',
    'home',
    'newsletter',
    'owners',
    'contact',
    'about',
    'faq',
    'benefits',
    'features',
    'error',
    'pricing',
    'privacy',
    'publish',
    'search',
    'terms',
    'type-landings',
    'ui',
    'fields',
    'exchange-rate',
    'account',
    'review',
    'validation',
    'revalidation',
    'api',
    'host',
    'conversations',
    'cookieConsent',
    'cookies',
    'partners',
    'tags',
    'maps',
    'contributions',
    'content-moderation',
    'aiSearch',
    'host-trades',
    'mobile',
    'venue',
    'venueMenuAi',
    'google-calendar',
    'listing',
    'external-reputation',
    'experience',
    'notifications',
    'alliance-leads',
    'authors',
    'presentations',
    'public-stats'
] as const;

export type WebNamespace = (typeof webNamespaces)[number];
