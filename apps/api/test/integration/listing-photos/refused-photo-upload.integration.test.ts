/**
 * A refused photo leaves no file behind (HOS-55), over the real routes and a real database. The
 * image provider is a fake that only remembers what it was asked: nothing leaves the process.
 *
 * It also covers the upload of an image for a unit group, which is judged against the cap of the
 * group and not against the one of the gallery.
 */
import { randomUUID } from 'node:crypto';
import {
    accommodationMedia,
    accommodations,
    accommodationUnitGroups,
    eq,
    getDb,
    isNull
} from '@repo/db';
import { PermissionEnum, PublicationStatusEnum } from '@repo/schemas';
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';

const provider = vi.hoisted(() => {
    // Before any import: the environment is validated once.
    vi.stubEnv('HOSPEDA_CLOUDINARY_CLOUD_NAME', 'hospeda');
    vi.stubEnv('HOSPEDA_ALLOW_MOCK_ACTOR', 'true');
    return {
        limits: {} as Record<string, number>,
        delete: vi.fn(async (_input: { publicId: string }) => ({ wasPresent: true })),
        upload: vi.fn(async ({ folder, publicId }: { folder: string; publicId: string }) => ({
            url: `https://res.cloudinary.com/hospeda/image/upload/v1/${folder}/${publicId}.png`,
            publicId: `${folder}/${publicId}`,
            width: 1,
            height: 1
        }))
    };
});
vi.mock('../../../src/services/media', () => ({
    getMediaProvider: () => provider,
    initializeMediaProvider: () => undefined
}));
/** The real listing facts, with an owner whose plan grants exactly `provider.limits`. */
vi.mock('../../../src/utils/listing-access/ports', async (importOriginal) => {
    const actual = await importOriginal<typeof import('../../../src/utils/listing-access/ports')>();
    const { rehydrateEffectiveSet } = await import('@repo/verticals');
    return {
        ...actual,
        getListingAccessPorts: () => ({
            ...actual.getListingAccessPorts(),
            billing: { coverage: async () => ({ covered: false, sources: [{ type: 'BASE' }] }) },
            listingLimitDelta: async () => [],
            preTrialDraftLimits: async () => new Map(),
            effectiveSet: async ({ userId, vertical }: { userId: string; vertical: never }) =>
                rehydrateEffectiveSet({
                    version: 1,
                    userId,
                    vertical,
                    hasLiveNonTrialTitle: false,
                    inheritsTouristVip: false,
                    entries: [
                        { key: 'edit_accommodation_info', value: 1, strategy: 'MAX' },
                        ...Object.entries(provider.limits).map(([key, value]) => ({
                            key,
                            value,
                            strategy: 'SUM' as const
                        }))
                    ]
                })
        })
    };
});

import { initApp } from '../../../src/app';
import { validateApiEnv } from '../../../src/utils/env';
import { testDb } from '../../e2e/setup/test-database';
import {
    actorHeaders,
    createListing,
    createOwner,
    createVerticalDestination
} from '../listing-publication/publication-routes.helpers';

const app = initApp();
const PNG = Buffer.from(
    'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8/5+hHgAHggJ/PchI7wAAAABJRU5ErkJggg==',
    'base64'
);

let ownerId: string;
let listingId: string;
let groupId: string;

const publicId = (name: string, folder = 'gallery') =>
    `hospeda/test/accommodations/${listingId}/${folder}/${name}`;
const imageUrl = (name: string, folder?: string) =>
    `https://res.cloudinary.com/hospeda/image/upload/v1/${publicId(name, folder)}.jpg`;

async function createAccommodation(family: 'COMPLEX' | 'SINGLE'): Promise<string> {
    const id = await createListing({
        ownerId,
        destinationId: await createVerticalDestination(),
        status: PublicationStatusEnum.DRAFT,
        complete: false
    });
    if (family === 'COMPLEX')
        await getDb()
            .update(accommodations)
            .set({ family, unitNoun: 'CABIN' })
            .where(eq(accommodations.id, id));
    return id;
}

const post = (path: string, body: unknown, id = ownerId) =>
    app.request(`/api/v1/protected/accommodations/${listingId}${path}`, {
        method: 'POST',
        headers: actorHeaders({ id }),
        body: JSON.stringify(body)
    });
const addToGroup = (name: string, options: { group?: string; id?: string } = {}) =>
    post(
        `/unit-groups/${options.group ?? groupId}/media`,
        { url: imageUrl(name) },
        options.id ?? ownerId
    );

async function uploadFor(unitGroupId?: string, entityType = 'accommodation') {
    const { 'content-type': _json, ...headers } = actorHeaders({
        id: ownerId,
        permissions: [PermissionEnum.ACCOMMODATION_UPDATE_OWN]
    });
    const form = new FormData();
    form.append('entityType', entityType);
    form.append('entityId', listingId);
    form.append('role', 'gallery');
    if (unitGroupId) form.append('unitGroupId', unitGroupId);
    form.append('file', new File([PNG], 'photo.png', { type: 'image/png' }));
    return app.request('/api/v1/protected/media/upload-entity', {
        method: 'POST',
        headers,
        body: form
    });
}

const storedUrls = async () =>
    (
        await getDb()
            .select({ url: accommodationMedia.url, unitGroupId: accommodationMedia.unitGroupId })
            .from(accommodationMedia)
            .where(isNull(accommodationMedia.deletedAt))
    ).map(({ url }) => url);

beforeAll(async () => {
    await testDb.setup();
    validateApiEnv();
});

beforeEach(async () => {
    vi.clearAllMocks();
    provider.limits = { max_photos_per_unit: 1, max_photos_per_accommodation: 1 };
    ownerId = (await createOwner()).id;
    listingId = await createAccommodation('COMPLEX');
    const [group] = await getDb()
        .insert(accommodationUnitGroups)
        .values({ accommodationId: listingId, name: 'Para 4' })
        .returning();
    groupId = group?.id ?? '';
});

afterAll(async () => testDb.teardown());

describe('a photo of a unit group', () => {
    it('that is saved keeps its file, and the refused one loses it', async () => {
        const saved = await addToGroup('first');
        const refused = await addToGroup('second');

        expect(saved.status).toBe(201);
        expect(refused.status).toBe(403);
        expect(((await refused.json()) as { error: unknown }).error).toMatchObject({
            code: 'LIMIT_REACHED',
            details: { limitKey: 'max_photos_per_unit', currentCount: 1, maxAllowed: 1 }
        });
        expect(provider.delete.mock.calls).toEqual([[{ publicId: publicId('second') }]]);
        expect(await storedUrls()).toContain(imageUrl('first'));
        expect(await storedUrls()).not.toContain(imageUrl('second'));
    });

    it('loses its file when the group does not exist', async () => {
        const response = await addToGroup('lost', { group: randomUUID() });

        expect(response.status).toBe(404);
        expect(provider.delete.mock.calls).toEqual([[{ publicId: publicId('lost') }]]);
    });

    it('never costs the file of a photo that is still there', async () => {
        await addToGroup('first');

        const again = await addToGroup('first');

        expect(again.status).toBe(403);
        expect(provider.delete).not.toHaveBeenCalled();
    });

    it('answers 404 to somebody else, who can delete nothing', async () => {
        const stranger = (await createOwner()).id;

        const response = await addToGroup('target', { id: stranger });

        expect(response.status).toBe(404);
        expect(provider.delete).not.toHaveBeenCalled();
    });

    it('cannot be used to delete an image outside the gallery folder', async () => {
        await addToGroup('first');

        await post(`/unit-groups/${groupId}/media`, { url: imageUrl('cover', 'featured') });
        await post(`/unit-groups/${groupId}/media`, { url: 'https://example.com/other.jpg' });

        expect(provider.delete).not.toHaveBeenCalled();
    });

    it('answers the same when the provider fails', async () => {
        await addToGroup('first');
        provider.delete.mockRejectedValueOnce(new Error('provider down'));

        expect((await addToGroup('second')).status).toBe(403);
    });
});

describe('the upload of an image', () => {
    it('for a group is judged by the cap of the group, with the gallery full', async () => {
        await getDb()
            .insert(accommodationMedia)
            .values({ accommodationId: listingId, url: imageUrl('general'), sortOrder: 0 });

        const general = await uploadFor();
        const group = await uploadFor(groupId);
        await addToGroup('first');
        const full = await uploadFor(groupId);

        expect([general.status, group.status, full.status]).toEqual([403, 200, 403]);
        expect(((await full.json()) as { error: unknown }).error).toMatchObject({
            code: 'LIMIT_REACHED',
            details: { limitKey: 'max_photos_per_unit' }
        });
        expect(provider.upload).toHaveBeenCalledTimes(1);
    });

    it('for the gallery does not look at the groups, which may be full', async () => {
        await addToGroup('first');

        expect((await uploadFor()).status).toBe(200);
    });

    it('for a group that is not of the listing uploads nothing', async () => {
        const unknown = await uploadFor(randomUUID());
        const other = await uploadFor(groupId, 'venue');

        expect([unknown.status, other.status]).toEqual([404, 400]);
        expect(provider.upload).not.toHaveBeenCalled();
    });
});
