/**
 * HOS-3066: owner routes of the own MP4 of a venue and of an experience. Same contract as the
 * accommodation routes (HOS-2033): 403 permission → 400 shape → 404 ownership → 403 key.
 */
import { buildMp4, InMemoryImageProvider } from '@repo/media/test-utils';
import { PermissionEnum, PublicationStatusEnum } from '@repo/schemas';
import { rehydrateEffectiveSet } from '@repo/verticals';
import { Hono } from 'hono';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { bodyLimitMiddleware } from '../../../src/middlewares/body-limit';
import type { AppBindings } from '../../../src/types.js';

const OWNER = '11111111-1111-4111-8111-111111111111';
const STRANGER = '22222222-2222-4222-8222-222222222222';
const LISTING = '33333333-3333-4333-8333-333333333333';
const ASSET = '44444444-4444-4444-8444-444444444444';

let actorId = OWNER;
let permissions: PermissionEnum[] = [];
let eligible = true;
let editKey = true;
let status: string = PublicationStatusEnum.PUBLISHED;
let provider = new InMemoryImageProvider();
const eligibilityCalls: Array<Record<string, unknown>> = [];
const revalidate = vi.fn();
const rows: Array<Record<string, unknown>> = [];

vi.mock('../../../src/utils/listing-access/ports', () => ({
    getListingAccessPorts: () => ({
        loadFacts: async () => ({
            facts: { ownerId: OWNER, publicationStatus: status, businessLines: [] },
            ownerId: OWNER
        }),
        billing: { coverage: async () => ({ covered: false, sources: [{ type: 'BASE' }] }) },
        effectiveSet: async ({ userId, vertical }: { userId: string; vertical: never }) =>
            rehydrateEffectiveSet({
                version: 1,
                userId,
                vertical,
                hasLiveNonTrialTitle: false,
                inheritsTouristVip: false,
                entries: editKey
                    ? [
                          { key: 'edit_venue_info', value: 1, strategy: 'MAX' },
                          { key: 'edit_experience_info', value: 1, strategy: 'MAX' }
                      ]
                    : []
            })
    })
}));
vi.mock('../../../src/services/media', () => ({ getMediaProvider: () => provider }));
vi.mock('../../../src/utils/listing-access/listing-video-eligibility', async (importOriginal) => ({
    ...(await importOriginal<
        typeof import('../../../src/utils/listing-access/listing-video-eligibility')
    >()),
    canUploadListingVideo: async (input: Record<string, unknown>) => {
        eligibilityCalls.push(input);
        return { eligible };
    }
}));
vi.mock('../../../src/utils/listing-publication/ports', () => ({
    getListingPublicationPorts: () => ({ afterCommit: { revalidate } })
}));
vi.mock('@repo/service-core', async (importOriginal) => {
    const original = await importOriginal<typeof import('@repo/service-core')>();
    class Reader {
        async getById() {
            return { data: { id: LISTING, ownerId: OWNER } };
        }
    }
    return { ...original, VenueService: Reader, ExperienceService: Reader };
});
vi.mock('@repo/db', async (importOriginal) => {
    const original = await importOriginal<typeof import('@repo/db')>();
    const model = {
        reserveSlot: async (input: { listingId: string; providerPublicId: string }) => {
            if (rows.some((r) => r.listingId === input.listingId && !r.deletedAt)) return null;
            const row = {
                id: ASSET,
                ...input,
                processingState: 'RESERVED',
                moderationState: 'PENDING',
                bytes: null,
                durationMs: null,
                width: null,
                height: null,
                rejectionReason: null,
                createdAt: new Date(0),
                uploadEndedAt: null,
                deletedAt: null,
                providerDeletionPendingAt: null
            };
            rows.push(row);
            return row;
        },
        markReady: async (input: Record<string, unknown>) => {
            const row = rows[0] as Record<string, unknown>;
            Object.assign(row, { processingState: 'READY', ...input });
            return row;
        },
        markFailedAndQueueCleanup: async () => null,
        findLiveByListing: async () => rows.find((r) => !r.deletedAt) ?? null,
        softDeleteAndQueueCleanup: async (input: { id: string; listingId: string }) => {
            const row = rows.find(
                (r) => r.id === input.id && r.listingId === input.listingId && !r.deletedAt
            );
            if (!row) return null;
            row.deletedAt = new Date();
            return row;
        },
        markProviderDeleted: async () => undefined
    };
    return { ...original, venueVideoAssetModel: model, experienceVideoAssetModel: model };
});

const venueRoutes = await import('../../../src/routes/venue/protected/videoUploads.js');
const venueGet = await import('../../../src/routes/venue/protected/getVideoUpload.js');
const experienceRoutes = await import('../../../src/routes/experience/protected/videoUploads.js');
const experienceGet = await import('../../../src/routes/experience/protected/getVideoUpload.js');
const { createErrorHandler } = await import('../../../src/middlewares/response.js');

const CASES = [
    {
        vertical: 'venue',
        root: '/api/v1/protected/venues',
        own: PermissionEnum.VENUE_EDIT_OWN,
        key: 'can_upload_venue_video',
        folder: 'venue',
        routes: [
            venueRoutes.protectedUploadVenueVideoRoute,
            venueGet.protectedGetVenueVideoRoute,
            venueRoutes.protectedDeleteVenueVideoRoute
        ]
    },
    {
        vertical: 'experience',
        root: '/api/v1/protected/experiences',
        own: PermissionEnum.EXPERIENCE_EDIT_OWN,
        key: 'can_upload_experience_video',
        folder: 'experience',
        routes: [
            experienceRoutes.protectedUploadExperienceVideoRoute,
            experienceGet.protectedGetExperienceVideoRoute,
            experienceRoutes.protectedDeleteExperienceVideoRoute
        ]
    }
] as const;

function formWith(buffer: Buffer, type = 'video/mp4') {
    const form = new FormData();
    form.set('file', new File([new Uint8Array(buffer)], 'clip.mp4', { type }));
    return form;
}

describe.each(CASES)('$vertical video uploads routes (HOS-3066)', (spec) => {
    const uploadPath = `${spec.root}/${LISTING}/videos/uploads`;

    function app() {
        const instance = new Hono<AppBindings>();
        instance.onError(createErrorHandler());
        instance.use(bodyLimitMiddleware());
        instance.use((ctx, next) => {
            ctx.set('actor', { id: actorId, roles: [], permissions } as never);
            return next();
        });
        for (const route of spec.routes) instance.route(spec.root, route);
        return instance;
    }

    beforeEach(() => {
        rows.length = 0;
        eligibilityCalls.length = 0;
        revalidate.mockReset();
        actorId = OWNER;
        permissions = [spec.own];
        eligible = true;
        editKey = true;
        status = PublicationStatusEnum.PUBLISHED;
        provider = new InMemoryImageProvider();
    });

    it('uploads a valid MP4 into the listing folder, no-store, pending review', async () => {
        const res = await app().request(uploadPath, {
            method: 'POST',
            body: formWith(buildMp4({ durationSeconds: 20 }))
        });
        expect(res.status, await res.clone().text()).toBe(200);
        expect(res.headers.get('cache-control')).toBe('no-store');
        const { data } = await res.json();
        expect(data.video).toMatchObject({ processingState: 'READY', moderationState: 'PENDING' });
        expect(provider.size).toBe(1);
        expect(String(rows[0]?.providerPublicId)).toContain(`/${spec.folder}`);
        expect(eligibilityCalls).toEqual([
            { vertical: spec.vertical, ownerId: OWNER, listingId: LISTING }
        ]);
    });

    it('accepts a valid MP4 of 20 MiB through the real body limit (above the 10 MiB global cap)', async () => {
        // Arrange: a real, parseable MP4 padded past the global cap, well under the 50 MiB one.
        const mp4 = buildMp4({ durationSeconds: 20, padBytes: 20 * 1024 * 1024 });
        expect(mp4.byteLength).toBeGreaterThan(20 * 1024 * 1024);

        // Act: the real bodyLimitMiddleware runs before the real route, as in the app.
        const res = await app().request(uploadPath, { method: 'POST', body: formWith(mp4) });

        // Assert: it reached the handler and the service stored it.
        expect(res.status, await res.clone().text()).toBe(200);
        const { data } = await res.json();
        expect(data.video).toMatchObject({ processingState: 'READY', moderationState: 'PENDING' });
        expect(data.video.bytes).toBe(mp4.byteLength);
        expect(provider.size).toBe(1);
    });

    it('answers 403 naming the vertical key and never calls the provider without it', async () => {
        eligible = false;
        const res = await app().request(uploadPath, {
            method: 'POST',
            body: formWith(buildMp4())
        });
        expect(res.status).toBe(403);
        const body = await res.json();
        expect(body.error.code).toBe('ENTITLEMENT_REQUIRED');
        expect(body.error.details).toMatchObject({ entitlementKey: spec.key });
        expect(provider.size).toBe(0);
    });

    it('checks write permission (403) before the request shape', async () => {
        permissions = [];
        for (const [method, path] of [
            ['POST', `${spec.root}/invalid/videos/uploads`],
            ['DELETE', `${uploadPath}/invalid`]
        ] as const) {
            const res = await app().request(path, { method });
            expect(res.status).toBe(403);
            expect((await res.json()).error.code).toBe('FORBIDDEN');
        }
    });

    it('answers 400 on a malformed body before 404 for a stranger', async () => {
        actorId = STRANGER;
        const form = new FormData();
        form.set('other', 'x');
        const res = await app().request(uploadPath, { method: 'POST', body: form });
        expect(res.status, await res.clone().text()).toBe(400);
        expect((await res.json()).error.reason).toBe('MISSING_FILE');
    });

    it('answers 404 to a stranger on upload, status and delete (never 403)', async () => {
        actorId = STRANGER;
        const up = await app().request(uploadPath, {
            method: 'POST',
            body: formWith(buildMp4())
        });
        expect(up.status).toBe(404);
        expect((await app().request(uploadPath)).status).toBe(404);
        const del = await app().request(`${uploadPath}/${ASSET}`, { method: 'DELETE' });
        expect(del.status).toBe(404);
        expect(provider.size).toBe(0);
    });

    it('answers 409 to a second upload, 413 over the cap and 422 for a spoofed MIME', async () => {
        expect(
            (await app().request(uploadPath, { method: 'POST', body: formWith(buildMp4()) })).status
        ).toBe(200);
        const second = await app().request(uploadPath, {
            method: 'POST',
            body: formWith(buildMp4())
        });
        expect(second.status).toBe(409);
        expect((await second.json()).error.reason).toBe('VIDEO_QUOTA_REACHED');
        const big = await app().request(uploadPath, {
            method: 'POST',
            headers: { 'content-length': String(80 * 1024 * 1024) },
            body: formWith(buildMp4())
        });
        expect(big.status).toBe(413);
        rows.length = 0;
        const spoof = await app().request(uploadPath, {
            method: 'POST',
            body: formWith(Buffer.from('GIF89a'.padEnd(64, 'x')))
        });
        expect(spoof.status).toBe(422);
    });

    it('lets the owner read and delete after a downgrade on an archived listing, and revalidates', async () => {
        await app().request(uploadPath, { method: 'POST', body: formWith(buildMp4()) });
        editKey = false;
        eligible = false;
        status = PublicationStatusEnum.ARCHIVED;

        const get = await app().request(uploadPath);
        expect(get.status, await get.clone().text()).toBe(200);
        expect((await get.json()).data.video.id).toBe(ASSET);
        const del = await app().request(`${uploadPath}/${ASSET}`, { method: 'DELETE' });
        expect(del.status, await del.clone().text()).toBe(200);
        expect(provider.size).toBe(0);
        expect(revalidate).toHaveBeenCalledWith({
            vertical: spec.vertical,
            listingIds: [LISTING]
        });
        const again = await app().request(`${uploadPath}/${ASSET}`, { method: 'DELETE' });
        expect(again.status).toBe(404);
    });

    it.each([
        ['APPROVED', true, true],
        ['APPROVED', false, false],
        ['PENDING', true, false]
    ] as const)('status of a %s video with the key %s answers publiclyVisible %s', async (moderationState, hasKey, publiclyVisible) => {
        await app().request(uploadPath, { method: 'POST', body: formWith(buildMp4()) });
        Object.assign(rows[0] as Record<string, unknown>, { moderationState });
        eligible = hasKey;

        const res = await app().request(uploadPath);

        expect(res.status, await res.clone().text()).toBe(200);
        expect((await res.json()).data.publiclyVisible).toBe(publiclyVisible);
    });

    it('still refuses an upload on an archived listing', async () => {
        status = PublicationStatusEnum.ARCHIVED;
        const res = await app().request(uploadPath, {
            method: 'POST',
            body: formWith(buildMp4())
        });
        expect(res.status).toBe(404);
        expect(provider.size).toBe(0);
    });
});
