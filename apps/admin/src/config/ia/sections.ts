/**
 * Admin IA — Section Definitions (T-007, extended T-039)
 *
 * The 7 top-level sections of the admin Information Architecture (Level 1),
 * plus `miCuenta` and `marketing`.
 *
 * Each section maps to a route, an icon, a label, and the ID of the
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
        label: 'Inicio',
        icon: 'HomeIcon',
        route: ADMIN_ROUTES.dashboard.list,
        defaultRoute: ADMIN_ROUTES.dashboard.list,
        sidebar: 'inicioSidebar'
    },

    /**
     * Catálogo: the listings of every vertical, the places and the listing details.
     */
    catalogo: {
        id: 'catalogo',
        label: 'Catálogo',
        icon: 'AccommodationIcon',
        route: ADMIN_ROUTES.accommodations.list,
        defaultRoute: ADMIN_ROUTES.accommodations.list,
        sidebar: 'catalogoSidebar'
    },

    /**
     * Contenido: blog, events, comments, QR codes and tags (HOS-4183).
     */
    contenido: {
        id: 'contenido',
        label: 'Contenido',
        icon: 'PostIcon',
        route: ADMIN_ROUTES.posts.list,
        defaultRoute: ADMIN_ROUTES.posts.list,
        sidebar: 'contenidoSidebar'
    },

    /**
     * Comunicación: newsletter, direct emails, announcements and email previews (HOS-4182).
     */
    comunicacion: {
        id: 'comunicacion',
        label: 'Comunicación',
        icon: 'NewsletterIcon',
        route: ADMIN_ROUTES.newsletterCampaigns.list,
        defaultRoute: ADMIN_ROUTES.newsletterCampaigns.list,
        sidebar: 'comunicacionSidebar'
    },

    /**
     * Comunidad — Users, conversations, roles & permissions, moderation.
     * Community management and access control.
     */
    comunidad: {
        id: 'comunidad',
        label: 'Comunidad',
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
        label: 'Comercial',
        icon: 'CreditCardIcon',
        route: ADMIN_ROUTES.ownerPromotions.list,
        defaultRoute: ADMIN_ROUTES.ownerPromotions.list,
        sidebar: 'comercialSidebar'
    },

    /**
     * IA: settings, keys, prompts, consumption and conversations of the assistants (HOS-4182).
     */
    ia: {
        id: 'ia',
        label: 'IA',
        icon: 'SparkleIcon',
        route: '/ai/settings',
        defaultRoute: '/ai/settings',
        sidebar: 'iaSidebar'
    },

    /**
     * Plataforma — Settings, SEO, cache/ISR, cron jobs, webhooks, logs, audit.
     * Infrastructure and platform configuration. Configuración crítica
     * (SUPER_ADMIN-only) and Auditoría use onMissing:'hide'. It lands on a screen every
     * role of the section can open: SEO defaults is SUPER_ADMIN-only (HOS-4498).
     */
    plataforma: {
        id: 'plataforma',
        label: 'Plataforma',
        icon: 'SettingsIcon',
        route: ADMIN_ROUTES.auditLogs.list,
        defaultRoute: ADMIN_ROUTES.auditLogs.list,
        sidebar: 'plataformaSidebar'
    },

    /**
     * Análisis — Business analytics, system usage, content metrics, SEO, debug.
     * The debug subsection is gated on DEBUG_TOOLS_ACCESS (onMissing:'hide').
     */
    analisis: {
        id: 'analisis',
        label: 'Análisis',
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
        label: 'Mi cuenta',
        icon: 'UserIcon',
        route: ADMIN_ROUTES.accountProfile.list,
        defaultRoute: ADMIN_ROUTES.accountProfile.list,
        sidebar: 'miCuentaSidebar'
    }
} as const;
