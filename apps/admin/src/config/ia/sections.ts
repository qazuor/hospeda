/**
 * Admin IA — Section Definitions (T-007, extended T-039)
 *
 * The 7 top-level sections of the admin Information Architecture (Level 1),
 * plus `miCuenta` and `marketing`.
 *
 * Each section maps to a route, an icon, tri-locale labels, and the ID of the
 * sidebar that renders when that section is active.
 *
 * Design source of truth: `.claude/audit/admin-redesign/proposals/01-information-architecture.md` §2.
 *
 * IMPORTANT: All routes use the existing router tree. No new routes are created.
 * Per SPEC-154 §11.2 this is a regroup-only redesign.
 *
 * @see apps/admin/src/config/ia/sidebars.ts  — sidebar definitions referenced here
 * @see apps/admin/src/config/ia/schema.ts    — Section type contract
 */

import { ADMIN_ROUTES } from '@/lib/nav/entity-paths';
import type { Section } from './schema';

/**
 * Registry of all top-level admin sections.
 *
 * Keys are the canonical section IDs. Role configs reference these IDs in
 * their `mainMenu` arrays. The renderer reads `sidebar` to look up the active
 * sidebar from the {@link sidebars} registry.
 *
 * @example
 * ```ts
 * import { sections } from '@/config/ia/sections';
 * const dashboardRoute = sections.inicio.defaultRoute; // '/dashboard'
 * ```
 */
export const sections: Record<string, Section> = {
    /**
     * Inicio — Personal work hub. Dashboard scoped to the user's permissions,
     * notification inbox (beta). Always the first section in every role's main menu.
     */
    inicio: {
        id: 'inicio',
        label: { es: 'Inicio', en: 'Home', pt: 'Início' },
        icon: 'HomeIcon',
        route: ADMIN_ROUTES.dashboard.list,
        defaultRoute: ADMIN_ROUTES.dashboard.list,
        sidebar: 'inicioSidebar'
    },

    /**
     * Catálogo — Accommodations, destinations, attractions, amenities, features.
     * Contains all catalog-management entity pages.
     */
    catalogo: {
        id: 'catalogo',
        label: { es: 'Catálogo', en: 'Catalog', pt: 'Catálogo' },
        icon: 'AccommodationIcon',
        route: ADMIN_ROUTES.accommodations.list,
        defaultRoute: ADMIN_ROUTES.accommodations.list,
        sidebar: 'catalogoSidebar'
    },

    /**
     * Editorial — Posts, events, newsletter, tags. Content creation and publishing.
     */
    editorial: {
        id: 'editorial',
        label: { es: 'Editorial', en: 'Editorial', pt: 'Editorial' },
        icon: 'PostIcon',
        route: ADMIN_ROUTES.posts.list,
        defaultRoute: ADMIN_ROUTES.posts.list,
        sidebar: 'editorialSidebar'
    },

    /**
     * Comunidad — Users, conversations, roles & permissions, moderation.
     * Community management and access control.
     */
    comunidad: {
        id: 'comunidad',
        label: { es: 'Comunidad', en: 'Community', pt: 'Comunidade' },
        icon: 'UsersManagementIcon',
        route: ADMIN_ROUTES.users.list,
        defaultRoute: ADMIN_ROUTES.users.list,
        sidebar: 'comunidadSidebar'
    },

    /**
     * Comercial — Promotions, sponsorships, sponsors, exchange rates.
     * (HOS-1416: the billing plans/subscriptions/invoices surface was removed;
     * the section now lands on the surviving owner-promotions page.)
     */
    comercial: {
        id: 'comercial',
        label: { es: 'Comercial', en: 'Commercial', pt: 'Comercial' },
        icon: 'CreditCardIcon',
        route: ADMIN_ROUTES.ownerPromotions.list,
        defaultRoute: ADMIN_ROUTES.ownerPromotions.list,
        sidebar: 'comercialSidebar'
    },

    /**
     * Plataforma — Settings, SEO, cache/ISR, cron jobs, webhooks, logs, audit.
     * Infrastructure and platform configuration. SUPER_ADMIN-only sections
     * (Configuración crítica, Auditoría) use onMissing:'hide'.
     */
    plataforma: {
        id: 'plataforma',
        label: { es: 'Plataforma', en: 'Platform', pt: 'Plataforma' },
        icon: 'SettingsIcon',
        route: ADMIN_ROUTES.seoConfiguration.list,
        defaultRoute: ADMIN_ROUTES.seoConfiguration.list,
        sidebar: 'plataformaSidebar'
    },

    /**
     * Análisis — Business analytics, system usage, content metrics, SEO, debug.
     * The debug subsection is SUPER_ADMIN-only (onMissing:'hide').
     */
    analisis: {
        id: 'analisis',
        label: { es: 'Análisis', en: 'Analytics', pt: 'Análise' },
        icon: 'AnalyticsIcon',
        route: ADMIN_ROUTES.usageAnalytics.list,
        defaultRoute: ADMIN_ROUTES.usageAnalytics.list,
        sidebar: 'analisisSidebar'
    },

    /**
     * Mi cuenta — Personal profile, settings, security, own tags.
     *
     * Reached from the topbar avatar dropdown, not from a `mainMenu`.
     */
    miCuenta: {
        id: 'miCuenta',
        label: { es: 'Mi cuenta', en: 'My account', pt: 'Minha conta' },
        icon: 'UserIcon',
        route: ADMIN_ROUTES.accountProfile.list,
        defaultRoute: ADMIN_ROUTES.accountProfile.list,
        sidebar: 'miCuentaSidebar'
    },

    /**
     * Marketing — Newsletter campaigns and direct email tools.
     */
    marketing: {
        id: 'marketing',
        label: { es: 'Marketing', en: 'Marketing', pt: 'Marketing' },
        icon: 'PromotionsIcon',
        route: ADMIN_ROUTES.newsletterCampaigns.list,
        defaultRoute: ADMIN_ROUTES.newsletterCampaigns.list,
        sidebar: 'marketingSidebar'
    }
} as const;
