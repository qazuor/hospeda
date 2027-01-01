import { PermissionEnum as P } from '@repo/schemas';

const screens = [
    {
        old: ['ai', 'whatsapp-link-reviews'],
        slug: 'vinculos-whatsapp',
        itemId: 'ai-whatsapp-link-reviews',
        title: 'admin-pages.whatsappLinkReviews.title',
        permission: P.WHATSAPP_LINK_REVIEW_MANAGE,
        denied: '/auth/forbidden',
        filter: 'select'
    },
    {
        old: ['content', 'fix-requests'],
        slug: 'arreglos',
        itemId: 'fix-requests',
        title: 'admin-entities.fixRequestList.title',
        permission: P.LISTING_MODERATE,
        denied: '/auth/forbidden',
        query: '?ownerReported=yes',
        search: { ownerReported: 'yes' }
    },
    {
        old: ['platform', 'location-duplicates'],
        slug: 'direcciones-repetidas',
        itemId: 'location-duplicates',
        title: 'admin-pages.locationDuplicates.title',
        permission: P.LISTING_LOCATION_EXCEPTION_MANAGE,
        denied: '/pendientes'
    },
    {
        old: ['platform', 'location-exception-requests'],
        slug: 'excepciones-de-ubicacion',
        itemId: 'location-exception-requests',
        title: 'admin-pages.locationExceptionRequests.title',
        permission: P.LISTING_LOCATION_EXCEPTION_MANAGE,
        denied: '/pendientes',
        query: '?vertical=venues',
        search: { vertical: 'venues' }
    }
];

/** Existing screens now mounted in Pending Work. */
export const pendingCases = screens.map(({ old, slug, permission, ...screen }) => ({
    ...screen,
    sheet: 'F6.11b',
    sectionId: 'pendientes',
    deniedPermissions: [permission],
    oldPath: `/${old.join('/')}`,
    path: `/pendientes/${slug}`,
    routeId: `/_authed/pendientes/${slug}/`
}));
