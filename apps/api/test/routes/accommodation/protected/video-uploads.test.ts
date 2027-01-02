import { buildMp4, InMemoryImageProvider } from '@repo/media/test-utils';
import { PermissionEnum, PublicationStatusEnum } from '@repo/schemas';
import { rehydrateEffectiveSet } from '@repo/verticals';
import { Hono } from 'hono';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { bodyLimitMiddleware } from '../../../../src/middlewares/body-limit';
import type { AppBindings } from '../../../../src/types.js';

const OWNER = '11111111-1111-4111-8111-111111111111';
const STRANGER = '22222222-2222-4222-8222-222222222222';
const ACCOMMODATION = '33333333-3333-4333-8333-333333333333';
const ASSET = '44444444-4444-4444-8444-444444444444';
const ROOT = '/api/v1/protected/accommodations';
const UPLOAD_PATH = `${ROOT}/${ACCOMMODATION}/videos/uploads`;

let actorId = OWNER;
let permissions: PermissionEnum[] = [];
let eligible = true;
let editKey = true;
let status: string = PublicationStatusEnum.PUBLISHED;
let provider = new InMemoryImageProvider();
const rows: Array<Record<string, unknown>> = [];

vi.mock('../../../../src/utils/listing-access/ports', () => ({
    getListingAccessPorts: () => ({
        loadFacts: async () => ({
            facts: {
                ownerId: OWNER,
                publicationStatus: status,
                businessLines: ['standard']
            },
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
                    ? [{ key: 'edit_accommodation_info', value: 1, strategy: 'MAX' }]
                    : []
            })
    })
}));
vi.mock('../../../../src/services/media', () => ({ getMediaProvider: () => provider }));
vi.mock('../../../../src/utils/listing-access/accommodation-video-eligibility', () => ({
    canUploadAccommodationVideo: async () => ({ eligible })
}));
vi.mock('../../../../src/utils/accommodation-video/revalidate-listing', () => ({
    revalidateAccommodationListing: vi.fn()
}));
vi.mock('@repo/service-core', async (importOriginal) => {
    const original = await importOriginal<typeof import('@repo/service-core')>();
    return {
        ...original,
        AccommodationService: class {
            async getById() {
                return { data: { id: ACCOMMODATION, ownerId: OWNER } };
            }
        }
    };
});
vi.mock('@repo/db', async (importOriginal) => {
    const original = await importOriginal<typeof import('@repo/db')>();
    return {
        ...original,
        accommodationVideoAssetModel: {
            reserveSlot: async (input: { accommodationId: string; providerPublicId: string }) => {
                if (rows.some((r) => r.accommodationId === input.accommodationId && !r.deletedAt)) {
                    return null;
                }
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
                    deletedAt: null
                };
                rows.push(row);
                return row;
            },
            markReady: async (input: Record<string, unknown>) => {
                const row = rows[0] as Record<string, unknown>;
                Object.assign(row, { processingState: 'READY', ...input });
                return row;
            },
            markFailedAndQueueCleanup: async () => undefined,
            findLiveByAccommodation: async () => rows.find((r) => !r.deletedAt) ?? null,
            softDeleteAndQueueCleanup: async (input: { id: string; accommodationId: string }) => {
                const row = rows.find(
                    (r) =>
                        r.id === input.id &&
                        r.accommodationId === input.accommodationId &&
                        !r.deletedAt
                );
                if (!row) return null;
                row.deletedAt = new Date();
                return row;
            },
            markProviderDeleted: async () => undefined
        }
    };
});

const { protectedUploadAccommodationVideoRoute, protectedDeleteAccommodationVideoRoute } =
    await import('../../../../src/routes/accommodation/protected/videoUploads.js');
const { protectedGetAccommodationVideoRoute } = await import(
    '../../../../src/routes/accommodation/protected/getVideoUpload.js'
);
const { createErrorHandler } = await import('../../../../src/middlewares/response.js');

function app() {
    const instance = new Hono<AppBindings>();
    instance.onError(createErrorHandler());
    instance.use(bodyLimitMiddleware());
    instance.use((ctx, next) => {
        ctx.set('actor', {
            id: actorId,
            roles: [],
            permissions
        } as never);
        return next();
    });
    instance.route(ROOT, protectedUploadAccommodationVideoRoute);
    instance.route(ROOT, protectedGetAccommodationVideoRoute);
    instance.route(ROOT, protectedDeleteAccommodationVideoRoute);
    return instance;
}

function formWith(buffer: Buffer, type = 'video/mp4') {
    const form = new FormData();
    form.set('file', new File([new Uint8Array(buffer)], 'clip.mp4', { type }));
    return form;
}

beforeEach(() => {
    rows.length = 0;
    actorId = OWNER;
    permissions = [PermissionEnum.ACCOMMODATION_UPDATE_OWN];
    eligible = true;
    editKey = true;
    status = PublicationStatusEnum.PUBLISHED;
    provider = new InMemoryImageProvider();
});

describe('video uploads routes (HOS-2033)', () => {
    it('allows a 50 MiB file plus its multipart envelope through the global body guard', async () => {
        const base = buildMp4();
        const buffer = buildMp4({ padBytes: 50 * 1024 * 1024 - base.length });
        const res = await app().request(UPLOAD_PATH, { method: 'POST', body: formWith(buffer) });
        expect(res.status, await res.clone().text()).toBe(200);
        expect(provider.size).toBe(1);
    });

    it('uploads a valid MP4, answers no-store and stays pending review', async () => {
        const res = await app().request(UPLOAD_PATH, {
            method: 'POST',
            body: formWith(buildMp4({ durationSeconds: 20 }))
        });
        expect(res.status, await res.clone().text()).toBe(200);
        expect(res.headers.get('cache-control')).toBe('no-store');
        const { data } = await res.json();
        expect(data.video).toMatchObject({ processingState: 'READY', moderationState: 'PENDING' });
        expect(provider.size).toBe(1);
    });

    it('answers 403 with a typed reason and never calls the provider when the plan lacks the key', async () => {
        eligible = false;
        const res = await app().request(UPLOAD_PATH, {
            method: 'POST',
            body: formWith(buildMp4())
        });
        expect(res.status).toBe(403);
        const body = await res.json();
        expect(body.error.code).toBe('ENTITLEMENT_REQUIRED');
        expect(body.error.details).toMatchObject({
            entitlementKey: 'can_upload_accommodation_video'
        });
        expect(provider.size).toBe(0);
    });

    it('answers 404 to a stranger (a foreign listing is never confirmed)', async () => {
        actorId = STRANGER;
        const res = await app().request(UPLOAD_PATH, {
            method: 'POST',
            body: formWith(buildMp4())
        });
        expect(res.status).toBe(404);
        expect(provider.size).toBe(0);
    });

    it('answers 400 when the file field is missing', async () => {
        const form = new FormData();
        form.set('other', 'x');
        const res = await app().request(UPLOAD_PATH, {
            method: 'POST',
            body: form
        });
        expect(res.status).toBe(400);
        expect((await res.json()).error.reason).toBe('MISSING_FILE');
    });

    it('answers 413 above the declared length cap and 422 for a spoofed MIME', async () => {
        const big = await app().request(UPLOAD_PATH, {
            method: 'POST',
            headers: { 'content-length': String(80 * 1024 * 1024) },
            body: formWith(buildMp4())
        });
        expect(big.status).toBe(413);
        expect((await big.json()).error.reason).toBe('FILE_TOO_LARGE');
        const spoof = await app().request(UPLOAD_PATH, {
            method: 'POST',
            body: formWith(Buffer.from('GIF89a'.padEnd(64, 'x')))
        });
        expect(spoof.status).toBe(422);
    });

    it('answers 409 to the second upload of the same listing', async () => {
        const first = await app().request(UPLOAD_PATH, {
            method: 'POST',
            body: formWith(buildMp4())
        });
        expect(first.status).toBe(200);
        const second = await app().request(UPLOAD_PATH, {
            method: 'POST',
            body: formWith(buildMp4())
        });
        expect(second.status).toBe(409);
        expect((await second.json()).error.reason).toBe('VIDEO_QUOTA_REACHED');
    });

    it.each([
        ['APPROVED', true, true],
        ['APPROVED', false, false],
        ['PENDING', true, false]
    ] as const)('status of a %s video with the key %s answers publiclyVisible %s', async (moderationState, hasKey, publiclyVisible) => {
        await app().request(UPLOAD_PATH, { method: 'POST', body: formWith(buildMp4()) });
        Object.assign(rows[0] as Record<string, unknown>, { moderationState });
        eligible = hasKey;

        const res = await app().request(UPLOAD_PATH);

        expect(res.status, await res.clone().text()).toBe(200);
        expect((await res.json()).data.publiclyVisible).toBe(publiclyVisible);
    });

    it('lets the owner read the status and delete, and a repeated delete answers 404', async () => {
        await app().request(UPLOAD_PATH, {
            method: 'POST',
            body: formWith(buildMp4())
        });
        const get = await app().request(UPLOAD_PATH);
        expect((await get.json()).data.video.id).toBe(ASSET);
        const del = await app().request(`${UPLOAD_PATH}/${ASSET}`, {
            method: 'DELETE'
        });
        expect(del.status).toBe(200);
        expect(provider.size).toBe(0);
        const again = await app().request(`${UPLOAD_PATH}/${ASSET}`, {
            method: 'DELETE'
        });
        expect(again.status).toBe(404);
    });

    it('answers 400 on a malformed body before 404 for a stranger (shape before ownership)', async () => {
        actorId = STRANGER;
        const form = new FormData();
        form.set('other', 'x');
        const res = await app().request(UPLOAD_PATH, {
            method: 'POST',
            body: form
        });
        expect(res.status, await res.clone().text()).toBe(400);
    });

    it('checks write permission before validating upload and delete parameters', async () => {
        permissions = [];
        for (const [method, path] of [
            ['POST', `${ROOT}/invalid/videos/uploads`],
            ['DELETE', `${UPLOAD_PATH}/invalid`]
        ] as const) {
            const res = await app().request(path, { method });
            expect(res.status).toBe(403);
            expect((await res.json()).error.code).toBe('FORBIDDEN');
        }
        expect((await app().request(UPLOAD_PATH)).status).toBe(200);
    });

    it('rejects duplicate file fields before the plan gate', async () => {
        eligible = false;
        const form = formWith(buildMp4());
        form.append('file', new File(['extra'], 'extra.mp4'));
        const res = await app().request(UPLOAD_PATH, { method: 'POST', body: form });
        expect(res.status).toBe(400);
        expect((await res.json()).error.reason).toBe('INVALID_MULTIPART_DATA');
        expect(provider.size).toBe(0);
    });

    it('lets the owner read the status and delete after losing the edit capability on an archived listing', async () => {
        await app().request(UPLOAD_PATH, {
            method: 'POST',
            body: formWith(buildMp4())
        });
        editKey = false;
        eligible = false;
        status = PublicationStatusEnum.ARCHIVED;

        const get = await app().request(UPLOAD_PATH);
        expect(get.status, await get.clone().text()).toBe(200);
        expect((await get.json()).data.video.id).toBe(ASSET);

        const del = await app().request(`${UPLOAD_PATH}/${ASSET}`, {
            method: 'DELETE'
        });
        expect(del.status, await del.clone().text()).toBe(200);
        expect(provider.size).toBe(0);
    });

    it('still refuses an upload on an archived listing or without the edit capability', async () => {
        status = PublicationStatusEnum.ARCHIVED;
        const archived = await app().request(UPLOAD_PATH, {
            method: 'POST',
            body: formWith(buildMp4())
        });
        expect(archived.status).toBe(404);
        status = PublicationStatusEnum.PUBLISHED;
        editKey = false;
        const noKey = await app().request(UPLOAD_PATH, {
            method: 'POST',
            body: formWith(buildMp4())
        });
        expect(noKey.status).toBe(403);
        expect(provider.size).toBe(0);
    });

    it('answers 404 to a stranger on status and delete (never 403)', async () => {
        actorId = STRANGER;
        expect((await app().request(UPLOAD_PATH)).status).toBe(404);
        const del = await app().request(`${UPLOAD_PATH}/${ASSET}`, {
            method: 'DELETE'
        });
        expect(del.status).toBe(404);
    });
});
