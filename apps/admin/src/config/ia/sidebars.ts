/**
 * Admin IA — Sidebar Definitions (T-008, T-009, T-010, extended T-039)
 *
 * One Sidebar per section. The SUPER_ADMIN universe is the full item set —
 * per-role filtering happens at render time via permission gates, NOT here.
 *
 * Coverage rule (AC-22): every navigable page from the old 5-section configs
 * must be reachable as a `link` in some new sidebar. See the coverage mapping
 * in the implementation report (returned to the caller as text).
 *
 * Design source of truth: `.claude/audit/admin-redesign/proposals/01-information-architecture.md` §13.
 *
 * IMPORTANT: All `link.route` values point to existing router files under
 * `apps/admin/src/routes/_authed/`. No new routes are created (SPEC-154 §11.2).
 *
 * @see apps/admin/src/config/ia/schema.ts  — Sidebar / SidebarItem type contracts
 */

import { catalogoSidebar } from './sidebars/catalogo';
import { contenidoSidebar } from './sidebars/contenido';
import { plataformaSidebar } from './sidebars/plataforma';
import type { SidebarInput } from './sidebars/sidebar-input';

// ---------------------------------------------------------------------------
// T-008 — inicioSidebar
// ---------------------------------------------------------------------------

/**
 * Inicio sidebar — Personal work hub.
 *
 * V1 is scoped to 2 items only (per doc 01 §19 V1-scope decision):
 * - Dashboard link (label overridden per role in role config)
 * - Mi inbox (beta) using the existing /notifications route
 *
 * @example
 * ```ts
 * import { sidebars } from '@/config/ia/sidebars';
 * const items = sidebars.inicioSidebar.items; // 2 items
 * ```
 */
const inicioSidebar: SidebarInput = {
    items: [
        {
            type: 'link',
            id: 'dashboard',
            label: 'Dashboard',
            icon: 'DashboardIcon',
            route: '/dashboard',
            exact: true,
            permissions: ['ACCESS_PANEL_ADMIN']
        },
        {
            type: 'link',
            id: 'inbox',
            label: 'Mi inbox (beta)',
            icon: 'NotificationIcon',
            route: '/notifications',
            exact: true,
            permissions: ['ACCESS_PANEL_ADMIN']
        }
    ]
};

// ---------------------------------------------------------------------------
// T-009 — comunidadSidebar
// ---------------------------------------------------------------------------

/**
 * Comunidad sidebar — Users, conversations, roles & permissions.
 *
 * Consolidates items from the old `administration.section.tsx` (access control:
 * users, roles, permissions) and `content.section.tsx` (conversations inbox).
 *
 * @example
 * ```ts
 * import { sidebars } from '@/config/ia/sidebars';
 * const usersGroup = sidebars.comunidadSidebar.items[0]; // usuarios group
 * ```
 */
const comunidadSidebar: SidebarInput = {
    items: [
        // ── Usuarios ──────────────────────────────────────────────────────
        {
            type: 'group',
            id: 'usuarios',
            label: 'Usuarios',
            icon: 'UsersManagementIcon',
            defaultOpen: true,
            permissions: ['USER_READ_ALL', 'USER_CREATE'],
            items: [
                {
                    type: 'link',
                    id: 'todos-usuarios',
                    label: 'Todos los usuarios',
                    icon: 'ListIcon',
                    route: '/access/users',
                    permissions: ['USER_READ_ALL']
                },
                {
                    type: 'link',
                    id: 'usuario-new',
                    label: 'Invitar usuario',
                    icon: 'AddIcon',
                    route: '/access/users/new',
                    permissions: ['USER_CREATE']
                }
            ]
        },
        { type: 'separator', id: 'sep-conversaciones' },
        // ── Conversaciones ────────────────────────────────────────────────
        {
            type: 'group',
            id: 'conversaciones',
            label: 'Conversaciones',
            icon: 'ChatIcon',
            defaultOpen: false,
            permissions: ['CONVERSATION_VIEW_OWN', 'CONVERSATION_VIEW_ALL'],
            items: [
                {
                    type: 'link',
                    id: 'conversations-inbox',
                    label: 'Inbox',
                    icon: 'MailIcon',
                    route: '/conversations',
                    permissions: ['CONVERSATION_VIEW_OWN', 'CONVERSATION_VIEW_ALL']
                }
            ]
        },
        { type: 'separator', id: 'sep-roles' },
        // ── Roles y permisos ──────────────────────────────────────────────
        {
            type: 'group',
            id: 'roles-permisos',
            label: 'Roles y permisos',
            icon: 'RolesIcon',
            defaultOpen: false,
            permissions: ['ACCESS_PERMISSIONS_MANAGE', 'PERMISSION_VIEW'],
            items: [
                {
                    type: 'link',
                    id: 'roles',
                    label: 'Roles',
                    icon: 'RolesIcon',
                    route: '/access/roles',
                    permissions: ['ACCESS_PERMISSIONS_MANAGE']
                },
                {
                    type: 'link',
                    id: 'permisos',
                    label: 'Permisos (catálogo)',
                    icon: 'PermissionsIcon',
                    route: '/access/permissions',
                    permissions: ['ACCESS_PERMISSIONS_MANAGE', 'PERMISSION_VIEW']
                }
            ]
        }
    ]
};

// ---------------------------------------------------------------------------
// T-010 — comercialSidebar
// ---------------------------------------------------------------------------

/**
 * Comercial sidebar — Promotions, sponsorships, exchange rates, promo codes, reconciliation.
 *
 * (HOS-1416: the plans/subscriptions/addons/metrics/payments/invoices/
 * reconciliation/promo-codes/settings/webhook-events entries were removed
 * along with the legacy billing pages. Promo codes return here through the
 * new action 21 editor; owner promotions, sponsorships, exchange rates and
 * reconciliation are also live features.)
 *
 * @example
 * ```ts
 * import { sidebars } from '@/config/ia/sidebars';
 * const promo = sidebars.comercialSidebar.items[0]; // owner promotions link
 * ```
 */
const comercialSidebar: SidebarInput = {
    items: [
        // ── Promociones ───────────────────────────────────────────────────
        {
            type: 'link',
            id: 'owner-promotions',
            label: 'Promos para hosts',
            icon: 'OffersIcon',
            route: '/billing/owner-promotions',
            permissions: ['OWNER_PROMOTION_VIEW'],
            onMissing: 'hide'
        },
        { type: 'separator', id: 'sep-sponsorships' },
        // ── Sponsorships ──────────────────────────────────────────────────
        {
            type: 'group',
            id: 'sponsorships',
            label: 'Patrocinios',
            icon: 'PostSponsorshipIcon',
            defaultOpen: false,
            permissions: ['SPONSORSHIP_VIEW', 'POST_SPONSOR_VIEW'],
            onMissing: 'hide',
            items: [
                {
                    type: 'link',
                    id: 'sponsorships-list',
                    label: 'Patrocinios activos',
                    icon: 'ListIcon',
                    route: '/billing/sponsorships',
                    permissions: ['SPONSORSHIP_VIEW'],
                    onMissing: 'hide'
                },
                {
                    type: 'link',
                    id: 'sponsors',
                    label: 'Patrocinadores (entidad)',
                    icon: 'PostSponsorIcon',
                    route: '/sponsors',
                    permissions: ['POST_SPONSOR_VIEW'],
                    onMissing: 'hide'
                },
                {
                    type: 'link',
                    id: 'partners',
                    label: 'Partners',
                    icon: 'UsersManagementIcon',
                    route: '/partners',
                    permissions: ['PARTNER_MANAGE'],
                    onMissing: 'hide',
                    aliases: ['Aliados']
                }
            ]
        },
        { type: 'separator', id: 'sep-ops-billing' },
        // ── Operaciones ────────────────────────────────────────────────────
        // (HOS-1416: the billing webhook-events entry was removed with the
        // dead billing_webhook_events table; exchange rates survive.)
        {
            type: 'link',
            id: 'exchange-rates',
            label: 'Tipos de cambio',
            icon: 'DollarSignIcon',
            route: '/billing/exchange-rates',
            permissions: ['EXCHANGE_RATE_VIEW'],
            onMissing: 'hide'
        },
        {
            type: 'link',
            id: 'subscriptions',
            label: 'Suscripciones',
            icon: 'ListIcon',
            route: '/billing/subscriptions',
            permissions: ['BILLING_SUBSCRIPTION_INSPECT'],
            onMissing: 'hide'
        },
        {
            type: 'link',
            id: 'reconciliation-marks',
            label: 'Conciliación',
            icon: 'DollarSignIcon',
            route: '/billing/reconciliation',
            permissions: ['BILLING_SUBSCRIPTION_INSPECT'],
            onMissing: 'hide'
        },
        {
            type: 'link',
            id: 'proposed-refunds',
            label: 'Devoluciones propuestas',
            icon: 'DollarSignIcon',
            route: '/billing/reconciliation/refunds',
            permissions: ['BILLING_REFUND'],
            onMissing: 'hide'
        },
        {
            type: 'link',
            id: 'promo-codes',
            label: 'Códigos promocionales',
            icon: 'CouponsIcon',
            route: '/billing/promo-codes',
            permissions: ['BILLING_MANAGE_PROMO_CODES'],
            onMissing: 'hide'
        },
        {
            type: 'link',
            id: 'referrals',
            label: 'Referidos',
            icon: 'UsersIcon',
            route: '/billing/referrals',
            permissions: ['BILLING_MANAGE_REFERRALS'],
            onMissing: 'hide'
        },
        {
            type: 'link',
            id: 'deadlines',
            label: 'Plazos',
            icon: 'ClockIcon',
            route: '/billing/deadlines',
            permissions: ['MAINTENANCE_MODE_WRITE'],
            onMissing: 'hide'
        },
        {
            type: 'link',
            id: 'billing-settings',
            label: 'Configuración',
            icon: 'SettingsIcon',
            route: '/billing/settings',
            permissions: ['BILLING_SETTINGS_VIEW'],
            onMissing: 'hide'
        },
        {
            type: 'link',
            id: 'plan-catalog',
            label: 'Planes y claves',
            icon: 'SettingsIcon',
            route: '/billing/plan-catalog',
            permissions: ['MAINTENANCE_MODE_WRITE'],
            onMissing: 'hide'
        },
        {
            type: 'link',
            id: 'plan-migration',
            label: 'Migrar plan retirado',
            icon: 'SettingsIcon',
            route: '/billing/plan-migration',
            permissions: ['BILLING_MIGRATE_PLAN'],
            onMissing: 'hide'
        },
        {
            type: 'link',
            id: 'addon-catalog',
            label: 'Complementos',
            icon: 'SettingsIcon',
            route: '/billing/addon-catalog',
            permissions: ['BILLING_PUBLISH_ADDON_VERSION'],
            onMissing: 'hide'
        },
        {
            type: 'link',
            id: 'permanent-grants',
            label: 'Grants permanentes',
            icon: 'DollarSignIcon',
            route: '/billing/permanent-grants',
            permissions: ['BILLING_GRANT_COMPLIMENTARY'],
            onMissing: 'hide',
            aliases: ['Accesos permanentes', 'grants']
        },
        // Interim home: F6.2c gives the allies their own group.
        {
            type: 'link',
            id: 'alliance-leads',
            label: 'Leads de aliados',
            icon: 'MailIcon',
            route: '/platform/alliance-leads',
            permissions: ['ALLIANCE_LEAD_VIEW_ALL'],
            onMissing: 'hide',
            // The old and alternative names the search answers to (HOS-4208).
            aliases: ['Contactos de aliados', 'leads']
        },
        {
            type: 'link',
            id: 'partner-applications',
            label: 'Postulaciones de aliados',
            icon: 'MailIcon',
            route: '/platform/partner-applications',
            permissions: ['PARTNER_RESOLVE_APPLICATION'],
            onMissing: 'hide'
        }
    ]
};

// ---------------------------------------------------------------------------
// T-010 — analisisSidebar
// ---------------------------------------------------------------------------

/**
 * Análisis sidebar — Business analytics, system usage, content metrics, SEO, debug.
 *
 * The Debug item (7.6) is gated on DEBUG_TOOLS_ACCESS and uses `onMissing: 'hide'`.
 *
 * @example
 * ```ts
 * import { sidebars } from '@/config/ia/sidebars';
 * const debug = sidebars.analisisSidebar.items[3]; // debug link (hidden for non-SUPER)
 * ```
 */
const analisisSidebar: SidebarInput = {
    items: [
        {
            type: 'link',
            id: 'analytics-usage',
            label: 'Uso del sistema',
            icon: 'MetricsIcon',
            route: '/analytics/usage',
            permissions: ['ANALYTICS_VIEW']
        },
        {
            type: 'link',
            id: 'analytics-business',
            label: 'Negocio',
            icon: 'StatisticsIcon',
            route: '/analytics/business',
            permissions: ['ANALYTICS_VIEW']
        },
        {
            type: 'link',
            id: 'analytics-views',
            label: 'Vistas',
            icon: 'EyeIcon',
            route: '/analytics/views',
            permissions: ['ANALYTICS_VIEW']
        },
        { type: 'separator', id: 'sep-debug' },
        // ── Debug (onMissing: 'hide') ─────────────────
        {
            type: 'link',
            id: 'debug',
            label: 'Debug',
            icon: 'DebugIcon',
            route: '/analytics/debug',
            permissions: ['DEBUG_TOOLS_ACCESS'],
            onMissing: 'hide'
        }
    ]
};

// ---------------------------------------------------------------------------
// T-039 — miCuentaSidebar
// ---------------------------------------------------------------------------

/**
 * Mi cuenta sidebar — Personal profile, settings, security, and own tags.
 *
 * Reached from the avatar dropdown in the topbar.
 *
 * Routes verified against `apps/admin/src/routes/_authed/me/`:
 *   profile.tsx, settings.tsx, change-password.tsx, tags.tsx
 *
 * @example
 * ```ts
 * import { sidebars } from '@/config/ia/sidebars';
 * const items = sidebars.miCuentaSidebar.items; // 5 items
 * ```
 */
const miCuentaSidebar: SidebarInput = {
    items: [
        {
            type: 'link',
            id: 'mi-perfil',
            label: 'Mi perfil',
            icon: 'UserIcon',
            route: '/account/profile',
            exact: true,
            permissions: ['USER_VIEW_PROFILE']
        },
        {
            type: 'link',
            id: 'preferencias',
            label: 'Preferencias',
            icon: 'SettingsIcon',
            route: '/account/preferences',
            exact: true,
            permissions: ['USER_SETTINGS_UPDATE']
        },
        {
            type: 'link',
            id: 'notificaciones',
            label: 'Notificaciones',
            icon: 'BellIcon',
            route: '/account/notifications',
            exact: true,
            permissions: ['USER_SETTINGS_UPDATE']
        },
        {
            type: 'link',
            id: 'seguridad',
            label: 'Seguridad',
            icon: 'ShieldIcon',
            route: '/account/security',
            permissions: ['ACCESS_PANEL_ADMIN']
        },
        {
            type: 'link',
            id: 'mis-tags',
            label: 'Mis tags',
            icon: 'TagsIcon',
            route: '/account/tags',
            exact: true,
            permissions: ['TAG_USER_VIEW_OWN']
        }
    ]
};

// ---------------------------------------------------------------------------
// marketingSidebar
// ---------------------------------------------------------------------------

/**
 * Marketing sidebar — newsletter and direct email tools.
 *
 * @example
 * ```ts
 * import { sidebars } from '@/config/ia/sidebars';
 * const items = sidebars.marketingSidebar.items;
 * ```
 */
const marketingSidebar: SidebarInput = {
    items: [
        // ── Newsletter ────────────────────────────────────────────────────
        {
            type: 'group',
            id: 'newsletter',
            label: 'Newsletter',
            icon: 'NewsletterIcon',
            defaultOpen: false,
            permissions: [
                'NEWSLETTER_CAMPAIGN_VIEW',
                'NEWSLETTER_SUBSCRIBER_VIEW',
                'NEWSLETTER_SCHEDULE_VIEW'
            ],
            items: [
                {
                    type: 'link',
                    id: 'campanas',
                    label: 'Campañas',
                    icon: 'ListIcon',
                    route: '/newsletter/campaigns',
                    permissions: ['NEWSLETTER_CAMPAIGN_VIEW']
                },
                {
                    type: 'link',
                    id: 'campana-new',
                    label: 'Crear campaña',
                    icon: 'AddIcon',
                    route: '/newsletter/campaigns/new',
                    permissions: ['NEWSLETTER_CAMPAIGN_WRITE']
                },
                {
                    type: 'link',
                    id: 'suscriptores',
                    label: 'Suscriptores',
                    icon: 'UsersIcon',
                    route: '/newsletter/subscribers',
                    permissions: ['NEWSLETTER_SUBSCRIBER_VIEW']
                },
                {
                    type: 'link',
                    id: 'plantillas-recurrentes',
                    label: 'Plantillas recurrentes',
                    icon: 'NewsletterIcon',
                    route: '/newsletter/schedules',
                    permissions: ['NEWSLETTER_SCHEDULE_VIEW']
                }
            ]
        },
        { type: 'separator', id: 'sep-direct-emails-mk' },
        // ── Direct emails (HOS-2685) ───────────────────────────────────────
        {
            type: 'group',
            id: 'direct-emails',
            label: 'Correos directos',
            icon: 'MailIcon',
            defaultOpen: false,
            permissions: ['DIRECT_EMAIL_VIEW'],
            items: [
                {
                    type: 'link',
                    id: 'direct-emails-history',
                    label: 'Historial',
                    icon: 'ListIcon',
                    route: '/direct-emails',
                    permissions: ['DIRECT_EMAIL_VIEW']
                },
                {
                    type: 'link',
                    id: 'direct-emails-new',
                    label: 'Nuevo correo',
                    icon: 'AddIcon',
                    route: '/direct-emails/new',
                    permissions: ['DIRECT_EMAIL_SEND']
                },
                {
                    type: 'link',
                    id: 'direct-emails-templates',
                    label: 'Plantillas',
                    icon: 'FileTextIcon',
                    route: '/direct-emails/templates',
                    permissions: ['DIRECT_EMAIL_VIEW']
                },
                {
                    type: 'link',
                    id: 'direct-emails-suppressions',
                    label: 'Bajas',
                    icon: 'ShieldIcon',
                    route: '/direct-emails/suppressions',
                    permissions: ['DIRECT_EMAIL_VIEW']
                }
            ]
        }
    ]
};

// ---------------------------------------------------------------------------
// Registry export
// ---------------------------------------------------------------------------

/**
 * Registry of all admin sidebars, keyed by canonical sidebar ID.
 *
 * Role configs reference these IDs in their `mainMenu` section references.
 * The renderer looks up the active sidebar from this registry.
 *
 * @example
 * ```ts
 * import { sidebars } from '@/config/ia/sidebars';
 * const sidebar = sidebars['inicioSidebar'];
 * ```
 */
export const sidebars: Record<string, SidebarInput> = {
    inicioSidebar,
    catalogoSidebar,
    contenidoSidebar,
    marketingSidebar,
    comunidadSidebar,
    comercialSidebar,
    plataformaSidebar,
    analisisSidebar,
    miCuentaSidebar
};
