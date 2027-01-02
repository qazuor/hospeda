import { PermissionEnum as P } from '@repo/schemas';

const example = 'example';
const userId = '5b0c6f7e-3f0a-4a53-9a55-0c2a3f1f7d11';
const listTitle = 'admin-entities.list.title';

interface Screen {
    /** Old address as segments: a negative fixture, not a link. */
    readonly old: readonly string[];
    readonly route: string;
    readonly itemId: string;
    readonly title: string;
    readonly permission: P;
    readonly query?: string;
    readonly search?: Readonly<Record<string, string>>;
    /** A control that only shows when the screen received the filter. */
    readonly filter?: string;
}

const reconciliation: readonly Screen[] = [
    {
        old: ['billing', 'reconciliation'],
        route: '/conciliacion/',
        itemId: 'reconciliation-marks',
        title: 'admin-billing.reconciliationMarks.title',
        permission: P.BILLING_SUBSCRIPTION_INSPECT
    },
    {
        old: ['billing', 'reconciliation', example, 'events'],
        route: '/conciliacion/$markId/events',
        itemId: 'reconciliation-marks',
        title: 'admin-billing.reconciliationMarks.eventsTitle',
        permission: P.BILLING_SUBSCRIPTION_INSPECT
    },
    {
        old: ['billing', 'reconciliation', 'refunds'],
        route: '/devoluciones',
        itemId: 'proposed-refunds',
        title: 'Devoluciones',
        permission: P.BILLING_REFUND
    }
];

const plans: readonly Screen[] = [
    {
        old: ['billing', 'addon-catalog'],
        route: '/complementos',
        itemId: 'addon-catalog',
        title: 'admin-billing.addonCatalogEditor.title',
        permission: P.BILLING_PUBLISH_ADDON_VERSION
    },
    {
        old: ['billing', 'deadlines'],
        route: '/plazos',
        itemId: 'deadlines',
        title: 'admin-billing.deadlinesEditor.title',
        permission: P.MAINTENANCE_MODE_WRITE
    },
    {
        old: ['billing', 'plan-catalog'],
        route: '/planes',
        itemId: 'plan-catalog',
        title: 'Planes',
        permission: P.MAINTENANCE_MODE_WRITE
    },
    {
        old: ['billing', 'plan-migration'],
        route: '/migracion-de-planes',
        itemId: 'plan-migration',
        title: 'Migración de planes',
        permission: P.BILLING_MIGRATE_PLAN
    },
    {
        old: ['billing', 'settings'],
        route: '/ajustes-de-cobro',
        itemId: 'billing-settings',
        title: 'Ajustes de cobro',
        permission: P.BILLING_SETTINGS_VIEW
    }
];

const benefits: readonly Screen[] = [
    {
        old: ['billing', 'exchange-rates'],
        route: '/cotizaciones',
        itemId: 'exchange-rates',
        title: 'Cotizaciones',
        permission: P.EXCHANGE_RATE_VIEW
    },
    {
        old: ['billing', 'owner-promotions'],
        route: '/promociones',
        itemId: 'owner-promotions',
        title: 'Promociones',
        permission: P.OWNER_PROMOTION_VIEW
    },
    {
        old: ['billing', 'permanent-grants'],
        route: '/accesos-permanentes',
        itemId: 'permanent-grants',
        title: 'Accesos permanentes',
        permission: P.BILLING_GRANT_COMPLIMENTARY,
        query: `?userId=${userId}`,
        search: { userId },
        filter: '[data-testid="permanent-grant-live"]'
    },
    {
        old: ['billing', 'promo-codes'],
        route: '/codigos-promocionales',
        itemId: 'promo-codes',
        title: 'admin-billing.promoCodes.editor.title',
        permission: P.BILLING_MANAGE_PROMO_CODES
    },
    {
        old: ['billing', 'referrals'],
        route: '/referidos',
        itemId: 'referrals',
        title: 'admin-billing.referrals.title',
        permission: P.BILLING_MANAGE_REFERRALS
    }
];

const operations: readonly Screen[] = [
    {
        old: ['platform', 'integrations'],
        route: '/integraciones/',
        itemId: 'integrations',
        title: 'admin-integrations.title',
        permission: P.INTEGRATION_CLIENT_VIEW,
        query: '?solapa=entregas&estado=dead',
        search: { solapa: 'entregas', estado: 'dead' },
        filter: '[data-testid="integration-delivery-status"]'
    },
    {
        old: ['platform', 'integrations', example],
        route: '/integraciones/$id',
        itemId: 'integrations',
        title: 'admin-integrations.title',
        permission: P.INTEGRATION_CLIENT_VIEW
    },
    {
        old: ['platform', 'ops', 'audit-logs'],
        route: '/auditoria',
        itemId: 'audit-log',
        title: 'admin-pages.auditChanges.title',
        permission: P.AUDIT_LOG_VIEW,
        query: `?actorId=${userId}`,
        search: { actorId: userId }
    },
    {
        old: ['platform', 'ops', 'cloudinary'],
        route: '/cloudinary',
        itemId: 'platform-cloudinary-usage',
        title: 'admin-pages.cloudinaryUsage.title',
        permission: P.SYSTEM_MAINTENANCE_MODE
    },
    {
        old: ['platform', 'ops', 'cron'],
        route: '/tareas',
        itemId: 'platform-cron',
        title: 'admin-billing.cron.title',
        permission: P.SYSTEM_MAINTENANCE_MODE,
        query: '?estado=con-fallas',
        search: { estado: 'con-fallas' },
        // «See all» only shows while the list is reduced to the failed jobs.
        filter: 'main a[href="/plataforma/tareas"].underline'
    },
    {
        old: ['platform', 'ops', 'logs'],
        route: '/logs',
        itemId: 'platform-app-logs',
        title: listTitle,
        permission: P.SYSTEM_MAINTENANCE_MODE,
        query: '?level=ERROR',
        search: { level: 'ERROR' }
    },
    {
        old: ['platform', 'ops', 'mcp-activity'],
        route: '/actividad-mcp',
        itemId: 'mcp-activity',
        title: listTitle,
        permission: P.MCP_ACTIVITY_VIEW,
        query: '?tool=sample',
        search: { tool: 'sample' }
    },
    {
        old: ['platform', 'ops', 'security-logs'],
        route: '/seguridad',
        itemId: 'security-log',
        title: listTitle,
        permission: P.SECURITY_LOG_VIEW,
        query: `?actorId=${userId}`,
        search: { actorId: userId }
    }
];

const families = [
    { sheet: 'F6.9c', sectionId: 'clientes', screens: reconciliation },
    { sheet: 'F6.9d', sectionId: 'clientes', screens: plans },
    { sheet: 'F6.9e', sectionId: 'clientes', screens: benefits },
    { sheet: 'F6.10a', sectionId: 'plataforma', screens: operations }
] as const;

/** The routes introduced by the billing and platform operations migration. */
export const billingAndOperationsCases = families.flatMap(({ sheet, sectionId, screens }) =>
    screens.map(({ old, route, permission, ...screen }) => ({
        ...screen,
        sheet,
        sectionId,
        deniedPermissions: [permission],
        denied: '/auth/forbidden',
        oldPath: `/${old.join('/')}`,
        path: `/${sectionId}${route.replace(/\$(id|markId)/, example).replace(/\/$/, '')}`,
        routeId: `/_authed/${sectionId}${route}`
    }))
);
