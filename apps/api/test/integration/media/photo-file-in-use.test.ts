/**
 * No route deletes the file of a photo that something still shows, against a real
 * PostgreSQL and a fake photo provider.
 */
import { destinations, eq, getDb, inArray, sql, users, venueMedia, venues } from '@repo/db';
import { resolveEnvironment } from '@repo/media/server';
import { InMemoryImageProvider } from '@repo/media/test-utils';
import { PermissionEnum, PublicationStatusEnum, RoleEnum, VerticalEnum } from '@repo/schemas';
import { afterAll, afterEach, beforeAll, describe, expect, it, vi } from 'vitest';

const storage = vi.hoisted(() => ({ provider: null as unknown }));
vi.mock('../../../src/services/media', () => ({ getMediaProvider: () => storage.provider }));

import { initApp } from '../../../src/app';
import { guideService } from '../../../src/routes/experience/departure-service';
import { deletePartnerLogoOrphans } from '../../../src/services/partner-presence/partner-logo-orphan-cleanup';
import { validateApiEnv } from '../../../src/utils/env';
import { getPurgeAfterCommit } from '../../../src/utils/listing-publication/purge-ports';
import { testDb } from '../../e2e/setup/test-database';
import {
    actorHeaders,
    createDestination,
    createOwner,
    createVerticalListing
} from '../listing-publication/publication-routes.helpers';

const app = initApp();
/** A valid 1x1 PNG, for the routes that check the uploaded bytes. */
const PNG = Buffer.from(
    'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==',
    'base64'
);
const provider = new InMemoryImageProvider();
storage.provider = provider;
const created = { users: [] as string[], destinations: [] as string[], venues: [] as string[] };

beforeAll(async () => {
    process.env.HOSPEDA_ALLOW_MOCK_ACTOR = 'true';
    await testDb.setup();
    validateApiEnv();
});
afterEach(async () => {
    const db = getDb();
    const venueIds = created.venues.splice(0);
    const destinationIds = created.destinations.splice(0);
    const userIds = created.users.splice(0);
    if (venueIds.length > 0) await db.delete(venues).where(inArray(venues.id, venueIds));
    if (destinationIds.length > 0) {
        await db.delete(destinations).where(inArray(destinations.id, destinationIds));
    }
    for (const id of userIds) {
        await db.execute(sql`DELETE FROM experience_guide WHERE owner_id = ${id}::uuid`);
    }
    if (userIds.length > 0) await db.delete(users).where(inArray(users.id, userIds));
});
afterAll(async () => testDb.teardown());

async function owner(): Promise<string> {
    const { id } = await createOwner();
    created.users.push(id);
    return id;
}

async function destination(): Promise<string> {
    const id = await createDestination();
    created.destinations.push(id);
    return id;
}

async function venue(ownerId: string): Promise<string> {
    const id = await createVerticalListing({
        vertical: VerticalEnum.VENUE,
        ownerId,
        destinationId: await destination(),
        status: PublicationStatusEnum.DRAFT,
        complete: false
    });
    created.venues.push(id);
    return id;
}

async function upload(folder: string) {
    return provider.upload({
        file: Buffer.from('x'),
        folder: `hospeda/${resolveEnvironment()}/${folder}`,
        publicId: `gallery/${crypto.randomUUID()}`
    });
}

async function show(
    venueId: string,
    photo: { readonly url: string; readonly publicId: string },
    values: Partial<typeof venueMedia.$inferInsert> = {}
): Promise<string> {
    const [row] = await getDb()
        .insert(venueMedia)
        .values({ venueId, url: photo.url, publicId: photo.publicId, sortOrder: 0, ...values })
        .returning({ id: venueMedia.id });
    return row?.id as string;
}

const stored = (publicId: string): boolean => provider.get(publicId) !== undefined;

const adminHeaders = (id: string) =>
    actorHeaders({ id, role: RoleEnum.ADMIN, permissions: Object.values(PermissionEnum) });

function discard(input: {
    readonly publicId: string;
    readonly actorId: string;
    readonly admin?: boolean;
}) {
    const { publicId, actorId, admin = false } = input;
    const path = admin ? 'admin/media' : 'protected/media/delete-entity';
    return app.request(`/api/v1/${path}?publicId=${encodeURIComponent(publicId)}`, {
        method: 'DELETE',
        headers: admin ? adminHeaders(actorId) : actorHeaders({ id: actorId })
    });
}

const ROUTES: readonly (readonly [string, boolean])[] = [
    ['owner', false],
    ['admin', true]
];

describe('deleting an uploaded file by its public id', () => {
    it.each(ROUTES)('%s route: refuses a file a live photo shows', async (_name, admin) => {
        const actorId = await owner();
        const venueId = await venue(actorId);
        const photo = await upload(`venues/${venueId}`);
        await show(venueId, photo);

        const response = await discard({ publicId: photo.publicId, actorId, admin });

        expect(stored(photo.publicId)).toBe(true);
        expect(response.status).toBe(409);
        const { error } = (await response.json()) as { error: Record<string, unknown> };
        expect(error).toMatchObject({ code: 'CONFLICT', reason: 'MEDIA_IN_USE' });
        expect(JSON.stringify(error)).not.toContain(venueId);
    });

    it.each(ROUTES)('%s route: deletes a discarded upload nobody shows', async (_name, admin) => {
        const actorId = await owner();
        const photo = await upload(`venues/${await venue(actorId)}`);

        const response = await discard({ publicId: photo.publicId, actorId, admin });

        expect(response.status).toBe(200);
        expect(stored(photo.publicId)).toBe(false);
    });

    it('answers 404 for a foreign listing, whether or not the file is in use', async () => {
        const venueId = await venue(await owner());
        const used = await upload(`venues/${venueId}`);
        const unused = await upload(`venues/${venueId}`);
        await show(venueId, used);
        const stranger = await owner();

        for (const { publicId } of [used, unused]) {
            const response = await discard({ publicId, actorId: stranger });
            expect(response.status).toBe(404);
            expect(stored(publicId)).toBe(true);
        }
    });
});

describe('purge of a listing', () => {
    it('keeps a file another listing shows and still clears the purged row', async () => {
        const purged = await venue(await owner());
        const alive = await venue(await owner());
        const photo = await upload(`venues/${purged}`);
        const mediaId = await show(purged, photo, { remoteDeletionPendingAt: new Date() });
        const other = await show(alive, photo);
        const remove = (id: string) =>
            getPurgeAfterCommit().deleteRemoteMedia({
                vertical: VerticalEnum.VENUE,
                mediaId: id,
                publicId: photo.publicId
            });

        await remove(mediaId);

        expect(stored(photo.publicId)).toBe(true);
        const left = await getDb().select().from(venueMedia).where(eq(venueMedia.id, mediaId));
        expect(left).toEqual([]);

        await getDb()
            .update(venueMedia)
            .set({ remoteDeletionPendingAt: new Date() })
            .where(eq(venueMedia.id, other));
        await remove(other);
        expect(stored(photo.publicId)).toBe(false);
    });
});

describe('admin edit of a destination gallery', () => {
    it.each(['PATCH', 'PUT'])('%s deletes the removed file on save, not before', async (method) => {
        const adminId = await owner();
        const id = await destination();
        const gone = await upload(`destinations/${id}`);
        const shared = await upload(`destinations/${id}`);
        const kept = await upload(`destinations/${id}`);
        const image = ({ url }: { readonly url: string }) => ({
            url,
            moderationState: 'APPROVED'
        });
        await getDb()
            .update(destinations)
            .set({
                description: 'A destination description long enough for the admin response.',
                media: { gallery: [gone, shared, kept].map(image) } as never
            })
            .where(eq(destinations.id, id));
        await show(await venue(adminId), shared);

        const early = await discard({ publicId: gone.publicId, actorId: adminId, admin: true });
        expect(early.status).toBe(409);
        expect(stored(gone.publicId)).toBe(true);

        const response = await app.request(`/api/v1/admin/destinations/${id}`, {
            method,
            headers: adminHeaders(adminId),
            body: JSON.stringify({ media: { gallery: [image(kept)] } })
        });

        expect(response.status).toBe(200);
        expect(stored(gone.publicId)).toBe(false);
        expect(stored(shared.publicId)).toBe(true);
        expect(stored(kept.publicId)).toBe(true);
    });
});

describe('closing an account', () => {
    it('keeps the photo of a guide that a listing also shows', async () => {
        const closing = await owner();
        const adminId = await owner();
        const shared = await upload('experiences/guide-a');
        const own = await upload('experiences/guide-b');
        await show(await venue(await owner()), shared);
        for (const photo of [shared, own]) {
            await getDb().execute(sql`
                INSERT INTO experience_guide (owner_id, name, photo_url, photo_public_id, languages)
                VALUES (${closing}::uuid, 'Shared photo guide', ${photo.url}, ${photo.publicId},
                    ARRAY['es'])`);
        }

        const response = await app.request(`/api/v1/admin/users/${closing}/close-on-request`, {
            method: 'POST',
            headers: adminHeaders(adminId),
            body: JSON.stringify({ reason: 'The owner asked by mail to close it' })
        });

        expect(response.status).toBe(200);
        expect(stored(shared.publicId)).toBe(true);
        expect(stored(own.publicId)).toBe(false);
    });
});

describe.each([
    ['another row still shows the file', true],
    ['nothing else shows the file', false]
])('cleanup after the row is written, when %s', (_name, shared) => {
    async function photo(folder: string) {
        const file = await upload(folder);
        if (shared) await show(await venue(await owner()), file);
        return file;
    }

    async function guide(ownerId: string, file: { url: string; publicId: string }) {
        const { rows } = await getDb().execute<{ id: string }>(sql`
            INSERT INTO experience_guide (owner_id, name, photo_url, photo_public_id, languages)
            VALUES (${ownerId}::uuid, 'Shared photo guide', ${file.url}, ${file.publicId},
                ARRAY['es']) RETURNING id`);
        return rows[0]?.id as string;
    }

    it.each(['/photo', ''])('DELETE guide%s', async (suffix) => {
        const actorId = await owner();
        const file = await photo('experiences/guide-c');
        const id = await guide(actorId, file);

        const response = await app.request(`/api/v1/protected/experience-guides/${id}${suffix}`, {
            method: 'DELETE',
            headers: actorHeaders({ id: actorId })
        });

        expect(response.status).toBe(200);
        expect(stored(file.publicId)).toBe(shared);
    });

    it('replacing a guide photo', async () => {
        const actorId = await owner();
        const file = await photo('experiences/guide-d');
        const id = await guide(actorId, file);
        // The plan gate has its own tests; this one is about the replaced file.
        const gate = vi
            .spyOn(guideService, 'assertCanEdit')
            .mockResolvedValue({ data: { allowed: true } });
        const body = new FormData();
        body.append('file', new File([PNG], 'guide.png', { type: 'image/png' }));
        const { 'content-type': _json, ...headers } = actorHeaders({ id: actorId });

        const response = await app.request(`/api/v1/protected/experience-guides/${id}/photo`, {
            method: 'POST',
            headers,
            body
        });
        gate.mockRestore();

        expect(response.status).toBe(200);
        expect(stored(file.publicId)).toBe(shared);
    });

    it('removing a venue menu file', async () => {
        const actorId = await owner();
        const venueId = await venue(actorId);
        const file = await photo(`venues/${venueId}`);
        await getDb()
            .update(venues)
            .set({
                menuFileUrl: file.url,
                menuFilePublicId: file.publicId,
                menuFileKind: 'image'
            })
            .where(eq(venues.id, venueId));

        const response = await app.request(`/api/v1/protected/venues/${venueId}/menu-file`, {
            method: 'DELETE',
            headers: adminHeaders(actorId)
        });

        expect(response.status).toBe(200);
        expect(stored(file.publicId)).toBe(shared);
        const [row] = await getDb().select().from(venues).where(eq(venues.id, venueId));
        expect(row?.menuFilePublicId).toBeNull();
    });

    it('discarding a partner logo', async () => {
        const partnerId = crypto.randomUUID();
        const file = await photo(`partners/${partnerId}/logo`);

        const result = await deletePartnerLogoOrphans({
            partnerId,
            urls: [file.url],
            mediaProvider: provider,
            cloudName: 'test-cloud'
        });

        expect(stored(file.publicId)).toBe(shared);
        expect(result).toEqual({
            deleted: shared ? [] : [file.publicId],
            skipped: shared ? 1 : 0,
            failed: []
        });
    });
});
