/**
 * The same external calendar cannot feed two units (HOS-4085), on a real database.
 *
 * The rows, the lock, the index and the vault are real; Google and the feeds are not. Every
 * URL is synthetic.
 */
import {
    accommodationCalendarSync,
    accommodationCalendarSyncModel,
    and,
    eq,
    getDb,
    inArray
} from '@repo/db';
import { OccupancySourceEnum, ServiceErrorCode } from '@repo/schemas';
import { ServiceError } from '@repo/service-core';
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { completeFeedDigest } from '../../../src/services/calendar-sync/calendar-duplicate-check';
import {
    buildGoogleFeedDigest,
    buildIcalFeedDigest
} from '../../../src/services/calendar-sync/calendar-feed-digest';
import { saveGoogleConnection } from '../../../src/services/google-calendar/google-calendar-credential.repository';
import { selectGoogleCalendar } from '../../../src/services/google-calendar/google-calendar-selection.service';
import { syncAccommodationCalendar } from '../../../src/services/google-calendar/google-calendar-sync.service';
import { saveIcalConnection } from '../../../src/services/ical-calendar/ical-credential.repository';
import { env, validateApiEnv } from '../../../src/utils/env';
import { testDb } from '../../e2e/setup/test-database';
import { createOwner } from '../listing-publication/publication-routes.helpers';
import {
    allowSeveralUnits,
    ensureVaultKey,
    seedCommonListing,
    seedComplex
} from './unit-calendars.helpers';

const { AIRBNB, GOOGLE_CALENDAR } = OccupancySourceEnum;
const SHARED = 'shared@group.example.test';

interface Scope {
    readonly accommodationId: string;
    readonly unitId: string | null;
}

let restoreIndexes: () => Promise<void>;
let ownerId: string;
let feedCount = 0;

/** A feed URL no other test uses, with a recognizable secret. */
const nextFeed = (): string => {
    feedCount += 1;
    return `https://calendars.example.test/ical/${feedCount}.ics?s=synthetic-secret-${feedCount}`;
};

/** The fake Google: every account sees its own main calendar and the shared one. */
function googleAnswer(url: string): Response {
    if (!url.startsWith('https://www.googleapis.com/calendar/v3/')) {
        throw new Error('Unexpected outbound request');
    }
    const main = { id: 'main@example.test', summary: 'Main', primary: true };
    if (url.includes('/events')) return Response.json({ items: [] });
    if (url.includes('/calendarList/')) return Response.json(main);
    return Response.json({ items: [main, { id: SHARED, summary: 'Shared' }] });
}

beforeAll(async () => {
    ensureVaultKey();
    await testDb.setup();
    validateApiEnv();
    restoreIndexes = await allowSeveralUnits();
});

afterAll(async () => {
    await restoreIndexes();
    await testDb.teardown();
});

beforeEach(async () => {
    ownerId = (await createOwner()).id;
    vi.stubGlobal('fetch', async (url: string | URL) => googleAnswer(String(url)));
});

afterEach(() => {
    vi.unstubAllGlobals();
    vi.restoreAllMocks();
});

const connectIcal = (scope: Scope, feedUrl: string, createdById = ownerId) =>
    saveIcalConnection({ ...scope, provider: AIRBNB, feedUrl, createdById });

const connectGoogle = (scope: Scope, account: string) =>
    saveGoogleConnection({
        ...scope,
        externalCalendarId: 'primary',
        accessToken: `access-${account}`,
        refreshToken: `refresh-${account}`,
        tokenExpiresAt: new Date(Date.now() + 3_600_000),
        createdById: ownerId
    });

/** Active connections of some listings. */
const rowsOf = (...accommodationIds: string[]) =>
    getDb()
        .select()
        .from(accommodationCalendarSync)
        .where(
            and(
                inArray(accommodationCalendarSync.accommodationId, accommodationIds),
                eq(accommodationCalendarSync.isActive, true)
            )
        );

/** Active connection of one unit. */
const rowOfUnit = async (accommodationId: string, unit: string) => {
    const row = (await rowsOf(accommodationId)).find(({ unitId }) => unitId === unit);
    if (!row) throw new Error('The unit has no active connection');
    return row;
};

/** Runs an operation that must be refused, and returns the refusal. */
async function refusal(work: Promise<unknown>): Promise<ServiceError> {
    const error = await work.then(
        () => new Error('It was accepted'),
        (reason: unknown) => reason
    );
    expect(error).toBeInstanceOf(ServiceError);
    return error as ServiceError;
}

describe('one calendar feeds one unit (HOS-4085)', () => {
    it('AC-7.3: refuses the feed of another unit and names it', async () => {
        const { accommodationId, coral, ceibo } = await seedComplex({ ownerId, name: 'El Palmar' });
        const feed = nextFeed();
        await connectIcal({ accommodationId, unitId: coral }, feed);

        const same = `${feed.replace('https://calendars', 'HTTPS://Calendars')}#x`;
        const error = await refusal(connectIcal({ accommodationId, unitId: ceibo }, same));

        expect(error.code).toBe(ServiceErrorCode.CALENDAR_ALREADY_CONNECTED);
        expect(error.details).toEqual({ unitName: 'Coral', listingName: 'El Palmar' });
        expect(await rowsOf(accommodationId)).toHaveLength(1);
    });

    it('names the other listing when the calendar is there', async () => {
        const first = await seedComplex({ ownerId, name: 'El Palmar' });
        const second = await seedComplex({ ownerId });
        const feed = nextFeed();
        await connectIcal({ accommodationId: first.accommodationId, unitId: first.ceibo }, feed);

        const error = await refusal(
            connectIcal({ accommodationId: second.accommodationId, unitId: second.coral }, feed)
        );

        expect(error.details).toEqual({ unitName: 'Ceibo', listingName: 'El Palmar' });
    });

    it('AC-7.4: two simultaneous connects in one listing leave one active', async () => {
        const { accommodationId, coral, ceibo } = await seedComplex({ ownerId });
        const feed = nextFeed();

        const results = await Promise.allSettled(
            [coral, ceibo].map((unitId) => connectIcal({ accommodationId, unitId }, feed))
        );

        expect(results.map(({ status }) => status).sort()).toEqual(['fulfilled', 'rejected']);
        const lost = results.find((result) => result.status === 'rejected');
        expect(lost?.reason).toMatchObject({ code: ServiceErrorCode.CALENDAR_ALREADY_CONNECTED });
        expect(await rowsOf(accommodationId)).toHaveLength(1);
    });

    it('AC-7.4: two simultaneous connects in two listings of the owner leave one active', async () => {
        for (let round = 0; round < 5; round += 1) {
            const listings = [await seedComplex({ ownerId }), await seedComplex({ ownerId })];
            const feed = nextFeed();

            const results = await Promise.allSettled(
                listings.map(({ accommodationId, coral }) =>
                    connectIcal({ accommodationId, unitId: coral }, feed)
                )
            );

            expect(results.map(({ status }) => status).sort()).toEqual(['fulfilled', 'rejected']);
            const ids = listings.map(({ accommodationId }) => accommodationId);
            expect(await rowsOf(...ids)).toHaveLength(1);
        }
    });

    it('AC-7.16: two accounts that share a calendar clash, and the second keeps its own', async () => {
        const { accommodationId, coral, ceibo } = await seedComplex({ ownerId, name: 'El Palmar' });
        await connectGoogle({ accommodationId, unitId: coral }, 'one');
        await connectGoogle({ accommodationId, unitId: ceibo }, 'two');
        const choose = (unitId: string) =>
            selectGoogleCalendar({ accommodationId, unitId, calendarId: SHARED });
        expect(await choose(coral)).toMatchObject({ status: 'ok' });

        const error = await refusal(choose(ceibo));

        expect(error.code).toBe(ServiceErrorCode.CALENDAR_ALREADY_CONNECTED);
        expect(error.details).toEqual({ unitName: 'Coral', listingName: 'El Palmar' });
        expect((await rowOfUnit(accommodationId, ceibo)).externalCalendarId).toBe('primary');
        expect(await rowOfUnit(accommodationId, coral)).toMatchObject({
            externalCalendarId: SHARED,
            feedDigest: buildGoogleFeedDigest({ calendarId: SHARED })
        });
    });

    it('lets another owner use the same calendar', async () => {
        const stranger = (await createOwner()).id;
        const mine = await seedComplex({ ownerId });
        const theirs = await seedComplex({ ownerId: stranger });
        const feed = nextFeed();
        await connectIcal({ accommodationId: mine.accommodationId, unitId: mine.coral }, feed);

        await connectIcal(
            { accommodationId: theirs.accommodationId, unitId: theirs.coral },
            feed,
            stranger
        );

        expect(await rowsOf(mine.accommodationId, theirs.accommodationId)).toHaveLength(2);
    });

    it('lets a unit reconnect its own calendar, or take one that was disconnected', async () => {
        const { accommodationId, coral, ceibo } = await seedComplex({ ownerId });
        const feed = nextFeed();
        await connectIcal({ accommodationId, unitId: coral }, feed);
        await connectIcal({ accommodationId, unitId: coral }, feed);
        const { id } = await rowOfUnit(accommodationId, coral);
        await accommodationCalendarSyncModel.deactivate({ connectionId: id });

        await connectIcal({ accommodationId, unitId: ceibo }, feed);

        expect((await rowsOf(accommodationId)).map(({ unitId }) => unitId)).toEqual([ceibo]);
    });

    it('AC-7.5: refuses a calendar exported by Hospeda, in a unit and in a common listing', async () => {
        const { accommodationId, coral } = await seedComplex({ ownerId });
        const common = await seedCommonListing({ ownerId });
        const own = `${env.HOSPEDA_API_URL}/api/v1/public/calendar-exports/synthetic.ics`;

        for (const scope of [
            { accommodationId, unitId: coral },
            { accommodationId: common, unitId: null }
        ]) {
            const error = await refusal(connectIcal(scope, own));
            expect(error.code).toBe(ServiceErrorCode.CALENDAR_SELF_IMPORT);
        }
        expect(await rowsOf(accommodationId, common)).toEqual([]);
    });

    it('the feed URL appears in no log, error nor detail', async () => {
        const { accommodationId, coral, ceibo } = await seedComplex({ ownerId });
        const written: string[] = [];
        const capture = (chunk: unknown): boolean => {
            written.push(typeof chunk === 'string' ? chunk : (JSON.stringify(chunk) ?? ''));
            return true;
        };
        for (const level of ['log', 'info', 'warn', 'error', 'debug'] as const) {
            vi.spyOn(console, level).mockImplementation((...args) => {
                for (const arg of args) capture(arg);
            });
        }
        vi.spyOn(process.stdout, 'write').mockImplementation(capture);
        vi.spyOn(process.stderr, 'write').mockImplementation(capture);
        const feed = nextFeed();
        await connectIcal({ accommodationId, unitId: coral }, feed);
        const error = await refusal(connectIcal({ accommodationId, unitId: ceibo }, feed));
        // A real failure of the save: the database refuses an author that does not exist.
        const failure = await connectIcal(
            { accommodationId, unitId: ceibo },
            nextFeed(),
            '99999999-9999-4999-8999-999999999999'
        ).catch((reason: unknown) => reason);
        vi.restoreAllMocks();

        expect(failure).toBeInstanceOf(Error);
        expect(written.join('')).toContain('upsertConnection');
        const textOf = (value: unknown): string => {
            if (!(value instanceof Error)) return '';
            return [value.message, value.stack, JSON.stringify(value), textOf(value.cause)].join();
        };
        const everything = [textOf(error), textOf(failure), ...written].join('\n');
        expect(everything).not.toContain('synthetic-secret');
        expect(everything).not.toContain('calendars.example.test');
    });

    describe('common listings', () => {
        it('two of them may still share a calendar', async () => {
            const first = await seedCommonListing({ ownerId });
            const second = await seedCommonListing({ ownerId });
            const feed = nextFeed();

            for (const accommodationId of [first, second]) {
                const scope = { accommodationId, unitId: null };
                await connectIcal(scope, feed);
                await connectGoogle(scope, 'one');
                const chosen = await selectGoogleCalendar({ ...scope, calendarId: SHARED });
                expect(chosen).toMatchObject({ status: 'ok' });
            }

            expect(await rowsOf(first, second)).toHaveLength(4);
        });

        it('clash with a unit, in both directions', async () => {
            const complex = await seedComplex({ ownerId, name: 'El Palmar' });
            const { accommodationId, coral, ceibo } = complex;
            const house = {
                accommodationId: await seedCommonListing({ ownerId, name: 'La Casa' }),
                unitId: null
            };
            const [ofUnit, ofHouse] = [nextFeed(), nextFeed()];

            await connectIcal({ accommodationId, unitId: coral }, ofUnit);
            const fromHouse = await refusal(connectIcal(house, ofUnit));
            await connectIcal(house, ofHouse);
            const fromUnit = await refusal(
                connectIcal({ accommodationId, unitId: ceibo }, ofHouse)
            );

            expect(fromHouse.details).toEqual({ unitName: 'Coral', listingName: 'El Palmar' });
            expect(fromUnit.details).toEqual({ unitName: null, listingName: 'La Casa' });
        });
    });

    describe('connections older than the digest', () => {
        const clearDigests = (accommodationId: string) =>
            getDb()
                .update(accommodationCalendarSync)
                .set({ feedDigest: null })
                .where(eq(accommodationCalendarSync.accommodationId, accommodationId));

        /** Completes the digest of a unit's connection the way a sync does. */
        const complete = async (accommodationId: string, unit: string, feedUrl: string) =>
            completeFeedDigest({
                connectionId: (await rowOfUnit(accommodationId, unit)).id,
                accommodationId,
                provider: AIRBNB,
                externalCalendarId: null,
                resolveDigest: () => buildIcalFeedDigest({ provider: AIRBNB, feedUrl })
            });

        it('get it later; a clash leaves it empty and disconnects nothing', async () => {
            const { accommodationId, coral, ceibo } = await seedComplex({ ownerId });
            const feed = nextFeed();
            await connectIcal({ accommodationId, unitId: coral }, feed);
            await clearDigests(accommodationId);
            // Undetectable while the first one has no digest.
            await connectIcal({ accommodationId, unitId: ceibo }, feed);

            await complete(accommodationId, coral, feed);
            expect((await rowOfUnit(accommodationId, coral)).feedDigest).toBeNull();
            expect(await rowsOf(accommodationId)).toHaveLength(2);

            await clearDigests(accommodationId);
            await complete(accommodationId, coral, feed);
            expect((await rowOfUnit(accommodationId, coral)).feedDigest).toBe(
                buildIcalFeedDigest({ provider: AIRBNB, feedUrl: feed })
            );
        });

        it('a clash only the index sees answers the same 409', async () => {
            const complex = await seedComplex({ ownerId, name: 'El Palmar' });
            const { accommodationId, coral, ceibo } = complex;
            const feed = nextFeed();
            await connectIcal({ accommodationId, unitId: coral }, feed);
            await clearDigests(accommodationId);
            const model = accommodationCalendarSyncModel;
            const save = model.upsertConnection.bind(model);
            // A sync of the other unit completes its digest between the check and the save.
            vi.spyOn(model, 'upsertConnection').mockImplementationOnce(async (input, tx) => {
                await complete(accommodationId, coral, feed);
                return save(input, tx);
            });

            const error = await refusal(connectIcal({ accommodationId, unitId: ceibo }, feed));

            expect(error.code).toBe(ServiceErrorCode.CALENDAR_ALREADY_CONNECTED);
            expect(error.details).toEqual({ unitName: 'Coral', listingName: 'El Palmar' });
        });

        it('a Google connection on the primary alias gets the digest of the real calendar', async () => {
            const { accommodationId, coral } = await seedComplex({ ownerId });
            await connectGoogle({ accommodationId, unitId: coral }, 'one');

            const result = await syncAccommodationCalendar({ accommodationId, unitId: coral });

            expect(result).toMatchObject({ status: 'ok' });
            expect(await rowOfUnit(accommodationId, coral)).toMatchObject({
                provider: GOOGLE_CALENDAR,
                externalCalendarId: 'primary',
                feedDigest: buildGoogleFeedDigest({ calendarId: 'main@example.test' })
            });
        });
    });
});
