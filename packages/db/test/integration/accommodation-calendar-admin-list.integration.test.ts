/**
 * HOS-3809 (AC-F7b-7.1 / 7.2): the admin list of calendar connections, against PostgreSQL.
 */
import { CalendarSyncStatusEnum, OccupancySourceEnum, PublicationStatusEnum } from '@repo/schemas';
import { eq } from 'drizzle-orm';
import { afterAll, describe, expect, it } from 'vitest';
import { AccommodationCalendarSyncModel } from '../../src/models/accommodation/accommodationCalendarSync.model.ts';
import {
    accommodationCalendarSync,
    accommodations,
    destinations,
    users
} from '../../src/schemas/index.ts';
import type { DrizzleClient } from '../../src/types.ts';
import { closeTestPool, testData, withTestTransaction } from './helpers.ts';

afterAll(async () => {
    await closeTestPool();
});

const model = new AccommodationCalendarSyncModel();
const FEED = 'https://www.airbnb.com/calendar/ical/123.ics?s=feedsecret';

async function seedOwner(tx: DrizzleClient) {
    const [owner] = await tx
        .insert(users)
        .values(testData.user({ role: 'HOST' }))
        .returning();
    if (!owner) throw new Error('owner missing');
    const [destination] = await tx
        .insert(destinations)
        .values(testData.destination({ ownerId: owner.id }))
        .returning();
    if (!destination) throw new Error('destination missing');
    return { ownerId: owner.id, destinationId: destination.id };
}

async function seedConnection(
    tx: DrizzleClient,
    owner: Awaited<ReturnType<typeof seedOwner>>,
    input: {
        readonly name: string;
        readonly status?: CalendarSyncStatusEnum;
        readonly provider?: OccupancySourceEnum;
        readonly lastSyncAt?: string | null;
        readonly lastErrorMessage?: string;
        readonly isActive?: boolean;
        readonly deleted?: boolean;
        readonly remoteDeletionPending?: boolean;
    }
) {
    const [accommodation] = await tx
        .insert(accommodations)
        .values({
            ...owner,
            publicationStatus: PublicationStatusEnum.PUBLISHED,
            inactiveSince: new Date(),
            deadlinesVersion: 1,
            slug: `${input.name}-${crypto.randomUUID().slice(0, 8)}`,
            name: input.name,
            summary: 'Admin calendar list fixture.',
            type: 'HOUSE',
            description: 'Accommodation inserted for the admin calendar list test.',
            deletedAt: input.deleted ? new Date() : null
        })
        .returning();
    if (!accommodation) throw new Error('accommodation missing');
    const [connection] = await tx
        .insert(accommodationCalendarSync)
        .values({
            accommodationId: accommodation.id,
            provider: input.provider ?? OccupancySourceEnum.AIRBNB,
            lastSyncStatus: input.status ?? CalendarSyncStatusEnum.OK,
            lastSyncAt: input.lastSyncAt ? new Date(input.lastSyncAt) : null,
            lastErrorMessage: input.lastErrorMessage ?? null,
            isActive: input.isActive ?? true,
            externalCalendarId: 'calendar-secret',
            syncToken: 'sync-secret',
            accessTokenCiphertext: 'access-secret',
            accessTokenIv: 'iv-secret',
            accessTokenAuthTag: 'tag-secret',
            refreshTokenCiphertext: 'refresh-secret',
            remoteDeletionPendingAt: input.remoteDeletionPending ? new Date() : null,
            createdById: owner.ownerId
        })
        .returning();
    if (!connection) throw new Error('connection missing');
    return { accommodation, connection };
}

const PAGE = { page: 1, pageSize: 20 };

describe('AccommodationCalendarSyncModel.listForAdmin', () => {
    it('counts the same active errors as the list and uses the oldest known last run', async () => {
        await withTestTransaction(async (tx) => {
            await tx.delete(accommodationCalendarSync);
            const owner = await seedOwner(tx);
            const status = CalendarSyncStatusEnum.ERROR;
            const oldestAt = new Date('2026-12-01');
            await seedConnection(tx, owner, {
                name: 'old',
                status,
                lastSyncAt: oldestAt.toISOString()
            });
            await seedConnection(tx, owner, { name: 'new', status, lastSyncAt: '2026-12-10' });
            await seedConnection(tx, owner, { name: 'unknown', status });
            await seedConnection(tx, owner, { name: 'inactive', status, isActive: false });
            await seedConnection(tx, owner, { name: 'deleted', status, deleted: true });
            await seedConnection(tx, owner, {
                name: 'purged',
                status,
                remoteDeletionPending: true
            });
            await seedConnection(tx, owner, { name: 'ok' });
            const list = await model.listForAdmin({ ...PAGE, status, isActive: true }, tx);
            expect(list.total).toBe(3);
            expect(await model.countActiveErrors({ tx })).toEqual({ count: list.total, oldestAt });
        });
    });
    it('lists errors first, then pending, then healthy, each group by its latest run', async () => {
        await withTestTransaction(async (tx) => {
            await tx.delete(accommodationCalendarSync);
            const [first, second] = [await seedOwner(tx), await seedOwner(tx)];
            const { OK, ERROR, PENDING } = CalendarSyncStatusEnum;
            await seedConnection(tx, first, { name: 'ok', lastSyncAt: '2026-12-20' });
            await seedConnection(tx, first, { name: 'never', status: OK });
            await seedConnection(tx, second, { name: 'pending', status: PENDING });
            await seedConnection(tx, second, {
                name: 'old-error',
                status: ERROR,
                lastSyncAt: '2026-12-01'
            });
            await seedConnection(tx, first, {
                name: 'new-error',
                status: ERROR,
                lastSyncAt: '2026-12-10'
            });

            const { items, total } = await model.listForAdmin(PAGE, tx);

            expect(items.map((item) => item.accommodationName)).toEqual([
                'new-error',
                'old-error',
                'pending',
                'ok',
                'never'
            ]);
            expect(total).toBe(5);
            expect(new Set(items.map((item) => item.ownerId))).toEqual(
                new Set([first.ownerId, second.ownerId])
            );
            const secondPage = await model.listForAdmin({ page: 2, pageSize: 2 }, tx);
            expect(secondPage.items.map((item) => item.accommodationName)).toEqual([
                'pending',
                'ok'
            ]);
            expect(secondPage.total).toBe(5);
        });
    });

    it('returns only the listed columns and hides addresses in the error', async () => {
        await withTestTransaction(async (tx) => {
            await tx.delete(accommodationCalendarSync);
            const owner = await seedOwner(tx);
            const { accommodation, connection } = await seedConnection(tx, owner, {
                name: 'broken',
                status: CalendarSyncStatusEnum.ERROR,
                lastSyncAt: '2026-12-10',
                lastErrorMessage: `Request to ${FEED} failed, retried webcal://p1.example.com/x?s=feedsecret and www.airbnb.com/calendar/ical/123.ics?s=feedsecret with HTTP 404`
            });

            const { items } = await model.listForAdmin(PAGE, tx);

            expect(items).toEqual([
                {
                    id: connection.id,
                    accommodationId: accommodation.id,
                    accommodationName: 'broken',
                    accommodationSlug: accommodation.slug,
                    ownerId: owner.ownerId,
                    provider: 'AIRBNB',
                    status: 'ERROR',
                    isActive: true,
                    lastSyncAt: new Date('2026-12-10'),
                    lastErrorMessage:
                        'Request to [dirección oculta] failed, retried [dirección oculta] and [dirección oculta] with HTTP 404'
                }
            ]);
            expect(JSON.stringify(items)).not.toContain('secret');
        });
    });

    it('filters by status, provider, accommodation and active', async () => {
        await withTestTransaction(async (tx) => {
            await tx.delete(accommodationCalendarSync);
            const owner = await seedOwner(tx);
            const google = await seedConnection(tx, owner, {
                name: 'google',
                provider: OccupancySourceEnum.GOOGLE_CALENDAR
            });
            await seedConnection(tx, owner, {
                name: 'failed',
                status: CalendarSyncStatusEnum.ERROR
            });
            await seedConnection(tx, owner, { name: 'inactive', isActive: false });
            const names = async (filters: Partial<Parameters<typeof model.listForAdmin>[0]>) => {
                const { items, total } = await model.listForAdmin({ ...PAGE, ...filters }, tx);
                expect(total).toBe(items.length);
                return items.map((item) => item.accommodationName).sort();
            };

            expect(await names({ status: CalendarSyncStatusEnum.ERROR })).toEqual(['failed']);
            expect(await names({ provider: OccupancySourceEnum.GOOGLE_CALENDAR })).toEqual([
                'google'
            ]);
            expect(await names({ accommodationId: google.accommodation.id })).toEqual(['google']);
            expect(await names({ isActive: false })).toEqual(['inactive']);
            expect(await names({ isActive: true })).toEqual(['failed', 'google']);
        });
    });

    it('leaves out deleted accommodations and rows waiting for their remote deletion', async () => {
        await withTestTransaction(async (tx) => {
            await tx.delete(accommodationCalendarSync);
            const owner = await seedOwner(tx);
            const live = await seedConnection(tx, owner, { name: 'live' });
            await seedConnection(tx, owner, { name: 'deleted', deleted: true });
            await seedConnection(tx, owner, { name: 'purged', remoteDeletionPending: true });

            const { items, total } = await model.listForAdmin(PAGE, tx);

            expect(items.map((item) => item.accommodationId)).toEqual([live.accommodation.id]);
            expect(total).toBe(1);

            await tx
                .update(accommodations)
                .set({ deletedAt: new Date() })
                .where(eq(accommodations.id, live.accommodation.id));
            expect((await model.listForAdmin(PAGE, tx)).total).toBe(0);
        });
    });
});
