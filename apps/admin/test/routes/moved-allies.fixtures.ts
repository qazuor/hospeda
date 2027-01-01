import { PermissionEnum as P } from '@repo/schemas';

const example = 'example';
const listTitle = 'admin-entities.list.title';
const recordTitle = 'Example record';
const editTitle = 'admin-common.entityPage.editTitle';
/** Where the panel gate (`ACCESS_PANEL_ADMIN`) and the route `beforeLoad` checks send the reader. */
const forbidden = '/auth/forbidden';
/** Where `RoutePermissionGuard` sends the reader. */
const dashboard = '/pendientes';

interface Screen {
    /** Old address as segments: a negative fixture, not a link. */
    readonly old: readonly string[];
    readonly route: string;
    readonly itemId: string;
    readonly title: string;
    readonly permission: P;
    readonly denied: string;
    readonly query?: string;
    readonly search?: Readonly<Record<string, string>>;
    /** A control that only shows when the screen received the filter. */
    readonly filter?: string;
}

const hostTrades: readonly Screen[] = [
    {
        old: ['content', 'host-trade-categories'],
        route: '/oficios/categorias/',
        itemId: 'host-trade-categories',
        title: 'Categorías de oficios',
        permission: P.HOST_TRADE_CATEGORY_VIEW,
        denied: forbidden
    },
    {
        old: ['platform', 'host-trades'],
        route: '/oficios/',
        itemId: 'host-trades',
        title: listTitle,
        permission: P.ACCESS_PANEL_ADMIN,
        denied: forbidden,
        query: '?q=sample',
        search: { q: 'sample' },
        filter: 'input[value="sample"]'
    },
    {
        old: ['platform', 'host-trades', example],
        route: '/oficios/$id',
        itemId: 'host-trades',
        title: recordTitle,
        permission: P.ACCESS_PANEL_ADMIN,
        denied: forbidden
    },
    {
        old: ['platform', 'host-trades', example, 'edit'],
        route: '/oficios/$id_/edit',
        itemId: 'host-trades',
        title: editTitle,
        permission: P.HOST_TRADE_UPDATE,
        denied: dashboard
    },
    {
        old: ['platform', 'host-trades', 'new'],
        route: '/oficios/new',
        itemId: 'host-trades',
        title: 'admin-entities.hostTrade.create.title',
        permission: P.HOST_TRADE_CREATE,
        denied: dashboard
    },
    {
        old: ['platform', 'host-trades', 'moderation'],
        route: '/oficios/moderacion/',
        itemId: 'host-trade-moderation',
        title: 'host-trades.moderation.title',
        permission: P.HOST_TRADE_REVIEW_VIEW_ALL,
        denied: dashboard,
        query: '?estado=PENDING',
        search: { estado: 'PENDING' }
    },
    {
        old: ['platform', 'host-trades', 'usages'],
        route: '/oficios/usos/',
        itemId: 'host-trade-usages',
        title: 'admin-pages.hostTradeUsages.title',
        permission: P.HOST_TRADE_USAGE_VIEW_ALL,
        denied: dashboard
    }
];

const sponsors: readonly Screen[] = [
    {
        old: ['billing', 'sponsorships'],
        route: '/patrocinios',
        itemId: 'sponsorships-list',
        title: 'admin-billing.sponsorships.title',
        permission: P.SPONSORSHIP_VIEW,
        denied: forbidden
    },
    {
        old: ['sponsors'],
        route: '/patrocinadores/',
        itemId: 'sponsors',
        title: listTitle,
        permission: P.ACCESS_PANEL_ADMIN,
        denied: forbidden,
        query: '?q=sample',
        search: { q: 'sample' },
        filter: 'input[value="sample"]'
    },
    {
        old: ['sponsors', example],
        route: '/patrocinadores/$id',
        itemId: 'sponsors',
        title: recordTitle,
        permission: P.ACCESS_PANEL_ADMIN,
        denied: forbidden
    },
    {
        old: ['sponsors', example, 'edit'],
        route: '/patrocinadores/$id_/edit',
        itemId: 'sponsors',
        title: editTitle,
        permission: P.POST_SPONSOR_UPDATE,
        denied: dashboard
    },
    {
        old: ['sponsors', 'new'],
        route: '/patrocinadores/new',
        itemId: 'sponsors',
        title: 'admin-entities.list.new',
        permission: P.POST_SPONSOR_CREATE,
        denied: dashboard
    }
];

const partners: readonly Screen[] = [
    {
        old: ['partners'],
        route: '/aliados/',
        itemId: 'partners',
        title: listTitle,
        permission: P.ACCESS_PANEL_ADMIN,
        denied: forbidden,
        query: '?q=sample',
        search: { q: 'sample' },
        filter: 'input[value="sample"]'
    },
    {
        old: ['partners', example],
        route: '/aliados/$id',
        itemId: 'partners',
        title: recordTitle,
        permission: P.PARTNER_MANAGE,
        denied: dashboard
    },
    {
        old: ['partners', example, 'edit'],
        route: '/aliados/$id_/edit',
        itemId: 'partners',
        title: 'Editar partner',
        permission: P.PARTNER_MANAGE,
        denied: dashboard
    },
    {
        old: ['partners', 'new'],
        route: '/aliados/new',
        itemId: 'partners',
        title: 'Nuevo aliado',
        permission: P.PARTNER_MANAGE,
        denied: dashboard
    },
    {
        old: ['content', 'partner-types'],
        route: '/aliados/tipos/',
        itemId: 'partner-types',
        title: 'Tipos de aliado',
        permission: P.PARTNER_TYPE_VIEW,
        denied: forbidden
    },
    {
        old: ['platform', 'alliance-leads'],
        route: '/aliados/contactos/',
        itemId: 'alliance-leads',
        title: 'Contactos de aliados',
        permission: P.ALLIANCE_LEAD_VIEW_ALL,
        denied: forbidden,
        query: '?unresolved=true'
    },
    {
        old: ['platform', 'partner-applications'],
        route: '/aliados/postulaciones/',
        itemId: 'partner-applications',
        title: 'Postulaciones',
        permission: P.PARTNER_RESOLVE_APPLICATION,
        denied: forbidden,
        filter: '[aria-selected="true"]'
    }
];

const families = [
    { sheet: 'F6.9f', screens: partners },
    { sheet: 'F6.9g', screens: hostTrades },
    { sheet: 'F6.9h', screens: sponsors }
] as const;

/** The routes introduced by the host trades and sponsors migration. */
export const alliesCases = families.flatMap(({ sheet, screens }) =>
    screens.map(({ old, route, permission, ...screen }) => ({
        ...screen,
        sheet,
        sectionId: 'clientes',
        deniedPermissions: [permission],
        oldPath: `/${old.join('/')}`,
        path: `/clientes${route.replace(/\$id_?/, example).replace(/\/$/, '')}`,
        routeId: `/_authed/clientes${route}`
    }))
);
