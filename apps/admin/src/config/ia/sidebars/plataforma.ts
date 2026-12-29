import type { SidebarInput } from './sidebar-input';

/** Infrastructure, operational records, metrics and platform settings. */
export const plataformaSidebar: SidebarInput = {
    items: [
        {
            type: 'group',
            id: 'system-ops',
            label: 'Operación',
            icon: 'ClockIcon',
            defaultOpen: true,
            onMissing: 'hide',
            items: [
                {
                    type: 'link',
                    id: 'platform-cron',
                    label: 'Tareas',
                    icon: 'ClockIcon',
                    route: '/platform/ops/cron',
                    permissions: ['SYSTEM_MAINTENANCE_MODE'],
                    onMissing: 'hide'
                },
                {
                    type: 'link',
                    id: 'platform-app-logs',
                    label: 'Logs',
                    icon: 'LogsIcon',
                    route: '/platform/ops/logs',
                    permissions: ['SYSTEM_MAINTENANCE_MODE'],
                    onMissing: 'hide'
                },
                {
                    type: 'link',
                    id: 'integrations',
                    label: 'Integraciones',
                    icon: 'WebhookIcon',
                    route: '/platform/integrations',
                    permissions: ['INTEGRATION_CLIENT_VIEW'],
                    onMissing: 'hide'
                },
                {
                    type: 'link',
                    id: 'platform-cloudinary-usage',
                    label: 'Cloudinary',
                    icon: 'MetricsIcon',
                    route: '/platform/ops/cloudinary',
                    permissions: ['SYSTEM_MAINTENANCE_MODE'],
                    onMissing: 'hide'
                },
                {
                    type: 'link',
                    id: 'revalidation',
                    label: 'Caché',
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
        {
            type: 'group',
            id: 'registro',
            label: 'Registro',
            icon: 'LogsIcon',
            defaultOpen: true,
            onMissing: 'hide',
            items: [
                {
                    type: 'link',
                    id: 'audit-log',
                    label: 'Auditoría',
                    icon: 'LogsIcon',
                    route: '/platform/ops/audit-logs',
                    permissions: ['AUDIT_LOG_VIEW'],
                    onMissing: 'hide'
                },
                {
                    type: 'link',
                    id: 'security-log',
                    label: 'Seguridad',
                    icon: 'ShieldIcon',
                    route: '/platform/ops/security-logs',
                    permissions: ['SECURITY_LOG_VIEW'],
                    onMissing: 'hide'
                },
                {
                    type: 'link',
                    id: 'mcp-activity',
                    label: 'Actividad de asistentes',
                    icon: 'LogsIcon',
                    route: '/platform/ops/mcp-activity',
                    permissions: ['MCP_ACTIVITY_VIEW'],
                    onMissing: 'hide'
                }
            ]
        },
        {
            type: 'group',
            id: 'metricas',
            label: 'Métricas',
            icon: 'MetricsIcon',
            defaultOpen: true,
            onMissing: 'hide',
            items: [
                {
                    type: 'link',
                    id: 'analytics-usage',
                    label: 'Uso',
                    icon: 'MetricsIcon',
                    route: '/analytics/usage',
                    permissions: ['ANALYTICS_VIEW'],
                    onMissing: 'hide'
                },
                {
                    type: 'link',
                    id: 'analytics-views',
                    label: 'Vistas',
                    icon: 'EyeIcon',
                    route: '/analytics/views',
                    permissions: ['ANALYTICS_VIEW'],
                    onMissing: 'hide'
                },
                {
                    type: 'link',
                    id: 'debug',
                    label: 'Diagnóstico',
                    icon: 'DebugIcon',
                    route: '/analytics/debug',
                    permissions: ['DEBUG_TOOLS_ACCESS'],
                    aliases: ['Debug'],
                    onMissing: 'hide'
                },
                {
                    type: 'link',
                    id: 'public-stats',
                    label: 'Estadísticas públicas',
                    icon: 'AnalyticsIcon',
                    route: '/platform/public-stats',
                    permissions: ['ANALYTICS_TRACKING_MODE_MANAGE'],
                    onMissing: 'hide'
                },
                {
                    type: 'link',
                    id: 'public-stats-links',
                    label: 'Enlaces',
                    icon: 'AnalyticsIcon',
                    route: '/platform/public-stats/links',
                    permissions: ['ANALYTICS_TRACKING_MODE_MANAGE'],
                    onMissing: 'hide'
                }
            ]
        },
        {
            type: 'group',
            id: 'config-general',
            label: 'Configuración',
            icon: 'SettingsIcon',
            defaultOpen: true,
            onMissing: 'hide',
            items: [
                {
                    type: 'link',
                    id: 'critical-settings',
                    label: 'Ajustes críticos',
                    icon: 'ShieldAlertIcon',
                    route: '/platform/critical',
                    permissions: ['SYSTEM_MAINTENANCE_MODE'],
                    onMissing: 'hide'
                },
                {
                    type: 'link',
                    id: 'seo',
                    label: 'SEO',
                    icon: 'SearchIcon',
                    route: '/platform/configuration/seo',
                    permissions: ['SETTINGS_GENERAL_VIEW'],
                    onMissing: 'hide'
                },
                {
                    type: 'link',
                    id: 'feature-flags',
                    label: 'Funciones (flags)',
                    icon: 'SettingsIcon',
                    route: '/platform/feature-flags',
                    permissions: ['FEATURE_FLAG_MANAGE'],
                    onMissing: 'hide'
                },
                {
                    type: 'link',
                    id: 'mod-terms',
                    label: 'Términos de moderación',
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
                },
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
                    label: 'Permisos',
                    icon: 'PermissionsIcon',
                    route: '/access/permissions',
                    permissions: ['ACCESS_PERMISSIONS_MANAGE', 'PERMISSION_VIEW'],
                    onMissing: 'hide'
                }
            ]
        }
    ]
};
