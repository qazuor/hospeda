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
 * HOST sidebars (T-039):
 *   - `miCuentaSidebar`        — /me/* personal account pages
 *   - `misAlojamientosSidebar` — HOST's accommodation portfolio + create
 *   - `consultasSidebar`       — HOST's conversation inbox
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
            label: { es: 'Dashboard', en: 'Dashboard', pt: 'Dashboard' },
            icon: 'DashboardIcon',
            route: '/dashboard',
            exact: true,
            permissions: ['ACCESS_PANEL_ADMIN']
        },
        {
            type: 'link',
            id: 'inbox',
            label: { es: 'Mi inbox (beta)', en: 'My inbox (beta)', pt: 'Minha caixa (beta)' },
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
            label: { es: 'Alojamientos', en: 'Accommodations', pt: 'Hospedagens' },
            icon: 'AccommodationIcon',
            defaultOpen: true,
            permissions: ['ACCOMMODATION_VIEW_ALL', 'ACCOMMODATION_CREATE'],
            items: [
                {
                    type: 'link',
                    id: 'aloj-list',
                    label: { es: 'Listado', en: 'List', pt: 'Lista' },
                    icon: 'ListIcon',
                    route: '/accommodations',
                    permissions: ['ACCOMMODATION_VIEW_ALL']
                },
                {
                    type: 'link',
                    id: 'aloj-new',
                    label: {
                        es: 'Crear alojamiento',
                        en: 'Create accommodation',
                        pt: 'Criar hospedagem'
                    },
                    icon: 'AddIcon',
                    route: '/accommodations/new',
                    permissions: ['ACCOMMODATION_CREATE']
                },
                { type: 'separator', id: 'sep-aloj-catalogs' },
                {
                    type: 'link',
                    id: 'amenidades',
                    label: { es: 'Amenidades', en: 'Amenities', pt: 'Amenidades' },
                    route: '/content/accommodation-amenities',
                    permissions: ['AMENITY_VIEW']
                },
                {
                    type: 'link',
                    id: 'caracteristicas',
                    label: { es: 'Características', en: 'Features', pt: 'Características' },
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
            label: { es: 'Destinos', en: 'Destinations', pt: 'Destinos' },
            icon: 'DestinationIcon',
            defaultOpen: false,
            permissions: ['DESTINATION_VIEW_ALL', 'DESTINATION_CREATE'],
            items: [
                {
                    type: 'link',
                    id: 'destinos-list',
                    label: { es: 'Listado', en: 'List', pt: 'Lista' },
                    icon: 'ListIcon',
                    route: '/destinations',
                    permissions: ['DESTINATION_VIEW_ALL']
                },
                {
                    type: 'link',
                    id: 'destinos-new',
                    label: { es: 'Crear destino', en: 'Create destination', pt: 'Criar destino' },
                    icon: 'AddIcon',
                    route: '/destinations/new',
                    permissions: ['DESTINATION_CREATE']
                },
                {
                    type: 'link',
                    id: 'atracciones',
                    label: { es: 'Atracciones', en: 'Attractions', pt: 'Atrações' },
                    icon: 'MapIcon',
                    route: '/content/destination-attractions',
                    permissions: ['ATTRACTION_VIEW']
                },
                {
                    type: 'link',
                    id: 'puntos-de-interes',
                    label: {
                        es: 'Puntos de interés',
                        en: 'Points of interest',
                        pt: 'Pontos de interesse'
                    },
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
            label: { es: 'Comer y salir', en: 'Food & nightlife', pt: 'Comer e sair' },
            icon: 'OffersIcon',
            defaultOpen: false,
            permissions: ['VENUE_VIEW_ALL', 'VENUE_CREATE'],
            items: [
                {
                    type: 'link',
                    id: 'venue-list',
                    label: { es: 'Listado', en: 'List', pt: 'Lista' },
                    icon: 'ListIcon',
                    route: '/venues',
                    permissions: ['VENUE_VIEW_ALL']
                },
                {
                    type: 'link',
                    id: 'venue-new',
                    label: {
                        es: 'Nueva ficha de Comer y salir',
                        en: 'New Food & nightlife listing',
                        pt: 'Nova ficha de Comer e sair'
                    },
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
            label: { es: 'Experiencias', en: 'Experiences', pt: 'Experiências' },
            icon: 'OffersIcon',
            defaultOpen: false,
            permissions: ['EXPERIENCE_VIEW_ALL', 'EXPERIENCE_CREATE'],
            items: [
                {
                    type: 'link',
                    id: 'experience-list',
                    label: { es: 'Listado', en: 'List', pt: 'Lista' },
                    icon: 'ListIcon',
                    route: '/experiences',
                    permissions: ['EXPERIENCE_VIEW_ALL']
                },
                {
                    type: 'link',
                    id: 'experience-new',
                    label: {
                        es: 'Nueva experiencia',
                        en: 'New experience',
                        pt: 'Nova experiência'
                    },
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
            label: {
                es: 'Leads de aliados',
                en: 'Alliance leads',
                pt: 'Leads de aliados'
            },
            icon: 'MailIcon',
            route: '/platform/alliance-leads',
            permissions: ['ALLIANCE_LEAD_VIEW_ALL']
        },
        {
            type: 'link',
            id: 'partner-applications',
            label: {
                es: 'Postulaciones de aliados',
                en: 'Partner applications',
                pt: 'Candidaturas de parceiros'
            },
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
            label: {
                es: 'Moderación de Contenido',
                en: 'Content Moderation',
                pt: 'Moderação de Conteúdo'
            },
            icon: 'ShieldIcon',
            defaultOpen: false,
            // OR-gate: user needs at least one of these to see the group
            permissions: ['MODERATION_TERM_VIEW', 'MODERATION_THRESHOLD_VIEW'],
            items: [
                {
                    type: 'link',
                    id: 'mod-terms',
                    label: { es: 'Términos', en: 'Terms', pt: 'Termos' },
                    icon: 'ListIcon',
                    route: '/content/moderation-terms',
                    permissions: ['MODERATION_TERM_VIEW']
                },
                {
                    type: 'link',
                    id: 'mod-thresholds',
                    label: { es: 'Umbrales', en: 'Thresholds', pt: 'Limites' },
                    icon: 'SettingsIcon',
                    route: '/content/moderation-thresholds',
                    permissions: ['MODERATION_THRESHOLD_VIEW']
                }
            ]
        },
        {
            type: 'link',
            id: 'fix-requests',
            label: { es: 'Arreglos pendientes', en: 'Pending fixes', pt: 'Correções pendentes' },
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
            label: { es: 'Blog', en: 'Blog', pt: 'Blog' },
            icon: 'PostIcon',
            defaultOpen: true,
            permissions: ['POST_VIEW_ALL', 'POST_CREATE'],
            items: [
                {
                    type: 'link',
                    id: 'posts-list',
                    label: { es: 'Posts (todos)', en: 'All posts', pt: 'Posts (todos)' },
                    icon: 'ListIcon',
                    route: '/posts',
                    permissions: ['POST_VIEW_ALL']
                },
                {
                    type: 'link',
                    id: 'post-new',
                    label: { es: 'Crear post', en: 'Create post', pt: 'Criar post' },
                    icon: 'AddIcon',
                    route: '/posts/new',
                    permissions: ['POST_CREATE']
                },
                {
                    type: 'link',
                    id: 'post-tags',
                    label: { es: 'Tags de blog', en: 'Blog tags', pt: 'Tags do blog' },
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
            label: { es: 'Eventos', en: 'Events', pt: 'Eventos' },
            icon: 'EventIcon',
            defaultOpen: false,
            permissions: ['EVENT_VIEW_ALL', 'EVENT_CREATE'],
            items: [
                {
                    type: 'link',
                    id: 'eventos-list',
                    label: { es: 'Listado', en: 'List', pt: 'Lista' },
                    icon: 'ListIcon',
                    route: '/events',
                    permissions: ['EVENT_VIEW_ALL']
                },
                {
                    type: 'link',
                    id: 'evento-new',
                    label: { es: 'Crear evento', en: 'Create event', pt: 'Criar evento' },
                    icon: 'AddIcon',
                    route: '/events/new',
                    permissions: ['EVENT_CREATE']
                },
                {
                    type: 'link',
                    id: 'locaciones',
                    label: { es: 'Locaciones', en: 'Locations', pt: 'Locais' },
                    icon: 'EventLocationIcon',
                    route: '/events/locations',
                    permissions: ['EVENT_LOCATION_VIEW', 'EVENT_LOCATION_CREATE']
                },
                {
                    type: 'link',
                    id: 'organizadores',
                    label: { es: 'Organizadores', en: 'Organizers', pt: 'Organizadores' },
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
            label: { es: 'Usuarios', en: 'Users', pt: 'Usuários' },
            icon: 'UsersManagementIcon',
            defaultOpen: true,
            permissions: ['USER_READ_ALL', 'USER_CREATE'],
            items: [
                {
                    type: 'link',
                    id: 'todos-usuarios',
                    label: { es: 'Todos los usuarios', en: 'All users', pt: 'Todos os usuários' },
                    icon: 'ListIcon',
                    route: '/access/users',
                    permissions: ['USER_READ_ALL']
                },
                {
                    type: 'link',
                    id: 'usuario-new',
                    label: { es: 'Invitar usuario', en: 'Invite user', pt: 'Convidar usuário' },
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
            label: { es: 'Conversaciones', en: 'Conversations', pt: 'Conversações' },
            icon: 'ChatIcon',
            defaultOpen: false,
            permissions: ['CONVERSATION_VIEW_OWN', 'CONVERSATION_VIEW_ALL'],
            items: [
                {
                    type: 'link',
                    id: 'conversations-inbox',
                    label: { es: 'Inbox', en: 'Inbox', pt: 'Inbox' },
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
            label: { es: 'Roles y permisos', en: 'Roles & permissions', pt: 'Papéis e permissões' },
            icon: 'RolesIcon',
            defaultOpen: false,
            permissions: ['ACCESS_PERMISSIONS_MANAGE', 'PERMISSION_VIEW'],
            items: [
                {
                    type: 'link',
                    id: 'roles',
                    label: { es: 'Roles', en: 'Roles', pt: 'Papéis' },
                    icon: 'RolesIcon',
                    route: '/access/roles',
                    permissions: ['ACCESS_PERMISSIONS_MANAGE']
                },
                {
                    type: 'link',
                    id: 'permisos',
                    label: {
                        es: 'Permisos (catálogo)',
                        en: 'Permissions (catalog)',
                        pt: 'Permissões (catálogo)'
                    },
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
            label: {
                es: 'Promos para hosts',
                en: 'Host promotions',
                pt: 'Promoções para hosts'
            },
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
            label: { es: 'Patrocinios', en: 'Sponsorships', pt: 'Patrocínios' },
            icon: 'PostSponsorshipIcon',
            defaultOpen: false,
            permissions: ['SPONSORSHIP_VIEW', 'POST_SPONSOR_VIEW'],
            onMissing: 'hide',
            items: [
                {
                    type: 'link',
                    id: 'sponsorships-list',
                    label: {
                        es: 'Patrocinios activos',
                        en: 'Active sponsorships',
                        pt: 'Patrocínios ativos'
                    },
                    icon: 'ListIcon',
                    route: '/billing/sponsorships',
                    permissions: ['SPONSORSHIP_VIEW'],
                    onMissing: 'hide'
                },
                {
                    type: 'link',
                    id: 'sponsors',
                    label: {
                        es: 'Patrocinadores (entidad)',
                        en: 'Sponsors (entity)',
                        pt: 'Patrocinadores (entidade)'
                    },
                    icon: 'PostSponsorIcon',
                    route: '/sponsors',
                    permissions: ['POST_SPONSOR_VIEW'],
                    onMissing: 'hide'
                },
                {
                    type: 'link',
                    id: 'partners',
                    label: {
                        es: 'Partners',
                        en: 'Partners',
                        pt: 'Partners'
                    },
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
            label: { es: 'Tipos de cambio', en: 'Exchange rates', pt: 'Taxas de câmbio' },
            icon: 'DollarSignIcon',
            route: '/billing/exchange-rates',
            permissions: ['EXCHANGE_RATE_VIEW'],
            onMissing: 'hide'
        },
        {
            type: 'link',
            id: 'subscriptions',
            label: { es: 'Suscripciones', en: 'Subscriptions', pt: 'Assinaturas' },
            icon: 'ListIcon',
            route: '/billing/subscriptions',
            permissions: ['BILLING_SUBSCRIPTION_INSPECT'],
            onMissing: 'hide'
        },
        {
            type: 'link',
            id: 'reconciliation-marks',
            label: { es: 'Conciliación', en: 'Reconciliation', pt: 'Conciliação' },
            icon: 'DollarSignIcon',
            route: '/billing/reconciliation',
            permissions: ['BILLING_SUBSCRIPTION_INSPECT'],
            onMissing: 'hide'
        },
        {
            type: 'link',
            id: 'proposed-refunds',
            label: {
                es: 'Devoluciones propuestas',
                en: 'Proposed refunds',
                pt: 'Reembolsos propostos'
            },
            icon: 'DollarSignIcon',
            route: '/billing/reconciliation/refunds',
            permissions: ['BILLING_REFUND'],
            onMissing: 'hide'
        },
        {
            type: 'link',
            id: 'promo-codes',
            label: { es: 'Códigos promocionales', en: 'Promo codes', pt: 'Códigos promocionais' },
            icon: 'CouponsIcon',
            route: '/billing/promo-codes',
            permissions: ['BILLING_MANAGE_PROMO_CODES'],
            onMissing: 'hide'
        },
        {
            type: 'link',
            id: 'referrals',
            label: { es: 'Referidos', en: 'Referrals', pt: 'Indicações' },
            icon: 'UsersIcon',
            route: '/billing/referrals',
            permissions: ['BILLING_MANAGE_REFERRALS'],
            onMissing: 'hide'
        },
        {
            type: 'link',
            id: 'deadlines',
            label: { es: 'Plazos', en: 'Deadlines', pt: 'Prazos' },
            icon: 'ClockIcon',
            route: '/billing/deadlines',
            permissions: ['MAINTENANCE_MODE_WRITE'],
            onMissing: 'hide'
        },
        {
            type: 'link',
            id: 'billing-settings',
            label: { es: 'Configuración', en: 'Settings', pt: 'Configuração' },
            icon: 'SettingsIcon',
            route: '/billing/settings',
            permissions: ['BILLING_SETTINGS_VIEW'],
            onMissing: 'hide'
        },
        {
            type: 'link',
            id: 'plan-catalog',
            label: { es: 'Planes y claves', en: 'Plans and keys', pt: 'Planos e chaves' },
            icon: 'SettingsIcon',
            route: '/billing/plan-catalog',
            permissions: ['MAINTENANCE_MODE_WRITE'],
            onMissing: 'hide'
        },
        {
            type: 'link',
            id: 'plan-migration',
            label: {
                es: 'Migrar plan retirado',
                en: 'Migrate retired plan',
                pt: 'Migrar plano retirado'
            },
            icon: 'SettingsIcon',
            route: '/billing/plan-migration',
            permissions: ['BILLING_MIGRATE_PLAN'],
            onMissing: 'hide'
        },
        {
            type: 'link',
            id: 'addon-catalog',
            label: { es: 'Complementos', en: 'Add-ons', pt: 'Complementos' },
            icon: 'SettingsIcon',
            route: '/billing/addon-catalog',
            permissions: ['BILLING_PUBLISH_ADDON_VERSION'],
            onMissing: 'hide'
        },
        {
            type: 'link',
            id: 'permanent-grants',
            label: { es: 'Grants permanentes', en: 'Permanent grants', pt: 'Grants permanentes' },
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
            label: {
                es: 'Configuración general',
                en: 'General settings',
                pt: 'Configuração geral'
            },
            icon: 'SettingsIcon',
            defaultOpen: true,
            permissions: [
                'SETTINGS_MANAGE',
                'SEO_MANAGE',
                'NOTIFICATION_TEMPLATE_PREVIEW',
                'ANALYTICS_TRACKING_MODE_MANAGE'
            ],
            items: [
                {
                    type: 'link',
                    id: 'seo',
                    label: { es: 'SEO defaults', en: 'SEO defaults', pt: 'SEO padrão' },
                    icon: 'SearchIcon',
                    route: '/platform/configuration/seo',
                    permissions: ['SEO_MANAGE']
                },
                {
                    type: 'link',
                    id: 'qr-codes',
                    label: { es: 'Códigos QR', en: 'QR codes', pt: 'Códigos QR' },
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
                    label: {
                        es: 'Estadísticas públicas',
                        en: 'Public stats',
                        pt: 'Estatísticas públicas'
                    },
                    icon: 'AnalyticsIcon',
                    route: '/platform/public-stats',
                    // Same gate as the route's beforeLoad (the HOS-981 rule).
                    permissions: ['ANALYTICS_TRACKING_MODE_MANAGE'],
                    onMissing: 'hide'
                },
                {
                    type: 'link',
                    id: 'public-stats-links',
                    label: {
                        es: 'Enlaces de estadísticas',
                        en: 'Stats links',
                        pt: 'Links de estatísticas'
                    },
                    icon: 'AnalyticsIcon',
                    route: '/platform/public-stats/links',
                    // Same gate as the route's beforeLoad (the HOS-981 rule).
                    permissions: ['ANALYTICS_TRACKING_MODE_MANAGE'],
                    onMissing: 'hide'
                },
                {
                    type: 'link',
                    id: 'email-previews',
                    label: { es: 'Emails', en: 'Emails', pt: 'E-mails' },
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
                    label: {
                        es: 'Configuración crítica',
                        en: 'Critical settings',
                        pt: 'Configuração crítica'
                    },
                    icon: 'ShieldAlertIcon',
                    route: '/platform/critical',
                    // SUPER_ADMIN-only: gate on a permission ADMIN does NOT hold
                    // (ADMIN has ACCESS_PANEL_ADMIN, so that gate would never hide it).
                    // SYSTEM_MAINTENANCE_MODE is SUPER-exclusive in ROLE_PERMISSIONS.
                    permissions: ['SYSTEM_MAINTENANCE_MODE'],
                    onMissing: 'hide'
                }
            ]
        },
        { type: 'separator', id: 'sep-cache' },
        // ── Cache & deploy ────────────────────────────────────────────────
        {
            type: 'group',
            id: 'cache-deploy',
            label: { es: 'Cache y deploy', en: 'Cache & deploy', pt: 'Cache e deploy' },
            icon: 'RefreshIcon',
            defaultOpen: false,
            permissions: ['REVALIDATION_TRIGGER', 'REVALIDATION_CONFIG_VIEW'],
            items: [
                {
                    type: 'link',
                    id: 'revalidation',
                    label: {
                        es: 'Revalidación ISR',
                        en: 'ISR revalidation',
                        pt: 'Revalidação ISR'
                    },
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
            label: {
                es: 'Direcciones repetidas',
                en: 'Repeated addresses',
                pt: 'Endereços repetidos'
            },
            icon: 'ShieldAlertIcon',
            route: '/platform/location-duplicates',
            permissions: ['LISTING_LOCATION_EXCEPTION_MANAGE'],
            onMissing: 'hide'
        },
        // ── Pedidos de excepción (HOS-2192) ───────────────────────────────
        {
            type: 'link',
            id: 'location-exception-requests',
            label: {
                es: 'Pedidos de excepción',
                en: 'Exception requests',
                pt: 'Pedidos de exceção'
            },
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
            label: { es: 'Tags del sistema', en: 'System tags', pt: 'Tags do sistema' },
            icon: 'TagsIcon',
            defaultOpen: false,
            permissions: ['TAG_SYSTEM_VIEW', 'TAG_INTERNAL_VIEW'],
            items: [
                {
                    type: 'link',
                    id: 'system-tags',
                    label: { es: 'Tags de sistema', en: 'System tags', pt: 'Tags do sistema' },
                    icon: 'TagIcon',
                    route: '/platform/tags/system',
                    permissions: ['TAG_SYSTEM_VIEW']
                },
                {
                    type: 'link',
                    id: 'internal-tags',
                    label: {
                        es: 'Etiquetas internas',
                        en: 'Internal tags',
                        pt: 'Etiquetas internas'
                    },
                    icon: 'TagIcon',
                    route: '/platform/tags/internal',
                    permissions: ['TAG_INTERNAL_VIEW']
                },
                {
                    type: 'link',
                    id: 'user-tag-moderation',
                    label: {
                        es: 'Moderación de tags',
                        en: 'Tag moderation',
                        pt: 'Moderação de tags'
                    },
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
            label: {
                es: 'Operaciones del sistema',
                en: 'System operations',
                pt: 'Operações do sistema'
            },
            icon: 'ClockIcon',
            defaultOpen: false,
            permissions: ['SYSTEM_MAINTENANCE_MODE'],
            onMissing: 'hide',
            items: [
                {
                    type: 'link',
                    id: 'platform-cron',
                    label: {
                        es: 'Tareas programadas',
                        en: 'Scheduled tasks',
                        pt: 'Tarefas agendadas'
                    },
                    icon: 'ClockIcon',
                    route: '/platform/ops/cron',
                    permissions: ['SYSTEM_MAINTENANCE_MODE'],
                    onMissing: 'hide'
                },
                {
                    type: 'link',
                    id: 'platform-app-logs',
                    label: {
                        es: 'Logs de aplicación',
                        en: 'Application logs',
                        pt: 'Logs de aplicação'
                    },
                    icon: 'LogsIcon',
                    route: '/platform/ops/logs',
                    permissions: ['SYSTEM_MAINTENANCE_MODE'],
                    onMissing: 'hide'
                },
                {
                    type: 'link',
                    id: 'platform-cloudinary-usage',
                    label: {
                        es: 'Uso de Cloudinary',
                        en: 'Cloudinary usage',
                        pt: 'Uso do Cloudinary'
                    },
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
            label: { es: 'Integraciones', en: 'Integrations', pt: 'Integrações' },
            icon: 'WebhookIcon',
            route: '/platform/integrations',
            permissions: ['INTEGRATION_CLIENT_VIEW'],
            onMissing: 'hide'
        },
        { type: 'separator', id: 'sep-host-trades' },
        {
            type: 'link',
            id: 'host-trades',
            label: { es: 'Oficios / Proveedores', en: 'Host Trades', pt: 'Ofícios / Fornecedores' },
            icon: 'OffersIcon',
            route: '/platform/host-trades',
            // Exact, because the sibling below lives UNDER this route. Left as
            // a prefix match, both items would light up together on the usage
            // screen. The cost is that the directory stops highlighting on its
            // own detail/new pages, which breadcrumbs already cover.
            exact: true,
            permissions: ['HOST_TRADE_VIEW_ALL']
        },
        {
            type: 'link',
            id: 'host-trade-usages',
            label: {
                es: 'Usos del beneficio',
                en: 'Benefit usages',
                pt: 'Usos do benefício'
            },
            icon: 'OffersIcon',
            route: '/platform/host-trades/usages',
            permissions: ['HOST_TRADE_USAGE_VIEW_ALL']
        },
        {
            type: 'link',
            id: 'host-trade-categories',
            label: {
                es: 'Categorías de proveedores',
                en: 'Provider categories',
                pt: 'Categorias de fornecedores'
            },
            icon: 'OffersIcon',
            route: '/content/host-trade-categories',
            permissions: ['HOST_TRADE_CATEGORY_VIEW']
        },
        {
            type: 'link',
            id: 'partner-types',
            label: {
                es: 'Tipos de partner',
                en: 'Partner types',
                pt: 'Tipos de parceiro'
            },
            icon: 'OffersIcon',
            route: '/content/partner-types',
            permissions: ['PARTNER_TYPE_VIEW']
        },
        { type: 'separator', id: 'sep-ai' },
        // ── Inteligencia Artificial ────────────────────────────────────────
        {
            type: 'link',
            id: 'ai-settings',
            label: {
                es: 'Configuración IA',
                en: 'AI Settings',
                pt: 'Configuração IA'
            },
            icon: 'MetricsIcon',
            route: '/ai/settings',
            permissions: ['AI_SETTINGS_MANAGE'],
            onMissing: 'hide'
        },
        {
            type: 'link',
            id: 'ai-credentials',
            label: {
                es: 'Credenciales IA',
                en: 'AI Credentials',
                pt: 'Credenciais IA'
            },
            icon: 'ShieldIcon',
            route: '/ai/credentials',
            permissions: ['AI_SETTINGS_MANAGE'],
            onMissing: 'hide'
        },
        {
            type: 'link',
            id: 'ai-prompts',
            label: {
                es: 'Prompts IA',
                en: 'AI Prompts',
                pt: 'Prompts IA'
            },
            icon: 'FileTextIcon',
            route: '/ai/prompts',
            permissions: ['AI_SETTINGS_MANAGE'],
            onMissing: 'hide'
        },
        {
            type: 'link',
            id: 'ai-playground',
            label: {
                es: 'Playground IA',
                en: 'AI Playground',
                pt: 'Playground IA'
            },
            icon: 'SparkleIcon',
            route: '/ai/playground',
            permissions: ['AI_SETTINGS_MANAGE'],
            onMissing: 'hide'
        },
        {
            type: 'link',
            id: 'ai-conversations',
            label: {
                es: 'Conversaciones IA',
                en: 'AI Conversations',
                pt: 'Conversas IA'
            },
            icon: 'ChatIcon',
            route: '/ai/conversations',
            permissions: ['AI_CONVERSATION_VIEW_ANY'],
            onMissing: 'hide'
        },
        // HOS-3020: estimated Meta spend of the month and its alert settings.
        {
            type: 'link',
            id: 'ai-whatsapp-spend',
            label: {
                es: 'Gasto de WhatsApp',
                en: 'WhatsApp spend',
                pt: 'Gasto do WhatsApp'
            },
            icon: 'MetricsIcon',
            route: '/ai/whatsapp-spend',
            permissions: ['AI_SETTINGS_MANAGE'],
            onMissing: 'hide'
        },
        // HOS-2939: numbers already linked to another account that ask to be freed.
        {
            type: 'link',
            id: 'ai-whatsapp-link-reviews',
            label: {
                es: 'Vínculos de WhatsApp',
                en: 'WhatsApp links',
                pt: 'Vínculos do WhatsApp'
            },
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
            label: { es: 'Log de auditoría', en: 'Audit log', pt: 'Log de auditoria' },
            icon: 'LogsIcon',
            route: '/platform/ops/audit-logs',
            permissions: ['AUDIT_LOG_VIEW'],
            onMissing: 'hide'
        },
        {
            type: 'link',
            id: 'security-log',
            label: { es: 'Log de seguridad', en: 'Security log', pt: 'Log de segurança' },
            icon: 'ShieldIcon',
            route: '/platform/ops/security-logs',
            permissions: ['SECURITY_LOG_VIEW'],
            onMissing: 'hide'
        },
        // HOS-2349 (D-15): SUPER_ADMIN only; ADMIN lacks MCP_ACTIVITY_VIEW, so hidden.
        {
            type: 'link',
            id: 'mcp-activity',
            label: {
                es: 'Uso de asistentes IA',
                en: 'AI assistant activity',
                pt: 'Uso de assistentes IA'
            },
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
            label: { es: 'Uso del sistema', en: 'System usage', pt: 'Uso do sistema' },
            icon: 'MetricsIcon',
            route: '/analytics/usage',
            permissions: ['ANALYTICS_VIEW']
        },
        {
            type: 'link',
            id: 'analytics-business',
            label: { es: 'Negocio', en: 'Business', pt: 'Negócio' },
            icon: 'StatisticsIcon',
            route: '/analytics/business',
            permissions: ['ANALYTICS_VIEW']
        },
        {
            type: 'link',
            id: 'analytics-views',
            label: { es: 'Vistas', en: 'Views', pt: 'Visualizações' },
            icon: 'EyeIcon',
            route: '/analytics/views',
            permissions: ['ANALYTICS_VIEW']
        },
        { type: 'separator', id: 'sep-debug' },
        // ── Debug — SUPER_ADMIN only (onMissing: 'hide') ─────────────────
        {
            type: 'link',
            id: 'debug',
            label: { es: 'Debug', en: 'Debug', pt: 'Debug' },
            icon: 'DebugIcon',
            route: '/analytics/debug',
            permissions: ['DEBUG_TOOLS_ACCESS'],
            onMissing: 'hide'
        }
    ]
};

// ---------------------------------------------------------------------------
// T-039 — HOST-role sidebars
// ---------------------------------------------------------------------------

/**
 * Mi cuenta sidebar — Personal profile, settings, security, and own tags.
 *
 * SHARED sidebar: accessible from any role via the avatar dropdown topbar menu,
 * but only HOST puts the parent section in their `mainMenu`.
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
            label: { es: 'Mi perfil', en: 'My profile', pt: 'Meu perfil' },
            icon: 'UserIcon',
            route: '/account/profile',
            exact: true,
            permissions: ['USER_VIEW_PROFILE']
        },
        {
            type: 'link',
            id: 'preferencias',
            label: { es: 'Preferencias', en: 'Preferences', pt: 'Preferências' },
            icon: 'SettingsIcon',
            route: '/account/preferences',
            exact: true,
            permissions: ['USER_SETTINGS_UPDATE']
        },
        {
            type: 'link',
            id: 'notificaciones',
            label: { es: 'Notificaciones', en: 'Notifications', pt: 'Notificações' },
            icon: 'BellIcon',
            route: '/account/notifications',
            exact: true,
            permissions: ['USER_SETTINGS_UPDATE']
        },
        {
            type: 'link',
            id: 'seguridad',
            label: { es: 'Seguridad', en: 'Security', pt: 'Segurança' },
            icon: 'ShieldIcon',
            route: '/account/security',
            permissions: ['ACCESS_PANEL_ADMIN']
        },
        {
            type: 'link',
            id: 'mis-datos',
            label: { es: 'Mis datos', en: 'My data', pt: 'Meus dados' },
            icon: 'FileTextIcon',
            route: '/account/data',
            exact: true,
            permissions: ['ACCESS_PANEL_ADMIN']
        },
        {
            type: 'link',
            id: 'mis-tags',
            label: { es: 'Mis tags', en: 'My tags', pt: 'Minhas tags' },
            icon: 'TagsIcon',
            route: '/account/tags',
            exact: true,
            permissions: ['TAG_USER_VIEW_OWN']
        }
    ]
};

/**
 * Mis alojamientos sidebar — HOST accommodation portfolio and creation.
 *
 * Routes verified against `apps/admin/src/routes/_authed/`:
 *   me/accommodations/index.tsx, accommodations/new.tsx
 *
 * @example
 * ```ts
 * import { sidebars } from '@/config/ia/sidebars';
 * const items = sidebars.misAlojamientosSidebar.items; // 2 items
 * ```
 */
const misAlojamientosSidebar: SidebarInput = {
    items: [
        {
            type: 'link',
            id: 'mis-alojamientos-list',
            label: { es: 'Mis alojamientos', en: 'My accommodations', pt: 'Minhas hospedagens' },
            icon: 'AccommodationIcon',
            route: '/me/accommodations',
            exact: true,
            permissions: ['ACCOMMODATION_UPDATE_OWN', 'ACCOMMODATION_VIEW_ALL']
        },
        {
            type: 'link',
            id: 'nuevo-alojamiento',
            label: {
                es: 'Nuevo alojamiento',
                en: 'New accommodation',
                pt: 'Nova hospedagem'
            },
            icon: 'AddIcon',
            route: '/accommodations/new',
            exact: true,
            permissions: ['ACCOMMODATION_CREATE']
        }
    ]
};

/**
 * Consultas sidebar — HOST conversation inbox.
 *
 * Routes verified against `apps/admin/src/routes/_authed/conversations/index.tsx`.
 *
 * @example
 * ```ts
 * import { sidebars } from '@/config/ia/sidebars';
 * const items = sidebars.consultasSidebar.items; // 1 item
 * ```
 */
const consultasSidebar: SidebarInput = {
    items: [
        {
            type: 'link',
            id: 'conversaciones',
            label: { es: 'Conversaciones', en: 'Conversations', pt: 'Conversações' },
            icon: 'ChatIcon',
            route: '/conversations',
            exact: false,
            permissions: ['CONVERSATION_VIEW_OWN']
        }
    ]
};

// ---------------------------------------------------------------------------
// SPEC-254 — marketingSidebar
// ---------------------------------------------------------------------------

/**
 * Marketing sidebar — Social media publishing, campaigns, audiences,
 * hashtags, platform formats, footers, settings, and newsletter.
 *
 * Social items are gated by their respective SOCIAL_* permissions.
 * Newsletter items are migrated from `editorialSidebar` (SPEC-254).
 *
 * @example
 * ```ts
 * import { sidebars } from '@/config/ia/sidebars';
 * const items = sidebars.marketingSidebar.items;
 * ```
 */
const marketingSidebar: SidebarInput = {
    items: [
        {
            type: 'link',
            id: 'social-dashboard',
            label: { es: 'Panel social', en: 'Social dashboard', pt: 'Painel social' },
            icon: 'DashboardIcon',
            route: '/social',
            exact: true,
            permissions: ['SOCIAL_POST_VIEW']
        },
        { type: 'separator', id: 'sep-social' },
        // ── Social ────────────────────────────────────────────────────────
        {
            type: 'group',
            id: 'social',
            label: { es: 'Social', en: 'Social', pt: 'Social' },
            icon: 'PostIcon',
            defaultOpen: true,
            permissions: [
                'SOCIAL_POST_VIEW',
                'SOCIAL_BATCH_MANAGE',
                'SOCIAL_CAMPAIGN_MANAGE',
                'SOCIAL_AUDIENCE_MANAGE',
                'SOCIAL_HASHTAG_VIEW',
                'SOCIAL_PLATFORM_FORMAT_VIEW',
                'SOCIAL_FOOTER_MANAGE',
                'SOCIAL_SETTINGS_MANAGE'
            ],
            items: [
                {
                    type: 'link',
                    id: 'social-posts',
                    label: { es: 'Posts', en: 'Posts', pt: 'Posts' },
                    icon: 'ListIcon',
                    route: '/social/posts',
                    permissions: ['SOCIAL_POST_VIEW']
                },
                {
                    type: 'link',
                    id: 'social-batches',
                    label: { es: 'Lotes', en: 'Batches', pt: 'Lotes' },
                    icon: 'FileTextIcon',
                    route: '/social/batches',
                    permissions: ['SOCIAL_BATCH_MANAGE']
                },
                {
                    type: 'link',
                    id: 'social-campaigns',
                    label: { es: 'Campañas', en: 'Campaigns', pt: 'Campanhas' },
                    icon: 'PromotionsIcon',
                    route: '/social/campaigns',
                    permissions: ['SOCIAL_CAMPAIGN_MANAGE']
                },
                {
                    type: 'link',
                    id: 'social-audiences',
                    label: { es: 'Audiencias', en: 'Audiences', pt: 'Audiências' },
                    icon: 'UsersIcon',
                    route: '/social/audiences',
                    permissions: ['SOCIAL_AUDIENCE_MANAGE']
                },
                {
                    type: 'link',
                    id: 'social-hashtags',
                    label: { es: 'Hashtags', en: 'Hashtags', pt: 'Hashtags' },
                    icon: 'TagIcon',
                    route: '/social/hashtags',
                    permissions: ['SOCIAL_HASHTAG_VIEW']
                },
                {
                    type: 'link',
                    id: 'social-platform-formats',
                    label: {
                        es: 'Formatos de plataforma',
                        en: 'Platform formats',
                        pt: 'Formatos de plataforma'
                    },
                    icon: 'EyeIcon',
                    route: '/social/platform-formats',
                    permissions: ['SOCIAL_PLATFORM_FORMAT_VIEW']
                },
                {
                    type: 'link',
                    id: 'social-footers',
                    label: { es: 'Pies de página', en: 'Footers', pt: 'Rodapés' },
                    icon: 'FileTextIcon',
                    route: '/social/footers',
                    permissions: ['SOCIAL_FOOTER_MANAGE']
                },
                {
                    type: 'link',
                    id: 'social-settings',
                    label: { es: 'Configuración', en: 'Settings', pt: 'Configurações' },
                    icon: 'SettingsIcon',
                    route: '/social/settings',
                    permissions: ['SOCIAL_SETTINGS_MANAGE']
                },
                {
                    type: 'link',
                    id: 'social-credentials',
                    label: {
                        es: 'Credenciales',
                        en: 'Credentials',
                        pt: 'Credenciais'
                    },
                    icon: 'ShieldIcon',
                    route: '/social/credentials',
                    permissions: ['SOCIAL_SETTINGS_MANAGE'],
                    onMissing: 'hide'
                },
                {
                    type: 'link',
                    id: 'social-integration-config',
                    label: {
                        es: 'Exportar configuración',
                        en: 'Integration config export',
                        pt: 'Exportar configuração'
                    },
                    icon: 'WebhookIcon',
                    route: '/social/integration-config',
                    permissions: ['SOCIAL_SETTINGS_MANAGE'],
                    onMissing: 'hide'
                }
            ]
        },
        { type: 'separator', id: 'sep-newsletter-mk' },
        // ── Newsletter ────────────────────────────────────────────────────
        {
            type: 'group',
            id: 'newsletter',
            label: { es: 'Newsletter', en: 'Newsletter', pt: 'Newsletter' },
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
                    label: { es: 'Campañas', en: 'Campaigns', pt: 'Campanhas' },
                    icon: 'ListIcon',
                    route: '/newsletter/campaigns',
                    permissions: ['NEWSLETTER_CAMPAIGN_VIEW']
                },
                {
                    type: 'link',
                    id: 'campana-new',
                    label: { es: 'Crear campaña', en: 'Create campaign', pt: 'Criar campanha' },
                    icon: 'AddIcon',
                    route: '/newsletter/campaigns/new',
                    permissions: ['NEWSLETTER_CAMPAIGN_WRITE']
                },
                {
                    type: 'link',
                    id: 'suscriptores',
                    label: { es: 'Suscriptores', en: 'Subscribers', pt: 'Assinantes' },
                    icon: 'UsersIcon',
                    route: '/newsletter/subscribers',
                    permissions: ['NEWSLETTER_SUBSCRIBER_VIEW']
                },
                {
                    type: 'link',
                    id: 'plantillas-recurrentes',
                    label: {
                        es: 'Plantillas recurrentes',
                        en: 'Recurring templates',
                        pt: 'Modelos recorrentes'
                    },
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
            label: { es: 'Correos directos', en: 'Direct emails', pt: 'E-mails diretos' },
            icon: 'MailIcon',
            defaultOpen: false,
            permissions: ['DIRECT_EMAIL_VIEW'],
            items: [
                {
                    type: 'link',
                    id: 'direct-emails-history',
                    label: { es: 'Historial', en: 'History', pt: 'Histórico' },
                    icon: 'ListIcon',
                    route: '/direct-emails',
                    exact: true,
                    permissions: ['DIRECT_EMAIL_VIEW']
                },
                {
                    type: 'link',
                    id: 'direct-emails-new',
                    label: { es: 'Nuevo correo', en: 'New email', pt: 'Novo e-mail' },
                    icon: 'AddIcon',
                    route: '/direct-emails/new',
                    permissions: ['DIRECT_EMAIL_SEND']
                },
                {
                    type: 'link',
                    id: 'direct-emails-templates',
                    label: { es: 'Plantillas', en: 'Templates', pt: 'Modelos' },
                    icon: 'FileTextIcon',
                    route: '/direct-emails/templates',
                    permissions: ['DIRECT_EMAIL_VIEW']
                },
                {
                    type: 'link',
                    id: 'direct-emails-suppressions',
                    label: { es: 'Bajas', en: 'Suppressions', pt: 'Descadastros' },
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
 * Registry of all 12 admin sidebars (7 original + 4 HOST + 1 Marketing), keyed by canonical sidebar ID.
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
    miCuentaSidebar,
    misAlojamientosSidebar,
    consultasSidebar
};
