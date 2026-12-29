/**
 * HOS-2588: the persisted lifecycle of the iCal export, against real rows.
 *
 * Rotating, revoking, an ownership transfer and manual-only filtering are
 * asserted through the service on a real Postgres. Only the entitlement lookup
 * is faked (a real effective set needs billing fixtures this suite does not
 * need); everything the feed decides from rows runs for real.
 */

import { accommodationOccupancy, getDb, sql } from '@repo/db';
import { OccupancySourceEnum, PublicationStatusEnum } from '@repo/schemas';
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';
import {
    getCalendarExportState,
    issueCalendarExport,
    readCalendarExportFeed,
    revokeCalendarExport
} from '../../../src/services/calendar-export/calendar-export.service';
import { addDaysToDate } from '../../../src/services/calendar-export/ical-feed';
import { getTodayInMarketTimezone } from '../../../src/services/calendar-sync/date-range';
import { testDb } from '../../e2e/setup/test-database';
import {
    createListing,
    createOwner,
    createVerticalDestination
} from '../listing-publication/publication-routes.helpers';

const entitlement = vi.hoisted(() => ({ value: 1 as number | undefined }));
vi.mock('../../../src/utils/listing-access/ports', () => ({
    getListingAccessPorts: () => ({
        // The feed reads the fresh (uncached) set; stub it, not the cached one.
        freshEffectiveSet: async () => ({ entitlements: { get: () => entitlement.value } })
    })
}));

const fixture = { ownerId: '', newOwnerId: '', listingId: '' };
const today = getTodayInMarketTimezone();
const manualDate = addDaysToDate({ date: today, days: 3 });
const importedDate = addDaysToDate({ date: today, days: 5 });

beforeAll(async () => {
    await testDb.setup();
    const owner = await createOwner();
    const newOwner = await createOwner();
    fixture.ownerId = owner.id;
    fixture.newOwnerId = newOwner.id;
    fixture.listingId = await createListing({
        ownerId: owner.id,
        destinationId: await createVerticalDestination(),
        status: PublicationStatusEnum.PUBLISHED
    });
    await getDb()
        .insert(accommodationOccupancy)
        .values([
            {
                accommodationId: fixture.listingId,
                date: manualDate,
                source: OccupancySourceEnum.MANUAL,
                createdById: owner.id
            },
            {
                accommodationId: fixture.listingId,
                date: importedDate,
                source: OccupancySourceEnum.AIRBNB,
                createdById: owner.id
            }
        ]);
});

afterAll(async () => {
    const db = getDb();
    if (fixture.listingId) {
        await db.execute(
            sql`DELETE FROM accommodation_calendar_export WHERE accommodation_id = ${fixture.listingId}::uuid`
        );
        await db.execute(
            sql`DELETE FROM accommodation_occupancy WHERE accommodation_id = ${fixture.listingId}::uuid`
        );
        await db.execute(
            sql`UPDATE accommodations SET deleted_at = now() WHERE id = ${fixture.listingId}::uuid AND deleted_at IS NULL`
        );
    }
    for (const userId of [fixture.ownerId, fixture.newOwnerId].filter(Boolean)) {
        await db.execute(
            sql`UPDATE users SET deleted_at = now() WHERE id = ${userId}::uuid AND deleted_at IS NULL`
        );
    }
    await testDb.teardown();
});

describe('calendar export lifecycle (persisted)', () => {
    it('serves manual blocks only, never an imported date', async () => {
        const { token } = await issueCalendarExport({
            accommodationId: fixture.listingId,
            unitId: null,
            ownerId: fixture.ownerId
        });

        const feed = await readCalendarExportFeed({ token });

        expect(feed.kind).toBe('ok');
        if (feed.kind === 'ok') {
            expect(feed.body).toContain(`DTSTART;VALUE=DATE:${manualDate.replaceAll('-', '')}`);
            expect(feed.body).not.toContain(importedDate.replaceAll('-', ''));
        }
    });

    it('rotating leaves exactly one valid token and keeps one row', async () => {
        const first = await issueCalendarExport({
            accommodationId: fixture.listingId,
            unitId: null,
            ownerId: fixture.ownerId
        });
        const second = await issueCalendarExport({
            accommodationId: fixture.listingId,
            unitId: null,
            ownerId: fixture.ownerId
        });

        expect(await readCalendarExportFeed({ token: first.token })).toEqual({ kind: 'not_found' });
        expect((await readCalendarExportFeed({ token: second.token })).kind).toBe('ok');
        const rows = await getDb().execute(
            sql`SELECT count(*)::int AS n FROM accommodation_calendar_export WHERE accommodation_id = ${fixture.listingId}::uuid`
        );
        expect((rows.rows[0] as { n: number }).n).toBe(1);
    });

    it('simultaneous first issues all answer and leave one valid token (HOS-4089)', async () => {
        for (let round = 0; round < 10; round += 1) {
            await getDb().execute(
                sql`DELETE FROM accommodation_calendar_export WHERE accommodation_id = ${fixture.listingId}::uuid`
            );
            const answers = await Promise.allSettled(
                Array.from({ length: 6 }, () =>
                    issueCalendarExport({
                        accommodationId: fixture.listingId,
                        unitId: null,
                        ownerId: fixture.ownerId
                    })
                )
            );
            const issued = answers.flatMap((answer) =>
                answer.status === 'fulfilled' ? [answer.value] : []
            );
            expect(issued).toHaveLength(6);
            const feeds = await Promise.all(
                issued.map(({ token }) => readCalendarExportFeed({ token }))
            );
            expect(feeds.filter(({ kind }) => kind === 'ok')).toHaveLength(1);
        }
    });

    it('an issue waits for another one of the same listing (HOS-4089)', async () => {
        let settled = false;
        let pending: Promise<unknown> = Promise.resolve();
        await getDb().transaction(async (tx) => {
            await tx.execute(
                sql`SELECT id FROM accommodations WHERE id = ${fixture.listingId}::uuid FOR NO KEY UPDATE`
            );
            pending = issueCalendarExport({
                accommodationId: fixture.listingId,
                unitId: null,
                ownerId: fixture.ownerId
            }).finally(() => {
                settled = true;
            });
            await new Promise((resolve) => setTimeout(resolve, 500));
            expect(settled).toBe(false);
        });

        await pending;
        expect(settled).toBe(true);
    });

    it('revoking stops the feed, is idempotent, and issuing again revives it', async () => {
        const issued = await issueCalendarExport({
            accommodationId: fixture.listingId,
            unitId: null,
            ownerId: fixture.ownerId
        });

        expect(
            await revokeCalendarExport({ accommodationId: fixture.listingId, unitId: null })
        ).toEqual({
            revoked: true
        });
        expect(
            await revokeCalendarExport({ accommodationId: fixture.listingId, unitId: null })
        ).toEqual({
            revoked: false
        });
        expect(await readCalendarExportFeed({ token: issued.token })).toEqual({
            kind: 'not_found'
        });

        const again = await issueCalendarExport({
            accommodationId: fixture.listingId,
            unitId: null,
            ownerId: fixture.ownerId
        });
        expect((await readCalendarExportFeed({ token: again.token })).kind).toBe('ok');
    });

    it('answers not_found once the owner lost the entitlement, and ok again when regained', async () => {
        const { token } = await issueCalendarExport({
            accommodationId: fixture.listingId,
            unitId: null,
            ownerId: fixture.ownerId
        });

        entitlement.value = undefined;
        expect(await readCalendarExportFeed({ token })).toEqual({ kind: 'not_found' });

        entitlement.value = 1;
        expect((await readCalendarExportFeed({ token })).kind).toBe('ok');
    });

    it('after an ownership transfer the old link dies and the new owner sees none', async () => {
        const { token } = await issueCalendarExport({
            accommodationId: fixture.listingId,
            unitId: null,
            ownerId: fixture.ownerId
        });

        await getDb().execute(
            sql`UPDATE accommodations SET owner_id = ${fixture.newOwnerId}::uuid WHERE id = ${fixture.listingId}::uuid`
        );

        expect(await readCalendarExportFeed({ token })).toEqual({ kind: 'not_found' });
        expect(
            await getCalendarExportState({
                accommodationId: fixture.listingId,
                unitId: null,
                ownerId: fixture.newOwnerId
            })
        ).toEqual({ active: false, issuedAt: null, rotatedAt: null });
    });
});
