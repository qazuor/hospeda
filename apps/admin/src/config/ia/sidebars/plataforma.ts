import type { SidebarInput } from './sidebar-input';

/**
 * Plataforma sidebar — Settings, SEO, cache/ISR, cron, webhooks, logs, audit.
 *
 * Item 6.7 (Configuración crítica) is SUPER_ADMIN-only. It and 6.8 (Auditoría,
 * which ADMIN sees since HOS-4498) use `onMissing: 'hide'`.
 *
 * @example
 * ```ts
 * import { sidebars } from '@/config/ia/sidebars';
 * const crit = sidebars.plataformaSidebar.items; // includes critical-config (hidden for ADMIN)
 * ```
 */
export const plataformaSidebar: SidebarInput = {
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
                'SETTINGS_GENERAL_VIEW',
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
                    // What the platform-settings API demands (HOS-4498): SUPER_ADMIN only.
                    permissions: ['SETTINGS_GENERAL_VIEW'],
                    onMissing: 'hide'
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
                    ],
                    aliases: ['ISR', 'cache']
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
        {
            type: 'link',
            id: 'fix-requests',
            label: 'Arreglos pendientes',
            icon: 'ListIcon',
            route: '/content/fix-requests',
            permissions: ['LISTING_MODERATE'],
            onMissing: 'hide'
        },
        { type: 'separator', id: 'sep-content-moderation' },
        {
            type: 'group',
            id: 'content-moderation',
            label: 'Moderación de contenido',
            icon: 'ShieldIcon',
            defaultOpen: false,
            // OR-gate: user needs at least one of these to see the group
            permissions: ['MODERATION_TERM_VIEW', 'MODERATION_THRESHOLD_VIEW'],
            items: [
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
        // ── Auditoría (onMissing: 'hide') ─────────────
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
        // HOS-2349 (D-15): gated on its own permission, which ADMIN holds since HOS-4498.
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
