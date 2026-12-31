/**
 * Deleting units and groups over the real routes, the real plan catalog and a real database
 * (HOS-4475): what the outside sees afterwards. The rules are in
 * `packages/service-core/test/integration/services/unit-deletion*.integration.test.ts`.
 */
import { randomUUID } from 'node:crypto';
import {
    accommodationCalendarSync,
    accommodationMedia,
    accommodationOccupancy,
    accommodations,
    accommodationUnits,
    conversations,
    eq,
    getDb
} from '@repo/db';
import { LimitKeyEnum, OccupancySourceEnum, PublicationStatusEnum } from '@repo/schemas';
import {
    type CalendarConnectionRevocationPort,
    getCalendarConnectionRevocationPort,
    setCalendarConnectionRevocationPort
} from '@repo/service-core';
import { runRemoteDeletionRetry } from '@repo/verticals';
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';

const storage = vi.hoisted(() => {
    // Before any import: the environment is validated once.
    vi.stubEnv('HOSPEDA_ALLOW_MOCK_ACTOR', 'true');
    return { deleted: [] as string[] };
});
vi.mock('../../../src/services/media', async (importOriginal) => ({
    ...(await importOriginal<Record<string, unknown>>()),
    getMediaProvider: () => ({
        delete: async ({ publicId }: { readonly publicId: string }) => {
            storage.deleted.push(publicId);
            return { wasPresent: true };
        }
    })
}));

import { initApp } from '../../../src/app';
import {
    issueCalendarExport,
    readCalendarExportFeed
} from '../../../src/services/calendar-export/calendar-export.service';
import { validateApiEnv } from '../../../src/utils/env';
import { getRemoteDeletionRetryPorts } from '../../../src/utils/listing-publication/remote-deletion-retry-ports';
import { testDb } from '../../e2e/setup/test-database';
import { ensureAccommodationCatalog } from './publication-routes.helpers';
import { ownerWithPlan, type SeededUnits, seedUnits } from './unit-publication.helpers';
import { callAs, unitOwner } from './unit-visibility.helpers';

const NIGHT = '2099-01-10';
const app = initApp();
const revoked: string[] = [];
let previous: CalendarConnectionRevocationPort | undefined;
let ownerId: string;
let seeded: SeededUnits;
let unitId: string;

beforeAll(async () => {
    await testDb.setup();
    validateApiEnv();
    previous = getCalendarConnectionRevocationPort();
    setCalendarConnectionRevocationPort({
        revoke: async ({ connectionId }) => {
            revoked.push(connectionId);
            return { revoked: true };
        }
    });
});
beforeEach(async () => {
    await testDb.clean();
    await ensureAccommodationCatalog();
    ownerId = await ownerWithPlan({ [LimitKeyEnum.MAX_COMPLEX_UNITS]: 3 }, 'COMPLEX', [
        'edit_accommodation_info',
        'can_sync_external_calendar'
    ]);
    seeded = await seedUnits({ ownerId, published: 2, complete: true });
    unitId = seeded.published[0] ?? '';
    storage.deleted.length = 0;
    revoked.length = 0;
});
afterAll(async () => {
    setCalendarConnectionRevocationPort(previous);
    await testDb.teardown();
});

const remove = (path: string, id = ownerId) =>
    callAs(app, { id }, 'DELETE', `${seeded.listingId}/${path}`);
const setListing = (values: Partial<typeof accommodations.$inferInsert>) =>
    getDb().update(accommodations).set(values).where(eq(accommodations.id, seeded.listingId));
const occupy = () =>
    getDb().insert(accommodationOccupancy).values({
        accommodationId: seeded.listingId,
        unitId,
        date: NIGHT,
        source: OccupancySourceEnum.AIRBNB,
        eventTitle: 'Reserva de Juana Pérez',
        note: 'Llega tarde',
        createdById: ownerId
    });

it('asks over HTTP without anything of the guest, and the token confirms (AC-5.6)', async () => {
    await occupy();

    const { status, error } = await remove(`units/${unitId}`);

    expect(status).toBe(409);
    expect(error?.details).toEqual({
        ranges: [{ unitId, name: 'Unidad 0', source: 'AIRBNB', from: NIGHT, to: '2099-01-11' }],
        total: 1,
        occupancyToken: expect.stringMatching(/^[0-9a-f]{64}$/)
    });
    const { occupancyToken } = error?.details as { occupancyToken: string };
    const confirmed = await remove(`units/${unitId}?occupancyToken=${occupancyToken}`);
    expect(confirmed).toMatchObject({ status: 200, data: { deleted: true } });
    expect((await remove(`units/${unitId}?occupancyToken=${occupancyToken}`)).status).toBe(404);
});

it('AC-5.7: the export link of a deleted unit answers as one that never existed', async () => {
    const link = { accommodationId: seeded.listingId, unitId, ownerId };
    const { token } = await issueCalendarExport(link);
    const feed = async (path: string) => {
        const response = await app.request(path, { headers: { 'user-agent': 'vitest' } });
        const { error } = (await response.json()) as { error?: { code: string; message: string } };
        return { status: response.status, code: error?.code, message: error?.message };
    };
    const url = (value: string) => `/api/v1/public/calendar-exports/${value}.ics`;
    expect((await app.request(url(token), { headers: { 'user-agent': 'vitest' } })).status).toBe(
        200
    );

    expect((await remove(`units/${unitId}`)).status).toBe(200);

    const gone = await feed(url(token));
    expect(gone.status).toBe(404);
    expect(gone).toEqual(await feed(url('A'.repeat(token.length))));
    expect(await readCalendarExportFeed({ token, today: NIGHT })).toEqual({ kind: 'not_found' });
});

it('the daily retry deletes the photos of the group and revokes the calendars of its units', async () => {
    const { listingId, groupId } = seeded;
    await setListing({ publicationStatus: PublicationStatusEnum.DRAFT });
    const publicId = `hospeda/test/${randomUUID()}`;
    await getDb()
        .insert(accommodationMedia)
        .values({
            accommodationId: listingId,
            unitGroupId: groupId,
            url: `https://res.cloudinary.com/hospeda/image/upload/v1/${publicId}.jpg`,
            moderationState: 'APPROVED',
            state: 'archived',
            sortOrder: 1
        });
    const [connection] = await getDb()
        .insert(accommodationCalendarSync)
        .values({
            accommodationId: listingId,
            unitId,
            provider: 'GOOGLE_CALENDAR',
            accessTokenCiphertext: 'x',
            accessTokenIv: 'x',
            accessTokenAuthTag: 'x',
            createdById: ownerId
        })
        .returning({ id: accommodationCalendarSync.id });

    expect((await remove(`unit-groups/${groupId}`)).status).toBe(200);
    // Nothing remote inside the request.
    expect([storage.deleted, revoked]).toEqual([[], []]);

    const { complete } = await runRemoteDeletionRetry({
        ports: { ...getRemoteDeletionRetryPorts(), monitor: { ping: async () => undefined } }
    });

    expect(complete).toBe(true);
    expect(storage.deleted).toContain(publicId);
    expect(revoked).toContain(connection?.id);
    const ofTheGroup = await getDb()
        .select()
        .from(accommodationMedia)
        .where(eq(accommodationMedia.unitGroupId, groupId));
    expect(ofTheGroup).toEqual([]);
    const connections = await getDb()
        .select()
        .from(accommodationCalendarSync)
        .where(eq(accommodationCalendarSync.unitId, unitId));
    expect(connections).toEqual([]);
});

it('AC-10.7: an old inquiry keeps the name of the deleted group', async () => {
    await setListing({ publicationStatus: PublicationStatusEnum.DRAFT });
    const requestedUnits = [{ unitGroupId: seeded.groupId, name: 'Para 4', count: 1 }];
    const [conversation] = await getDb()
        .insert(conversations)
        .values({ accommodationId: seeded.listingId, userId: ownerId, requestedUnits })
        .returning({ id: conversations.id });
    const isTheInquiry = eq(conversations.id, conversation?.id ?? '');
    try {
        expect((await remove(`unit-groups/${seeded.groupId}`)).status).toBe(200);
        const [saved] = await getDb().select().from(conversations).where(isTheInquiry);
        expect(saved?.requestedUnits).toEqual(requestedUnits);
    } finally {
        await getDb().delete(conversations).where(isTheInquiry);
    }
});

describe('what it refuses', () => {
    it.each([
        PublicationStatusEnum.ARCHIVED,
        PublicationStatusEnum.PURGED
    ])('a listing that is %s cannot be edited', async (publicationStatus) => {
        await setListing({ publicationStatus });
        expect((await remove(`units/${unitId}`)).status).toBeGreaterThanOrEqual(400);
        const [unit] = await getDb()
            .select()
            .from(accommodationUnits)
            .where(eq(accommodationUnits.id, unitId));
        expect(unit?.deletedAt).toBeNull();
    });

    it('the listing of somebody else, a missing unit and the last one in service', async () => {
        expect((await remove(`units/${unitId}`, await unitOwner())).status).toBe(404);
        expect((await remove(`units/${randomUUID()}`)).status).toBe(404);
        const { status, error } = await remove(`unit-groups/${seeded.groupId}`);
        expect(status).toBe(409);
        expect(error).toMatchObject({ code: 'LAST_OPERATIVE_UNIT' });
        expect(error).not.toHaveProperty('details');
    });
});
