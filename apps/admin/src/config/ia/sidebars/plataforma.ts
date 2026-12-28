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
                'ANALYTICS_TRACKING_MODE_MANAGE',
                'SYSTEM_MAINTENANCE_MODE'
            ],
            onMissing: 'hide',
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
                    id: 'critical-settings',
                    label: 'Configuración crítica',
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
            label: 'Cache y deploy',
            icon: 'RefreshIcon',
            defaultOpen: false,
            permissions: ['REVALIDATION_TRIGGER', 'REVALIDATION_CONFIG_VIEW'],
            onMissing: 'hide',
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
                    aliases: ['ISR', 'cache'],
                    onMissing: 'hide'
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
            onMissing: 'hide',
            items: [
                {
                    type: 'link',
                    id: 'mod-terms',
                    label: 'Términos',
                    icon: 'ListIcon',
                    route: '/content/moderation-terms',
                    permissions: ['MODERATION_TERM_VIEW'],
                    onMissing: 'hide'
                },
                {
                    type: 'link',
                    id: 'mod-thresholds',
                    label: 'Umbrales',
                    icon: 'SettingsIcon',
                    route: '/content/moderation-thresholds',
                    permissions: ['MODERATION_THRESHOLD_VIEW'],
                    onMissing: 'hide'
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
        { type: 'separator', id: 'sep-conversaciones' },
        // Consultas waits here for F6.2d, which moves it to Pendientes.
        {
            type: 'link',
            id: 'conversations-inbox',
            label: 'Consultas',
            icon: 'MailIcon',
            route: '/conversations',
            permissions: ['CONVERSATION_VIEW_OWN', 'CONVERSATION_VIEW_ALL'],
            onMissing: 'hide',
            aliases: ['Conversaciones', 'Inbox']
        },
        { type: 'separator', id: 'sep-roles' },
        {
            type: 'group',
            id: 'roles-permisos',
            label: 'Roles y permisos',
            icon: 'RolesIcon',
            defaultOpen: false,
            onMissing: 'hide',
            items: [
                {
                    type: 'link',
                    id: 'roles',
                    label: 'Roles',
                    icon: 'RolesIcon',
                    route: '/access/roles',
                    permissions: ['ACCESS_PERMISSIONS_MANAGE'],
                    onMissing: 'hide'
                },
                {
                    type: 'link',
                    id: 'permisos',
                    label: 'Permisos (catálogo)',
                    icon: 'PermissionsIcon',
                    route: '/access/permissions',
                    permissions: ['ACCESS_PERMISSIONS_MANAGE', 'PERMISSION_VIEW'],
                    onMissing: 'hide'
                }
            ]
        },
        { type: 'separator', id: 'sep-whatsapp' },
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
