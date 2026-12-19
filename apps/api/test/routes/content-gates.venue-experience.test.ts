import {
    ExperienceTypeEnum,
    PermissionEnum,
    PublicationStatusEnum,
    RoleEnum,
    ServiceErrorCode,
    VenueTypeEnum,
    VerticalEnum
} from '@repo/schemas';
import { rehydrateEffectiveSet } from '@repo/verticals';
import { Hono } from 'hono';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { protectedAddExperienceFaqRoute } from '../../src/routes/experience/protected/addFaq';
import { protectedAddExperienceFeaturedMediaRoute } from '../../src/routes/experience/protected/addFeaturedMedia';
import { protectedAddExperienceMediaRoute } from '../../src/routes/experience/protected/addMedia';
import { protectedGetExperienceBrochureRoute } from '../../src/routes/experience/protected/brochure';
import {
    protectedGetExperienceCertificatePdfRoute,
    protectedIssueExperienceCertificateRoute,
    protectedListExperienceCertificatesRoute
} from '../../src/routes/experience/protected/certificates';
import { protectedCreateExperienceListingRoute } from '../../src/routes/experience/protected/create';
import { protectedPatchExperienceRoute } from '../../src/routes/experience/protected/patch';
import { protectedRemoveExperienceFaqRoute } from '../../src/routes/experience/protected/removeFaq';
import { protectedRemoveExperienceMediaRoute } from '../../src/routes/experience/protected/removeMedia';
import { protectedReorderExperienceFaqsRoute } from '../../src/routes/experience/protected/reorderFaqs';
import { protectedReorderExperienceMediaRoute } from '../../src/routes/experience/protected/reorderMedia';
import { protectedSetFeaturedExperienceMediaRoute } from '../../src/routes/experience/protected/setFeaturedMedia';
import { protectedUpdateExperienceFaqRoute } from '../../src/routes/experience/protected/updateFaq';
import { protectedUpdateExperienceMediaRoute } from '../../src/routes/experience/protected/updateMedia';
import { protectedAddVenueFaqRoute } from '../../src/routes/venue/protected/addFaq';
import { protectedAddVenueFeaturedMediaRoute } from '../../src/routes/venue/protected/addFeaturedMedia';
import { protectedAddVenueMediaRoute } from '../../src/routes/venue/protected/addMedia';
import { protectedGetVenueBrochureRoute } from '../../src/routes/venue/protected/brochure';
import { protectedCreateVenueListingRoute } from '../../src/routes/venue/protected/create';
import { protectedPatchVenueRoute } from '../../src/routes/venue/protected/patch';
import { protectedPutVenueDailySpecialsRoute } from '../../src/routes/venue/protected/putDailySpecials';
import { protectedPutVenueEventsRoute } from '../../src/routes/venue/protected/putEvents';
import { protectedPutVenueMenuRoute } from '../../src/routes/venue/protected/putMenu';
import { protectedRemoveVenueFaqRoute } from '../../src/routes/venue/protected/removeFaq';
import { protectedRemoveVenueMediaRoute } from '../../src/routes/venue/protected/removeMedia';
import { protectedReorderVenueFaqsRoute } from '../../src/routes/venue/protected/reorderFaqs';
import { protectedReorderVenueMediaRoute } from '../../src/routes/venue/protected/reorderMedia';
import { protectedSetFeaturedVenueMediaRoute } from '../../src/routes/venue/protected/setFeaturedMedia';
import { protectedUpdateVenueFaqRoute } from '../../src/routes/venue/protected/updateFaq';
import { protectedUpdateVenueMediaRoute } from '../../src/routes/venue/protected/updateMedia';
import { protectedUploadVenueMenuFileRoute } from '../../src/routes/venue/protected/uploadMenuFile';
import { protectedUploadVenueMenuItemPhotoRoute } from '../../src/routes/venue/protected/uploadMenuItemPhoto';
import type { AppBindings } from '../../src/types';

const mocks = vi.hoisted(() => ({
    loadFacts: vi.fn(),
    coverage: vi.fn(),
    effectiveSet: vi.fn(),
    service: vi.fn(),
    getEvents: vi.fn()
}));
vi.mock('@repo/service-core', async (importOriginal) => ({
    ...(await importOriginal<Record<string, unknown>>()),
    VenueService: class {
        model = { update: vi.fn().mockResolvedValue(undefined) };
        getById = mocks.service;
        updateOwn = mocks.service;
        createForOwner = mocks.service;
        addMedia = mocks.service;
        addFeaturedMedia = mocks.service;
    },
    ExperienceService: class {
        getById = mocks.service;
        updateOwn = mocks.service;
        createForOwner = mocks.service;
        addMedia = mocks.service;
        addFeaturedMedia = mocks.service;
    },
    addVenueFaq: mocks.service,
    removeVenueFaq: mocks.service,
    updateVenueFaq: mocks.service,
    reorderVenueFaqs: mocks.service,
    addExperienceFaq: mocks.service,
    removeExperienceFaq: mocks.service,
    updateExperienceFaq: mocks.service,
    reorderExperienceFaqs: mocks.service,
    replaceVenueMenu: vi.fn().mockResolvedValue({
        data: { sections: [], file: null, externalUrl: null }
    }),
    replaceVenueDailySpecials: mocks.service,
    getVenueEvents: mocks.getEvents,
    replaceVenueEvents: mocks.service,
    issueExperienceCertificate: mocks.service,
    listExperienceCertificates: mocks.service,
    getExperienceCertificate: mocks.service
}));
vi.mock('../../src/middlewares/ownership', () => ({
    ownershipMiddleware: () => async (_ctx: unknown, next: () => Promise<void>) => next()
}));
vi.mock('../../src/utils/listing-access/ports', () => ({
    getListingAccessPorts: () => ({
        loadFacts: mocks.loadFacts,
        billing: { coverage: mocks.coverage },
        effectiveSet: mocks.effectiveSet
    })
}));

const OWNER_A = '11111111-1111-4111-8111-111111111111';
const OWNER_B = '22222222-2222-4222-8222-222222222222';
const LISTING = '33333333-3333-4333-8333-333333333333';
const FAQ = '44444444-4444-4444-8444-444444444444';
const MEDIA = '55555555-5555-4555-8555-555555555555';
const CERTIFICATE = '66666666-6666-4666-8666-666666666666';
const faqCreate = { question: 'When does it start?', answer: 'At twelve noon.' };
const faqUpdate = { answer: 'At one in afternoon.' };
const faqReorder = { order: [{ faqId: FAQ, displayOrder: 0 }] };
const mediaAdd = { url: 'https://example.com/photo.jpg' };
const mediaUpdate = { caption: 'Updated photo' };
const mediaReorder = { orderedIds: [MEDIA] };
const patchBody = { name: 'Updated listing' };
const menuPlain = { sections: [{ name: 'Entradas', items: [{ name: 'Empanada' }] }] };
const specials = {
    specials: [{ title: 'Menú del día', validFrom: '2026-10-10', validUntil: '2026-10-10' }]
};
const events = {
    events: [
        { title: 'Música en vivo', recurrence: 'once', date: '2026-10-10', startTime: '20:00' }
    ]
};
const certificate = { recipientName: 'Jane Guest', completedAt: '2026-10-10' };
const validVenueResponse = {
    id: LISTING,
    slug: 'local-cafe',
    name: 'Local Cafe',
    type: VenueTypeEnum.CAFE,
    summary: 'A welcoming local cafe.',
    description: 'A detailed description of this local cafe for visitors.',
    destinationId: '00000000-0000-4000-a000-000000000002',
    ownerId: OWNER_A,
    publicationStatus: PublicationStatusEnum.DRAFT,
    createdAt: new Date('2026-10-10T00:00:00.000Z'),
    updatedAt: new Date('2026-10-10T00:00:00.000Z'),
    createdById: OWNER_A,
    updatedById: OWNER_A
};
const baseSource = {
    type: 'BASE',
    reference: { kind: 'PLAN_VERSION', planVersionId: 'basic' },
    scope: 'VERTICAL',
    target: null,
    since: new Date('2025-01-01'),
    until: 'NEVER_EXPIRES',
    charged: null,
    floor: null
};

// These verticals have no content quota in this sheet; the photo quota belongs only to accommodation.
const cases = [
    {
        file: 'venue/addFaq',
        route: protectedAddVenueFaqRoute,
        method: 'POST',
        path: '/{id}/faqs',
        body: faqCreate,
        key: 'edit_venue_info',
        vertical: VerticalEnum.VENUE
    },
    {
        file: 'venue/removeFaq',
        route: protectedRemoveVenueFaqRoute,
        method: 'DELETE',
        path: '/{id}/faqs/{faqId}',
        body: undefined,
        key: 'edit_venue_info',
        vertical: VerticalEnum.VENUE
    },
    {
        file: 'venue/updateFaq',
        route: protectedUpdateVenueFaqRoute,
        method: 'PUT',
        path: '/{id}/faqs/{faqId}',
        body: faqUpdate,
        key: 'edit_venue_info',
        vertical: VerticalEnum.VENUE
    },
    {
        file: 'venue/reorderFaqs',
        route: protectedReorderVenueFaqsRoute,
        method: 'PUT',
        path: '/{id}/faqs/reorder',
        body: faqReorder,
        key: 'edit_venue_info',
        vertical: VerticalEnum.VENUE
    },
    {
        file: 'venue/addMedia',
        route: protectedAddVenueMediaRoute,
        method: 'POST',
        path: '/{id}/media',
        body: mediaAdd,
        key: 'edit_venue_info',
        vertical: VerticalEnum.VENUE
    },
    {
        file: 'venue/addFeaturedMedia',
        route: protectedAddVenueFeaturedMediaRoute,
        method: 'POST',
        path: '/{id}/media/featured',
        body: mediaAdd,
        key: 'edit_venue_info',
        vertical: VerticalEnum.VENUE
    },
    {
        file: 'venue/removeMedia',
        route: protectedRemoveVenueMediaRoute,
        method: 'DELETE',
        path: '/{id}/media/{mediaId}',
        body: undefined,
        key: 'edit_venue_info',
        vertical: VerticalEnum.VENUE
    },
    {
        file: 'venue/reorderMedia',
        route: protectedReorderVenueMediaRoute,
        method: 'PATCH',
        path: '/{id}/media/reorder',
        body: mediaReorder,
        key: 'edit_venue_info',
        vertical: VerticalEnum.VENUE
    },
    {
        file: 'venue/setFeaturedMedia',
        route: protectedSetFeaturedVenueMediaRoute,
        method: 'PUT',
        path: '/{id}/media/{mediaId}/featured',
        body: undefined,
        key: 'edit_venue_info',
        vertical: VerticalEnum.VENUE
    },
    {
        file: 'venue/updateMedia',
        route: protectedUpdateVenueMediaRoute,
        method: 'PATCH',
        path: '/{id}/media/{mediaId}',
        body: mediaUpdate,
        key: 'edit_venue_info',
        vertical: VerticalEnum.VENUE
    },
    {
        file: 'venue/patch',
        route: protectedPatchVenueRoute,
        method: 'PATCH',
        path: '/{id}',
        body: patchBody,
        key: 'edit_venue_info',
        vertical: VerticalEnum.VENUE
    },
    {
        file: 'venue/uploadMenuFile',
        route: protectedUploadVenueMenuFileRoute,
        method: 'POST',
        path: '/{id}/menu-file',
        body: undefined,
        key: 'manage_venue_menu',
        vertical: VerticalEnum.VENUE
    },
    {
        file: 'venue/putMenu',
        route: protectedPutVenueMenuRoute,
        method: 'PUT',
        path: '/{id}/menu',
        body: menuPlain,
        key: 'manage_venue_menu',
        vertical: VerticalEnum.VENUE
    },
    {
        file: 'venue/uploadMenuItemPhoto',
        route: protectedUploadVenueMenuItemPhotoRoute,
        method: 'POST',
        path: '/{id}/menu-item-photo',
        body: undefined,
        key: 'menu_item_photos',
        vertical: VerticalEnum.VENUE
    },
    {
        file: 'venue/putDailySpecials',
        route: protectedPutVenueDailySpecialsRoute,
        method: 'PUT',
        path: '/{id}/daily-specials',
        body: specials,
        key: 'manage_venue_daily_special',
        vertical: VerticalEnum.VENUE
    },
    {
        file: 'venue/putEvents',
        route: protectedPutVenueEventsRoute,
        method: 'PUT',
        path: '/{id}/events',
        body: events,
        key: 'manage_venue_events',
        vertical: VerticalEnum.VENUE
    },
    {
        file: 'venue/brochure',
        route: protectedGetVenueBrochureRoute,
        method: 'GET',
        path: '/{id}/brochure',
        body: undefined,
        key: 'download_listing_pdf',
        vertical: VerticalEnum.VENUE
    },
    {
        file: 'experience/addFaq',
        route: protectedAddExperienceFaqRoute,
        method: 'POST',
        path: '/{id}/faqs',
        body: faqCreate,
        key: 'edit_experience_info',
        vertical: VerticalEnum.EXPERIENCE
    },
    {
        file: 'experience/removeFaq',
        route: protectedRemoveExperienceFaqRoute,
        method: 'DELETE',
        path: '/{id}/faqs/{faqId}',
        body: undefined,
        key: 'edit_experience_info',
        vertical: VerticalEnum.EXPERIENCE
    },
    {
        file: 'experience/updateFaq',
        route: protectedUpdateExperienceFaqRoute,
        method: 'PUT',
        path: '/{id}/faqs/{faqId}',
        body: faqUpdate,
        key: 'edit_experience_info',
        vertical: VerticalEnum.EXPERIENCE
    },
    {
        file: 'experience/reorderFaqs',
        route: protectedReorderExperienceFaqsRoute,
        method: 'PUT',
        path: '/{id}/faqs/reorder',
        body: faqReorder,
        key: 'edit_experience_info',
        vertical: VerticalEnum.EXPERIENCE
    },
    {
        file: 'experience/addMedia',
        route: protectedAddExperienceMediaRoute,
        method: 'POST',
        path: '/{id}/media',
        body: mediaAdd,
        key: 'edit_experience_info',
        vertical: VerticalEnum.EXPERIENCE
    },
    {
        file: 'experience/addFeaturedMedia',
        route: protectedAddExperienceFeaturedMediaRoute,
        method: 'POST',
        path: '/{id}/media/featured',
        body: mediaAdd,
        key: 'edit_experience_info',
        vertical: VerticalEnum.EXPERIENCE
    },
    {
        file: 'experience/removeMedia',
        route: protectedRemoveExperienceMediaRoute,
        method: 'DELETE',
        path: '/{id}/media/{mediaId}',
        body: undefined,
        key: 'edit_experience_info',
        vertical: VerticalEnum.EXPERIENCE
    },
    {
        file: 'experience/reorderMedia',
        route: protectedReorderExperienceMediaRoute,
        method: 'PATCH',
        path: '/{id}/media/reorder',
        body: mediaReorder,
        key: 'edit_experience_info',
        vertical: VerticalEnum.EXPERIENCE
    },
    {
        file: 'experience/setFeaturedMedia',
        route: protectedSetFeaturedExperienceMediaRoute,
        method: 'PUT',
        path: '/{id}/media/{mediaId}/featured',
        body: undefined,
        key: 'edit_experience_info',
        vertical: VerticalEnum.EXPERIENCE
    },
    {
        file: 'experience/updateMedia',
        route: protectedUpdateExperienceMediaRoute,
        method: 'PATCH',
        path: '/{id}/media/{mediaId}',
        body: mediaUpdate,
        key: 'edit_experience_info',
        vertical: VerticalEnum.EXPERIENCE
    },
    {
        file: 'experience/patch',
        route: protectedPatchExperienceRoute,
        method: 'PATCH',
        path: '/{id}',
        body: patchBody,
        key: 'edit_experience_info',
        vertical: VerticalEnum.EXPERIENCE
    },
    {
        file: 'experience/certificates post issue',
        route: protectedIssueExperienceCertificateRoute,
        method: 'POST',
        path: '/{id}/certificates',
        body: certificate,
        key: 'issue_experience_certificate',
        vertical: VerticalEnum.EXPERIENCE
    },
    {
        file: 'experience/certificates get list',
        route: protectedListExperienceCertificatesRoute,
        method: 'GET',
        path: '/{id}/certificates',
        body: undefined,
        key: 'issue_experience_certificate',
        vertical: VerticalEnum.EXPERIENCE
    },
    {
        file: 'experience/certificates get pdf',
        route: protectedGetExperienceCertificatePdfRoute,
        method: 'GET',
        path: '/{id}/certificates/{certificateId}/pdf',
        body: undefined,
        key: 'issue_experience_certificate',
        vertical: VerticalEnum.EXPERIENCE
    },
    {
        file: 'experience/brochure',
        route: protectedGetExperienceBrochureRoute,
        method: 'GET',
        path: '/{id}/brochure',
        body: undefined,
        key: 'download_listing_pdf',
        vertical: VerticalEnum.EXPERIENCE
    }
] as const;
type Case = (typeof cases)[number];
function configureSet(owner: string, keys: readonly string[], vertical = VerticalEnum.VENUE): void {
    mocks.effectiveSet.mockImplementation(
        async ({ userId, vertical }: { userId: string; vertical: VerticalEnum }) =>
            rehydrateEffectiveSet({
                version: 1,
                userId,
                vertical,
                hasLiveNonTrialTitle: false,
                inheritsTouristVip: false,
                entries: keys.map((key) => ({ key, value: 1, strategy: 'MAX' as const }))
            })
    );
    mocks.coverage.mockResolvedValue({
        covered: false,
        sources: [
            {
                ...baseSource,
                reference: {
                    kind: 'PLAN_VERSION',
                    planVersionId: owner === OWNER_A ? 'basic' : 'premium'
                }
            }
        ]
    });
    mocks.loadFacts.mockResolvedValue({
        // Keep fixture business lines valid for each catalog vertical.
        facts: {
            ownerId: owner,
            publicationStatus: PublicationStatusEnum.PUBLISHED,
            businessLines: vertical === VerticalEnum.VENUE ? ['food'] : ['standard']
        },
        ownerId: owner
    });
}
function makeApp(
    row: Case,
    actorId: string,
    permissions: PermissionEnum[] = Object.values(PermissionEnum)
): Hono<AppBindings> {
    const app = new Hono<AppBindings>();
    app.use((ctx, next) => {
        ctx.set('actor', {
            id: actorId,
            roles: [RoleEnum.ADMIN],
            permissions,
            emailVerified: true
        });
        return next();
    });
    app.route('/case', row.route);
    return app;
}
async function request(
    row: Case,
    actor = OWNER_A,
    id = LISTING,
    body: unknown = row.body,
    permissions?: PermissionEnum[]
) {
    const url = `/case${row.path.replaceAll('{id}', id).replaceAll('{faqId}', FAQ).replaceAll('{mediaId}', MEDIA).replaceAll('{certificateId}', CERTIFICATE)}`;
    return makeApp(row, actor, permissions).request(url, {
        method: row.method,
        headers: { 'content-type': 'application/json' },
        body: body === undefined ? undefined : JSON.stringify(body)
    });
}
beforeEach(() => {
    vi.clearAllMocks();
    mocks.coverage.mockResolvedValue({ covered: false, sources: [baseSource] });
    mocks.service.mockResolvedValue({ data: {} });
    mocks.getEvents.mockResolvedValue({ data: { events: [] } });
});

describe('TEST:V5:31 venue and experience content gates', () => {
    it.each(cases)('$file requires its effective key on the published listing', async (row) => {
        // Every row here writes content; the empty-body and file deletes, which pass
        // without the section key, are covered by `venue/protected/menu-section-access.test.ts`.
        const initialKeys =
            row.file === 'venue/uploadMenuItemPhoto'
                ? ['edit_venue_info', 'manage_venue_menu']
                : row.key.startsWith('edit_')
                  ? []
                  : [`edit_${row.vertical.toLowerCase()}_info`];
        configureSet(OWNER_A, initialKeys, row.vertical);
        const denied = await request(row);
        expect(denied.status, row.file).toBe(403);
        expect((await denied.json()).error).toMatchObject({
            code: ServiceErrorCode.ENTITLEMENT_REQUIRED,
            details: { entitlementKey: row.key }
        });
        expect(mocks.service).not.toHaveBeenCalled();
        mocks.effectiveSet.mockClear();
        const full = [
            'edit_venue_info',
            'edit_experience_info',
            'manage_venue_menu',
            'manage_venue_daily_special',
            'manage_venue_events',
            'menu_item_photos',
            'multilingual_venue_menu',
            'manage_experience_directions',
            'issue_experience_certificate',
            'download_listing_pdf'
        ];
        configureSet(OWNER_B, full, row.vertical);
        const allowed = await request(row, OWNER_B);
        const allowedBody = await allowed
            .clone()
            .json()
            .catch(() => ({}));
        expect(allowedBody.error?.code).not.toBe(ServiceErrorCode.ENTITLEMENT_REQUIRED);
        expect(mocks.effectiveSet).toHaveBeenCalledWith({
            userId: OWNER_B,
            vertical: row.vertical
        });
    });
    it.each(cases)('$file preserves guest, shape and foreign-owner priority', async (row) => {
        configureSet(OWNER_A, [], row.vertical);
        expect((await request(row, '00000000-0000-4000-8000-000000000000')).status).toBe(401);
        expect((await request(row, OWNER_A, 'bad-id')).status).toBe(400);
        expect(mocks.effectiveSet).not.toHaveBeenCalled();
        mocks.loadFacts.mockResolvedValue({
            facts: { ownerId: OWNER_B, publicationStatus: PublicationStatusEnum.PUBLISHED },
            ownerId: OWNER_B
        });
        expect(
            (
                await request(
                    row,
                    OWNER_A,
                    LISTING,
                    row.body,
                    Object.values(PermissionEnum).filter(
                        (permission) => permission !== PermissionEnum.LISTING_FOREIGN_CONTENT_EDIT
                    )
                )
            ).status
        ).toBe(404);
        expect(mocks.effectiveSet).not.toHaveBeenCalled();
    });
    it('requires the menu section key to upload a dish photo', async () => {
        const row = cases.find((item) => item.file === 'venue/uploadMenuItemPhoto');
        if (!row) throw new Error('Menu item photo route missing');
        configureSet(OWNER_A, ['edit_venue_info', 'menu_item_photos']);

        const denied = await request(row);

        expect(denied.status).toBe(403);
        expect((await denied.json()).error).toMatchObject({
            code: ServiceErrorCode.ENTITLEMENT_REQUIRED,
            details: { entitlementKey: 'manage_venue_menu' }
        });
        expect(mocks.service).not.toHaveBeenCalled();
    });
    it('requires dish-photo and translation keys only when the validated menu carries them', async () => {
        const row = cases.find((item) => item.file === 'venue/putMenu');
        if (!row) throw new Error('Menu route missing');
        configureSet(OWNER_A, ['edit_venue_info', 'manage_venue_menu']);
        const photo = {
            sections: [
                {
                    name: 'Mains',
                    items: [{ name: 'Soup', photoUrl: 'https://example.com/soup.jpg' }]
                }
            ]
        };
        const translated = {
            sections: [
                { name: 'Mains', nameI18n: { es: 'Platos', en: 'Mains', pt: 'Pratos' }, items: [] }
            ]
        };
        expect((await (await request(row, OWNER_A, LISTING, photo)).json()).error).toMatchObject({
            code: ServiceErrorCode.ENTITLEMENT_REQUIRED,
            details: { entitlementKey: 'menu_item_photos' }
        });
        expect(
            (await (await request(row, OWNER_A, LISTING, translated)).json()).error
        ).toMatchObject({
            code: ServiceErrorCode.ENTITLEMENT_REQUIRED,
            details: { entitlementKey: 'multilingual_venue_menu' }
        });
        const plain = await request(row);
        expect((await plain.json()).error?.code).not.toBe(ServiceErrorCode.ENTITLEMENT_REQUIRED);
    });
    it('requires directions only when the patch includes meetingPointDirections', async () => {
        const row = cases.find((item) => item.file === 'experience/patch');
        if (!row) throw new Error('Experience patch route missing');
        configureSet(OWNER_A, ['edit_experience_info'], VerticalEnum.EXPERIENCE);
        const directionsResponse = await request(row, OWNER_A, LISTING, {
            meetingPointDirections: ['Go north']
        });
        expect((await directionsResponse.json()).error).toMatchObject({
            code: ServiceErrorCode.ENTITLEMENT_REQUIRED,
            details: { entitlementKey: 'manage_experience_directions' }
        });
        const plain = await request(row);
        expect((await plain.json()).error?.code).not.toBe(ServiceErrorCode.ENTITLEMENT_REQUIRED);
    });
    describe.each(['venue/patch', 'experience/patch'] as const)('%s videos trait', (file) => {
        const youtube = 'https://www.youtube.com/watch?v=dQw4w9WgXcQ';
        const row = cases.find((item) => item.file === file);
        if (!row) throw new Error(`Missing route: ${file}`);
        const response =
            file === 'venue/patch'
                ? validVenueResponse
                : { ...validVenueResponse, type: ExperienceTypeEnum.TOUR_GUIDE, priceFrom: null };

        it('answers 403 can_embed_video for a non-empty videos array without the key (AC-2)', async () => {
            configureSet(OWNER_A, [row.key], row.vertical);

            const res = await request(row, OWNER_A, LISTING, {
                videos: [{ url: youtube }]
            });

            expect(res.status).toBe(403);
            expect((await res.json()).error).toMatchObject({
                code: ServiceErrorCode.ENTITLEMENT_REQUIRED,
                details: { entitlementKey: 'can_embed_video' }
            });
            expect(mocks.service).not.toHaveBeenCalled();
        });

        it('counts an empty videos array as touched (AC-2)', async () => {
            configureSet(OWNER_A, [row.key], row.vertical);

            const res = await request(row, OWNER_A, LISTING, { videos: [] });

            expect(res.status).toBe(403);
            expect(mocks.service).not.toHaveBeenCalled();
        });

        it('does not ask for the key when the body has no videos or videos is null', async () => {
            configureSet(OWNER_A, [row.key], row.vertical);
            mocks.service.mockResolvedValue({ data: response });

            const without = await request(row);
            const nulled = await request(row, OWNER_A, LISTING, { videos: null });

            expect(without.status).toBe(200);
            expect(nulled.status).toBe(200);
        });

        it('passes the videos with a server-stamped APPROVED state when the key is held (AC-6)', async () => {
            configureSet(OWNER_A, [row.key, 'can_embed_video'], row.vertical);
            mocks.service.mockResolvedValue({ data: response });

            const res = await request(row, OWNER_A, LISTING, {
                videos: [{ url: youtube, moderationState: 'REJECTED' }]
            });

            expect(res.status).toBe(200);
            expect(mocks.service).toHaveBeenCalledWith(
                LISTING,
                expect.objectContaining({
                    videos: [{ url: youtube, moderationState: 'APPROVED' }]
                }),
                expect.anything()
            );
        });

        it('passes an empty array to clear the videos when the key is held', async () => {
            configureSet(OWNER_A, [row.key, 'can_embed_video'], row.vertical);
            mocks.service.mockResolvedValue({ data: response });

            const res = await request(row, OWNER_A, LISTING, { videos: [] });

            expect(res.status).toBe(200);
            expect(mocks.service).toHaveBeenCalledWith(LISTING, { videos: [] }, expect.anything());
        });

        it('rejects more than six videos with a validation error (AC-7)', async () => {
            configureSet(OWNER_A, [row.key, 'can_embed_video'], row.vertical);

            const res = await request(row, OWNER_A, LISTING, {
                videos: Array.from({ length: 7 }, () => ({ url: youtube }))
            });

            expect(res.status).toBe(400);
            expect(mocks.service).not.toHaveBeenCalled();
        });
    });
    it('checks venue PATCH sections against resulting business lines and treats null as deletion', async () => {
        const row = cases.find((item) => item.file === 'venue/patch');
        if (!row) throw new Error('Venue patch route missing');
        configureSet(OWNER_A, ['edit_venue_info', 'manage_venue_menu']);
        mocks.loadFacts.mockResolvedValue({
            facts: {
                ownerId: OWNER_A,
                publicationStatus: PublicationStatusEnum.PUBLISHED,
                businessLines: ['nightlife']
            },
            ownerId: OWNER_A
        });
        mocks.service.mockResolvedValue({ data: validVenueResponse });
        const adding = await request(row, OWNER_A, LISTING, {
            businessLines: ['food'],
            menuUrl: 'https://example.com/menu'
        });
        expect(adding.status).toBe(200);

        const removing = await request(row, OWNER_A, LISTING, {
            businessLines: ['nightlife'],
            menuUrl: 'https://example.com/menu'
        });
        expect(removing.status).toBe(409);
        expect((await removing.json()).error).toMatchObject({
            details: { reason: 'SECTION_ABSENT', section: 'menu' }
        });

        configureSet(OWNER_A, ['edit_venue_info']);
        mocks.service.mockResolvedValue({ data: validVenueResponse });
        const clearing = await request(row, OWNER_A, LISTING, { menuUrl: null, entryKind: null });
        expect(clearing.status).toBe(200);
        expect((await clearing.json()).error?.details?.entitlementKey).not.toBe(
            'manage_venue_menu'
        );
    });
    it.each([
        VerticalEnum.VENUE,
        VerticalEnum.EXPERIENCE
    ])('gates videos on %s CREATE', async (vertical) => {
        const venue = vertical === VerticalEnum.VENUE;
        const type = venue ? VenueTypeEnum.CAFE : ExperienceTypeEnum.TOUR_GUIDE;
        const app = new Hono<AppBindings>();
        app.use((ctx, next) => {
            ctx.set('actor', {
                id: OWNER_A,
                roles: [RoleEnum.ADMIN],
                permissions: Object.values(PermissionEnum),
                emailVerified: true
            });
            return next();
        });
        app.route(
            '/case',
            venue ? protectedCreateVenueListingRoute : protectedCreateExperienceListingRoute
        );
        const post = (videos: unknown) =>
            app.request('/case', {
                method: 'POST',
                headers: { 'content-type': 'application/json' },
                body: JSON.stringify({
                    name: 'Local',
                    summary: 'A good local venue summary.',
                    description: 'A detailed description of this local venue for visitors.',
                    destinationId: '00000000-0000-4000-a000-000000000002',
                    type,
                    videos
                })
            });
        const video = { url: 'https://www.youtube.com/watch?v=dQw4w9WgXcQ' };

        configureSet(OWNER_A, [], vertical);
        const denied = await post([{ ...video, moderationState: 'APPROVED' }]);
        expect(denied.status).toBe(403);
        expect((await denied.json()).error).toMatchObject({
            code: ServiceErrorCode.ENTITLEMENT_REQUIRED,
            details: { entitlementKey: 'can_embed_video' }
        });
        expect(mocks.service).not.toHaveBeenCalled();

        configureSet(OWNER_A, ['can_embed_video'], vertical);
        const tooMany = await post(Array.from({ length: 7 }, () => video));
        expect(tooMany.status).toBe(400);
        expect(mocks.service).not.toHaveBeenCalled();

        mocks.service.mockResolvedValue({ data: { ...validVenueResponse, type, priceFrom: null } });
        const ok = await post([{ ...video, moderationState: 'REJECTED' }]);
        expect(ok.status).toBeLessThan(300);
        expect(mocks.service).toHaveBeenCalledWith(
            expect.anything(),
            expect.objectContaining({
                videos: [{ ...video, moderationState: 'APPROVED' }]
            })
        );
    });
    it('uses type preselection for venue CREATE section presence', async () => {
        configureSet(OWNER_A, ['manage_venue_menu'], VerticalEnum.VENUE);
        const app = new Hono<AppBindings>();
        app.use((ctx, next) => {
            ctx.set('actor', {
                id: OWNER_A,
                roles: [RoleEnum.ADMIN],
                permissions: Object.values(PermissionEnum),
                emailVerified: true
            });
            return next();
        });
        app.route('/case', protectedCreateVenueListingRoute);
        const create = (type: VenueTypeEnum) =>
            app.request('/case', {
                method: 'POST',
                headers: { 'content-type': 'application/json' },
                body: JSON.stringify({
                    name: 'Local',
                    summary: 'A good local venue summary.',
                    description: 'A detailed description of this local venue for visitors.',
                    destinationId: '00000000-0000-4000-a000-000000000002',
                    type,
                    menuUrl: 'https://example.com/menu'
                })
            });
        const boliche = await create(VenueTypeEnum.BOLICHE);
        expect(boliche.status).toBe(409);
        expect((await boliche.json()).error).toMatchObject({
            details: { reason: 'SECTION_ABSENT', section: 'menu' }
        });
        mocks.service.mockResolvedValue({ data: validVenueResponse });
        const cafe = await create(VenueTypeEnum.CAFE);
        expect(cafe.status).toBe(201);
    });
});
