/**
 * The export file of a common listing, compared whole with a copy taken BEFORE the export
 * learned about units (HOS-4089). External calendars subscribe to it: one changed byte in a
 * UID makes them replace every event.
 *
 * Everything is synthetic. The listing id is fixed because it goes into the UIDs.
 */
import { accommodationOccupancy, accommodations, eq, getDb } from '@repo/db';
import { OccupancySourceEnum, PublicationStatusEnum } from '@repo/schemas';
import { afterAll, beforeAll, expect, it, vi } from 'vitest';
import {
    issueCalendarExport,
    readCalendarExportFeed
} from '../../../src/services/calendar-export/calendar-export.service';
import { testDb } from '../../e2e/setup/test-database';
import {
    createListing,
    createOwner,
    createVerticalDestination
} from '../listing-publication/publication-routes.helpers';

vi.mock('../../../src/utils/listing-access/ports', () => ({
    getListingAccessPorts: () => ({
        freshEffectiveSet: async () => ({ entitlements: { get: () => 1 } })
    })
}));

const LISTING = '0a55e000-4089-4000-8000-000000000001';
const TODAY = '2027-02-27';

/** The file as the code before HOS-4089 wrote it. NEVER regenerate it from the current code. */
const FIXED_COPY = [
    'BEGIN:VCALENDAR',
    'VERSION:2.0',
    'PRODID:-//Hospeda//Availability Export//EN',
    'CALSCALE:GREGORIAN',
    'METHOD:PUBLISH',
    'BEGIN:VEVENT',
    'UID:121675fb0241641e68879f210c29e200@hospeda.com.ar',
    'DTSTAMP:20270115T123456Z',
    'DTSTART;VALUE=DATE:20270227',
    'DTEND;VALUE=DATE:20270228',
    'SUMMARY:Not available',
    'TRANSP:OPAQUE',
    'STATUS:CONFIRMED',
    'END:VEVENT',
    'BEGIN:VEVENT',
    'UID:c69a1ab949fee6220edebb93dea3fa2e@hospeda.com.ar',
    'DTSTAMP:20270201T000000Z',
    'DTSTART;VALUE=DATE:20270228',
    'DTEND;VALUE=DATE:20270301',
    'SUMMARY:Not available',
    'TRANSP:OPAQUE',
    'STATUS:CONFIRMED',
    'END:VEVENT',
    'BEGIN:VEVENT',
    'UID:91e1b133ac8f7ee05e67878d03313666@hospeda.com.ar',
    'DTSTAMP:20270115T123456Z',
    'DTSTART;VALUE=DATE:20270301',
    'DTEND;VALUE=DATE:20270302',
    'SUMMARY:Not available',
    'TRANSP:OPAQUE',
    'STATUS:CONFIRMED',
    'END:VEVENT',
    'BEGIN:VEVENT',
    'UID:0ac1b77e69b14b2215b79bf8ef0cf55d@hospeda.com.ar',
    'DTSTAMP:20270115T123456Z',
    'DTSTART;VALUE=DATE:20280227',
    'DTEND;VALUE=DATE:20280228',
    'SUMMARY:Not available',
    'TRANSP:OPAQUE',
    'STATUS:CONFIRMED',
    'END:VEVENT',
    'END:VCALENDAR',
    ''
].join('\r\n');
const FIXED_ETAG = '"e9413b47f7144f5e455428113e86c632"';

beforeAll(async () => {
    await testDb.setup();
});

afterAll(async () => {
    await testDb.teardown();
});

it('keeps the file of a common listing byte for byte', async () => {
    const owner = await createOwner();
    const createdId = await createListing({
        ownerId: owner.id,
        destinationId: await createVerticalDestination(),
        status: PublicationStatusEnum.PUBLISHED,
        complete: false
    });
    await getDb()
        .update(accommodations)
        .set({ id: LISTING })
        .where(eq(accommodations.id, createdId));
    const day = (
        date: string,
        extra: Partial<typeof accommodationOccupancy.$inferInsert> = {}
    ) => ({
        accommodationId: LISTING,
        date,
        source: OccupancySourceEnum.MANUAL,
        createdById: owner.id,
        updatedAt: new Date('2027-01-15T12:34:56.789Z'),
        ...extra
    });
    await getDb()
        .insert(accommodationOccupancy)
        .values([
            day('2027-02-26'),
            day('2027-03-01', { note: 'private note' }),
            day('2027-02-27'),
            day('2027-02-28', { updatedAt: new Date('2027-02-01T00:00:00.000Z') }),
            day('2027-03-02', { source: OccupancySourceEnum.AIRBNB }),
            day('2027-03-03', { isBlocked: false }),
            day('2028-02-27'),
            day('2028-02-28')
        ]);
    const { token } = await issueCalendarExport({
        accommodationId: LISTING,
        unitId: null,
        ownerId: owner.id
    });

    const feed = await readCalendarExportFeed({ token, today: TODAY });

    expect(feed).toEqual({ kind: 'ok', body: FIXED_COPY, etag: FIXED_ETAG });
});
