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

import type { z } from 'zod';
import type { SidebarSchema } from './schema';

/** Input type for a Sidebar — fields with `.default()` (onMissing, exact, defaultOpen) are optional. */
type SidebarInput = z.input<typeof SidebarSchema>;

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
// T-008 — catalogoSidebar
// ---------------------------------------------------------------------------

/**
 * Catálogo sidebar — Accommodations, destinations, attractions, amenities, features.
 *
 * Consolidates items from the old `content.section.tsx` (accommodations,
 * destinations, attractions, amenities, features) and the catalog items from
 * `administration.section.tsx`.
 *
 * @example
 * ```ts
 * import { sidebars } from '@/config/ia/sidebars';
 * const group = sidebars.catalogoSidebar.items[0]; // alojamientos group
 * ```
 */
const catalogoSidebar: SidebarInput = {
    items: [
        // ── Alojamientos ──────────────────────────────────────────────────
        {
            type: 'group',
            id: 'alojamientos',
            label: 'Alojamientos',
            icon: 'AccommodationIcon',
            defaultOpen: true,
            permissions: ['ACCOMMODATION_VIEW_ALL', 'ACCOMMODATION_CREATE'],
            items: [
                {
                    type: 'link',
                    id: 'aloj-list',
                    label: 'Listado',
                    icon: 'ListIcon',
                    route: '/accommodations',
                    permissions: ['ACCOMMODATION_VIEW_ALL']
                },
                {
                    type: 'link',
                    id: 'aloj-new',
                    label: 'Crear alojamiento',
                    icon: 'AddIcon',
                    route: '/accommodations/new',
                    permissions: ['ACCOMMODATION_CREATE']
                },
                { type: 'separator', id: 'sep-aloj-catalogs' },
                {
                    type: 'link',
                    id: 'amenidades',
                    label: 'Amenidades',
                    route: '/content/accommodation-amenities',
                    permissions: ['AMENITY_VIEW']
                },
                {
                    type: 'link',
                    id: 'caracteristicas',
                    label: 'Características',
                    route: '/content/accommodation-features',
                    permissions: ['FEATURE_VIEW']
                }
            ]
        },
        { type: 'separator', id: 'sep-destinos' },
        // ── Destinos ──────────────────────────────────────────────────────
        {
            type: 'group',
            id: 'destinos',
            label: 'Destinos',
            icon: 'DestinationIcon',
            defaultOpen: false,
            permissions: ['DESTINATION_VIEW_ALL', 'DESTINATION_CREATE'],
            items: [
                {
                    type: 'link',
                    id: 'destinos-list',
                    label: 'Listado',
                    icon: 'ListIcon',
                    route: '/destinations',
                    permissions: ['DESTINATION_VIEW_ALL']
                },
                {
                    type: 'link',
                    id: 'destinos-new',
                    label: 'Crear destino',
                    icon: 'AddIcon',
                    route: '/destinations/new',
                    permissions: ['DESTINATION_CREATE']
                },
                {
                    type: 'link',
                    id: 'atracciones',
                    label: 'Atracciones',
                    icon: 'MapIcon',
                    route: '/content/destination-attractions',
                    permissions: ['ATTRACTION_VIEW']
                },
                {
                    type: 'link',
                    id: 'puntos-de-interes',
                    label: 'Puntos de interés',
                    icon: 'LocationIcon',
                    route: '/content/points-of-interest',
                    permissions: ['POINT_OF_INTEREST_VIEW']
                }
            ]
        },
        { type: 'separator', id: 'sep-gastronomia' },
        // ── Gastronomía ────────────────────────────────────────────────────
        {
            type: 'group',
            id: 'gastronomia',
            label: 'Comer y salir',
            icon: 'OffersIcon',
            defaultOpen: false,
            permissions: ['VENUE_VIEW_ALL', 'VENUE_CREATE'],
            items: [
                {
                    type: 'link',
                    id: 'venue-list',
                    label: 'Listado',
                    icon: 'ListIcon',
                    route: '/venues',
                    permissions: ['VENUE_VIEW_ALL']
                },
                {
                    type: 'link',
                    id: 'venue-new',
                    label: 'Nueva ficha de Comer y salir',
                    icon: 'AddIcon',
                    route: '/venues/new',
                    permissions: ['VENUE_CREATE']
                }
            ]
        },
        { type: 'separator', id: 'sep-experiencias' },
        // ── Experiencias (SPEC-240) ────────────────────────────────────────
        {
            type: 'group',
            id: 'experiencias',
            label: 'Experiencias',
            icon: 'OffersIcon',
            defaultOpen: false,
            permissions: ['EXPERIENCE_VIEW_ALL', 'EXPERIENCE_CREATE'],
            items: [
                {
                    type: 'link',
                    id: 'experience-list',
                    label: 'Listado',
                    icon: 'ListIcon',
                    route: '/experiences',
                    permissions: ['EXPERIENCE_VIEW_ALL']
                },
                {
                    type: 'link',
                    id: 'experience-new',
                    label: 'Nueva experiencia',
                    icon: 'AddIcon',
                    route: '/experiences/new',
                    permissions: ['EXPERIENCE_CREATE']
                }
            ]
        },
        { type: 'separator', id: 'sep-alliance-leads' },
        // ── Leads de aliados (HOS-277) ─────────────────────────────────────
        {
            type: 'link',
            id: 'alliance-leads',
            label: 'Leads de aliados',
            icon: 'MailIcon',
            route: '/platform/alliance-leads',
            permissions: ['ALLIANCE_LEAD_VIEW_ALL']
        },
        {
            type: 'link',
            id: 'partner-applications',
            label: 'Postulaciones de aliados',
            icon: 'MailIcon',
            route: '/platform/partner-applications',
            permissions: ['PARTNER_RESOLVE_APPLICATION'],
            onMissing: 'hide'
        },
        { type: 'separator', id: 'sep-content-moderation' },
        // ── Content Moderation (SPEC-195) ─────────────────────────────────
        {
            type: 'group',
            id: 'content-moderation',
            label: 'Moderación de Contenido',
            icon: 'ShieldIcon',
            defaultOpen: false,
            // OR-gate: user needs at least one of these to see the group
            permissions: [
                'MODERATION_TERM_VIEW',
                'MODERATION_THRESHOLD_VIEW',
                'EVENT_COMMENT_VIEW',
                'POST_COMMENT_VIEW'
            ],
            items: [
                {
                    type: 'link',
                    id: 'comments',
                    label: 'Comentarios',
                    icon: 'ChatIcon',
                    route: '/comments',
                    // Same OR-gate as the route's RoutePermissionGuard.
                    permissions: ['EVENT_COMMENT_VIEW', 'POST_COMMENT_VIEW'],
                    onMissing: 'hide'
                },
                {
                    type: 'link',
                    id: 'mod-terms',
                    label: 'Términos',
                    icon: 'ListIcon',
                    route: '/content/moderation-terms',
                    permissions: ['MODERATION_TERM_VIEW']
                },
                {
                    type: 'link',
                    id: 'mod-thresholds',
                    label: 'Umbrales',
                    icon: 'SettingsIcon',
                    route: '/content/moderation-thresholds',
                    permissions: ['MODERATION_THRESHOLD_VIEW']
                }
            ]
        },
        {
            type: 'link',
            id: 'fix-requests',
            label: 'Arreglos pendientes',
            icon: 'ListIcon',
            route: '/content/fix-requests',
            permissions: ['LISTING_MODERATE'],
            onMissing: 'hide'
        }
    ]
};

// ---------------------------------------------------------------------------
// T-009 — editorialSidebar
// ---------------------------------------------------------------------------

/**
 * Editorial sidebar — Posts, events, newsletter, tags.
 *
 * Consolidates items from the old `content.section.tsx` blog/events groups,
 * newsletter routes, and tag management from `administration.section.tsx`.
 *
 * @example
 * ```ts
 * import { sidebars } from '@/config/ia/sidebars';
 * const blogGroup = sidebars.editorialSidebar.items[0]; // blog group
 * ```
 */
const editorialSidebar: SidebarInput = {
    items: [
        // ── Blog ──────────────────────────────────────────────────────────
        {
            type: 'group',
            id: 'blog',
            label: 'Blog',
            icon: 'PostIcon',
            defaultOpen: true,
            permissions: ['POST_VIEW_ALL', 'POST_CREATE'],
            items: [
                {
                    type: 'link',
                    id: 'posts-list',
                    label: 'Posts (todos)',
                    icon: 'ListIcon',
                    route: '/posts',
                    permissions: ['POST_VIEW_ALL']
                },
                {
                    type: 'link',
                    id: 'post-new',
                    label: 'Crear post',
                    icon: 'AddIcon',
                    route: '/posts/new',
                    permissions: ['POST_CREATE']
                },
                {
                    type: 'link',
                    id: 'post-tags',
                    label: 'Tags de blog',
                    icon: 'TagsIcon',
                    route: '/tags/post-tags',
                    permissions: ['POST_TAG_VIEW', 'POST_TAG_CREATE']
                }
            ]
        },
        { type: 'separator', id: 'sep-events' },
        // ── Eventos ───────────────────────────────────────────────────────
        {
            type: 'group',
            id: 'eventos',
            label: 'Eventos',
            icon: 'EventIcon',
            defaultOpen: false,
            permissions: ['EVENT_VIEW_ALL', 'EVENT_CREATE'],
            items: [
                {
                    type: 'link',
                    id: 'eventos-list',
                    label: 'Listado',
                    icon: 'ListIcon',
                    route: '/events',
                    permissions: ['EVENT_VIEW_ALL']
                },
                {
                    type: 'link',
                    id: 'evento-new',
                    label: 'Crear evento',
                    icon: 'AddIcon',
                    route: '/events/new',
                    permissions: ['EVENT_CREATE']
                },
                {
                    type: 'link',
                    id: 'locaciones',
                    label: 'Locaciones',
                    icon: 'EventLocationIcon',
                    route: '/events/locations',
                    permissions: ['EVENT_LOCATION_VIEW', 'EVENT_LOCATION_CREATE']
                },
                {
                    type: 'link',
                    id: 'organizadores',
                    label: 'Organizadores',
                    icon: 'EventOrganizerIcon',
                    route: '/events/organizers',
                    permissions: ['EVENT_ORGANIZER_VIEW', 'EVENT_ORGANIZER_CREATE']
                }
            ]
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
                    onMissing: 'hide'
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
            id: 'commercial-proposals',
            label: 'Propuestas',
            icon: 'FileTextIcon',
            route: '/billing/proposals',
            permissions: ['COMMERCIAL_PROPOSAL_MANAGE'],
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
            onMissing: 'hide'
        }
    ]
};

// ---------------------------------------------------------------------------
// T-010 — plataformaSidebar
// ---------------------------------------------------------------------------

/**
 * Plataforma sidebar — Settings, SEO, cache/ISR, cron, webhooks, logs, audit.
 *
 * Items 6.7 (Configuración crítica) and 6.8 (Auditoría) are SUPER_ADMIN-only
 * and use `onMissing: 'hide'` so they disappear entirely for ADMIN and below.
 *
 * @example
 * ```ts
 * import { sidebars } from '@/config/ia/sidebars';
 * const crit = sidebars.plataformaSidebar.items; // includes critical-config (hidden for ADMIN)
 * ```
 */
const plataformaSidebar: SidebarInput = {
    items: [
        // ── Configuración general ─────────────────────────────────────────
        {
            type: 'group',
            id: 'config-general',
            label: 'Configuración general',
            icon: 'SettingsIcon',
            defaultOpen: true,
            permissions: [
                'SETTINGS_MANAGE',
                'SEO_MANAGE',
                'NOTIFICATION_TEMPLATE_PREVIEW',
                'ANALYTICS_TRACKING_MODE_MANAGE',
                'MAINTENANCE_MODE_WRITE'
            ],
            items: [
                {
                    type: 'link',
                    id: 'seo',
                    label: 'SEO defaults',
                    icon: 'SearchIcon',
                    route: '/platform/configuration/seo',
                    permissions: ['SEO_MANAGE']
                },
                {
                    type: 'link',
                    id: 'qr-codes',
                    label: 'Códigos QR',
                    icon: 'QrCodeIcon',
                    route: '/platform/qr-codes',
                    // The gate the LIST route demands, not a broader one
                    // (HOS-981). A menu entry that declares a different
                    // permission than its route enforces is an entry shown to
                    // somebody who then eats a 403.
                    permissions: ['QR_CODE_VIEW']
                },
                {
                    type: 'link',
                    id: 'public-stats',
                    label: 'Estadísticas públicas',
                    icon: 'AnalyticsIcon',
                    route: '/platform/public-stats',
                    // Same gate as the route's beforeLoad (the HOS-981 rule).
                    permissions: ['ANALYTICS_TRACKING_MODE_MANAGE'],
                    onMissing: 'hide'
                },
                {
                    type: 'link',
                    id: 'public-stats-links',
                    label: 'Enlaces de estadísticas',
                    icon: 'AnalyticsIcon',
                    route: '/platform/public-stats/links',
                    // Same gate as the route's beforeLoad (the HOS-981 rule).
                    permissions: ['ANALYTICS_TRACKING_MODE_MANAGE'],
                    onMissing: 'hide'
                },
                {
                    type: 'link',
                    id: 'email-previews',
                    label: 'Emails',
                    icon: 'MailIcon',
                    route: '/platform/emails',
                    // Same gate as the route's RoutePermissionGuard (HOS-2519,
                    // the HOS-981 rule: menu gate === route gate).
                    permissions: ['NOTIFICATION_TEMPLATE_PREVIEW'],
                    // AC-7.1: hidden, not disabled, without the permission.
                    onMissing: 'hide'
                },
                {
                    type: 'link',
                    id: 'critical-settings',
                    label: 'Configuración crítica',
                    icon: 'ShieldAlertIcon',
                    route: '/platform/critical',
                    // SUPER_ADMIN-only: gate on a permission ADMIN does NOT hold
                    // (ADMIN has ACCESS_PANEL_ADMIN, so that gate would never hide it).
                    // SYSTEM_MAINTENANCE_MODE is SUPER-exclusive in ROLE_PERMISSIONS.
                    permissions: ['SYSTEM_MAINTENANCE_MODE'],
                    onMissing: 'hide'
                },
                {
                    type: 'link',
                    id: 'announcements',
                    label: 'Anuncios globales',
                    icon: 'NotificationIcon',
                    route: '/platform/critical/announcements',
                    // Same gate as the route's beforeLoad.
                    permissions: ['MAINTENANCE_MODE_WRITE'],
                    onMissing: 'hide'
                }
            ]
        },
        { type: 'separator', id: 'sep-cache' },
        // ── Cache & deploy ────────────────────────────────────────────────
        {
            type: 'group',
            id: 'cache-deploy',
            label: 'Cache y deploy',
            icon: 'RefreshIcon',
            defaultOpen: false,
            permissions: ['REVALIDATION_TRIGGER', 'REVALIDATION_CONFIG_VIEW'],
            items: [
                {
                    type: 'link',
                    id: 'revalidation',
                    label: 'Revalidación ISR',
                    icon: 'RefreshIcon',
                    route: '/platform/cache/revalidation',
                    permissions: [
                        'REVALIDATION_TRIGGER',
                        'REVALIDATION_CONFIG_VIEW',
                        'REVALIDATION_CONFIG_EDIT',
                        'REVALIDATION_LOG_VIEW'
                    ]
                }
            ]
        },
        { type: 'separator', id: 'sep-location-duplicates' },
        // ── Direcciones repetidas (HOS-1810) ──────────────────────────────
        {
            type: 'link',
            id: 'location-duplicates',
            label: 'Direcciones repetidas',
            icon: 'ShieldAlertIcon',
            route: '/platform/location-duplicates',
            permissions: ['LISTING_LOCATION_EXCEPTION_MANAGE'],
            onMissing: 'hide'
        },
        // ── Pedidos de excepción (HOS-2192) ───────────────────────────────
        {
            type: 'link',
            id: 'location-exception-requests',
            label: 'Pedidos de excepción',
            icon: 'ShieldAlertIcon',
            route: '/platform/location-exception-requests',
            permissions: ['LISTING_LOCATION_EXCEPTION_MANAGE'],
            onMissing: 'hide'
        },
        { type: 'separator', id: 'sep-tags-sistema' },
        // ── Tags del sistema ──────────────────────────────────────────────
        {
            type: 'group',
            id: 'tags-sistema',
            label: 'Tags del sistema',
            icon: 'TagsIcon',
            defaultOpen: false,
            permissions: ['TAG_SYSTEM_VIEW', 'TAG_INTERNAL_VIEW'],
            items: [
                {
                    type: 'link',
                    id: 'system-tags',
                    label: 'Tags de sistema',
                    icon: 'TagIcon',
                    route: '/platform/tags/system',
                    permissions: ['TAG_SYSTEM_VIEW']
                },
                {
                    type: 'link',
                    id: 'internal-tags',
                    label: 'Etiquetas internas',
                    icon: 'TagIcon',
                    route: '/platform/tags/internal',
                    permissions: ['TAG_INTERNAL_VIEW']
                },
                {
                    type: 'link',
                    id: 'user-tag-moderation',
                    label: 'Moderación de tags',
                    icon: 'TagsIcon',
                    route: '/tags/user-moderation',
                    permissions: ['TAG_VIEW_ALL_USER_TAGS']
                }
            ]
        },
        { type: 'separator', id: 'sep-system-ops' },
        // ── Operaciones del sistema ───────────────────────────────────────
        {
            type: 'group',
            id: 'system-ops',
            label: 'Operaciones del sistema',
            icon: 'ClockIcon',
            defaultOpen: false,
            permissions: ['SYSTEM_MAINTENANCE_MODE'],
            onMissing: 'hide',
            items: [
                {
                    type: 'link',
                    id: 'platform-cron',
                    label: 'Tareas programadas',
                    icon: 'ClockIcon',
                    route: '/platform/ops/cron',
                    permissions: ['SYSTEM_MAINTENANCE_MODE'],
                    onMissing: 'hide'
                },
                {
                    type: 'link',
                    id: 'platform-app-logs',
                    label: 'Logs de aplicación',
                    icon: 'LogsIcon',
                    route: '/platform/ops/logs',
                    permissions: ['SYSTEM_MAINTENANCE_MODE'],
                    onMissing: 'hide'
                },
                {
                    type: 'link',
                    id: 'platform-cloudinary-usage',
                    label: 'Uso de Cloudinary',
                    icon: 'MetricsIcon',
                    route: '/platform/ops/cloudinary',
                    permissions: ['SYSTEM_MAINTENANCE_MODE'],
                    onMissing: 'hide'
                }
            ]
        },
        { type: 'separator', id: 'sep-integrations' },
        // HOS-2780: outbound integration clients (CRM). Menu gate === route gate.
        {
            type: 'link',
            id: 'integrations',
            label: 'Integraciones',
            icon: 'WebhookIcon',
            route: '/platform/integrations',
            permissions: ['INTEGRATION_CLIENT_VIEW'],
            onMissing: 'hide'
        },
        { type: 'separator', id: 'sep-host-trades' },
        {
            type: 'link',
            id: 'host-trades',
            label: 'Oficios / Proveedores',
            icon: 'OffersIcon',
            route: '/platform/host-trades',
            permissions: ['HOST_TRADE_VIEW_ALL']
        },
        {
            type: 'link',
            id: 'host-trade-moderation',
            label: 'Moderación de proveedores',
            icon: 'ShieldIcon',
            route: '/platform/host-trades/moderation',
            // Same gate as the route's RoutePermissionGuard.
            permissions: ['HOST_TRADE_REVIEW_VIEW_ALL'],
            onMissing: 'hide'
        },
        {
            type: 'link',
            id: 'host-trade-usages',
            label: 'Usos del beneficio',
            icon: 'OffersIcon',
            route: '/platform/host-trades/usages',
            permissions: ['HOST_TRADE_USAGE_VIEW_ALL']
        },
        {
            type: 'link',
            id: 'host-trade-categories',
            label: 'Categorías de proveedores',
            icon: 'OffersIcon',
            route: '/content/host-trade-categories',
            permissions: ['HOST_TRADE_CATEGORY_VIEW']
        },
        {
            type: 'link',
            id: 'partner-types',
            label: 'Tipos de partner',
            icon: 'OffersIcon',
            route: '/content/partner-types',
            permissions: ['PARTNER_TYPE_VIEW']
        },
        { type: 'separator', id: 'sep-ai' },
        // ── Inteligencia Artificial ────────────────────────────────────────
        {
            type: 'link',
            id: 'ai-settings',
            label: 'Configuración IA',
            icon: 'MetricsIcon',
            route: '/ai/settings',
            permissions: ['AI_SETTINGS_MANAGE'],
            onMissing: 'hide'
        },
        {
            type: 'link',
            id: 'ai-usage',
            label: 'Consumo de IA',
            icon: 'MetricsIcon',
            route: '/ai/usage',
            permissions: ['AI_SETTINGS_MANAGE'],
            onMissing: 'hide'
        },
        {
            type: 'link',
            id: 'ai-credentials',
            label: 'Credenciales IA',
            icon: 'ShieldIcon',
            route: '/ai/credentials',
            permissions: ['AI_SETTINGS_MANAGE'],
            onMissing: 'hide'
        },
        {
            type: 'link',
            id: 'ai-prompts',
            label: 'Prompts IA',
            icon: 'FileTextIcon',
            route: '/ai/prompts',
            permissions: ['AI_SETTINGS_MANAGE'],
            onMissing: 'hide'
        },
        {
            type: 'link',
            id: 'ai-playground',
            label: 'Playground IA',
            icon: 'SparkleIcon',
            route: '/ai/playground',
            permissions: ['AI_SETTINGS_MANAGE'],
            onMissing: 'hide'
        },
        {
            type: 'link',
            id: 'ai-conversations',
            label: 'Conversaciones IA',
            icon: 'ChatIcon',
            route: '/ai/conversations',
            permissions: ['AI_CONVERSATION_VIEW_ANY'],
            onMissing: 'hide'
        },
        // HOS-3020: estimated Meta spend of the month and its alert settings.
        {
            type: 'link',
            id: 'ai-whatsapp-spend',
            label: 'Gasto de WhatsApp',
            icon: 'MetricsIcon',
            route: '/ai/whatsapp-spend',
            permissions: ['AI_SETTINGS_MANAGE'],
            onMissing: 'hide'
        },
        // HOS-2939: numbers already linked to another account that ask to be freed.
        {
            type: 'link',
            id: 'ai-whatsapp-link-reviews',
            label: 'Vínculos de WhatsApp',
            icon: 'ChatIcon',
            route: '/ai/whatsapp-link-reviews',
            permissions: ['WHATSAPP_LINK_REVIEW_MANAGE'],
            onMissing: 'hide'
        },
        { type: 'separator', id: 'sep-audit' },
        // ── Auditoría — SUPER_ADMIN only (onMissing: 'hide') ─────────────
        {
            type: 'link',
            id: 'audit-log',
            label: 'Log de auditoría',
            icon: 'LogsIcon',
            route: '/platform/ops/audit-logs',
            permissions: ['AUDIT_LOG_VIEW'],
            onMissing: 'hide'
        },
        {
            type: 'link',
            id: 'security-log',
            label: 'Log de seguridad',
            icon: 'ShieldIcon',
            route: '/platform/ops/security-logs',
            permissions: ['SECURITY_LOG_VIEW'],
            onMissing: 'hide'
        },
        // HOS-2349 (D-15): SUPER_ADMIN only; ADMIN lacks MCP_ACTIVITY_VIEW, so hidden.
        {
            type: 'link',
            id: 'mcp-activity',
            label: 'Uso de asistentes IA',
            icon: 'LogsIcon',
            route: '/platform/ops/mcp-activity',
            permissions: ['MCP_ACTIVITY_VIEW'],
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
 * The Debug item (7.6) is SUPER_ADMIN-only and uses `onMissing: 'hide'`.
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
        // ── Debug — SUPER_ADMIN only (onMissing: 'hide') ─────────────────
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
 * const items = sidebars.miCuentaSidebar.items; // 4 items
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
            id: 'mis-datos',
            label: 'Mis datos',
            icon: 'FileTextIcon',
            route: '/account/data',
            exact: true,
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
    editorialSidebar,
    marketingSidebar,
    comunidadSidebar,
    comercialSidebar,
    plataformaSidebar,
    analisisSidebar,
    miCuentaSidebar
};
