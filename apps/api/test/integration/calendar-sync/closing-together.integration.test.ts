/**
 * Two connections of one Google account that close at the same time (HOS-4082).
 *
 * Each disconnect runs on its own database connection. Whatever the order, Google must be asked
 * to revoke at least once, and never while another connection of the account is active. The
 * rows, the vault and the adapter are real; only Google is fake.
 */
import { accommodationCalendarSync, and, eq, getDb, inArray, sql } from '@repo/db';
import { OccupancySourceEnum } from '@repo/schemas';
import {
    type CalendarConnectionRevocationPort,
    disconnectCalendarConnection,
    getCalendarConnectionRevocationPort,
    REVOCATION_FAILURE_PREFIX,
    setCalendarConnectionRevocationPort
} from '@repo/service-core';
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { calendarConnectionRevocationAdapter } from '../../../src/services/calendar-sync/calendar-connection-revocation.adapter';
import { buildProviderAccountDigest } from '../../../src/services/calendar-sync/provider-account-digest';
import { saveGoogleConnection } from '../../../src/services/google-calendar/google-calendar-credential.repository';
import { validateApiEnv } from '../../../src/utils/env';
import { apiLogger } from '../../../src/utils/logger';
import { testDb } from '../../e2e/setup/test-database';
import { createOwner } from '../listing-publication/publication-routes.helpers';
import { ensureVaultKey, seedCommonListing } from './unit-calendars.helpers';

const ADDRESS = 'shared.account@example.test';
const ROUNDS = 20;
const previousPort = getCalendarConnectionRevocationPort();

/** How many connections of the two listings were active at each revocation. */
let activeAtRevocation: number[];
let listings: readonly [string, string];

const ofListings = () => inArray(accommodationCalendarSync.accommodationId, [...listings]);

const countActive = async (): Promise<number> => {
    const rows = await getDb()
        .select({ id: accommodationCalendarSync.id })
        .from(accommodationCalendarSync)
        .where(and(ofListings(), eq(accommodationCalendarSync.isActive, true)));
    return rows.length;
};

/** Connects both listings to one Google account. */
async function connectBoth(ownerId: string): Promise<void> {
    for (const accommodationId of listings) {
        await saveGoogleConnection({
            accommodationId,
            unitId: null,
            externalCalendarId: `${accommodationId}@example.test`,
            accessToken: 'access-shared',
            refreshToken: 'refresh-shared',
            tokenExpiresAt: new Date(Date.now() + 3_600_000),
            createdById: ownerId
        });
    }
    await getDb()
        .update(accommodationCalendarSync)
        .set({ providerAccountDigest: buildProviderAccountDigest({ primaryCalendarId: ADDRESS }) })
        .where(ofListings());
}

const disconnect = (accommodationId: string) =>
    disconnectCalendarConnection({
        accommodationId,
        unitId: null,
        provider: OccupancySourceEnum.GOOGLE_CALENDAR,
        logger: apiLogger
    });

/** The real adapter, entered only when both disconnects got there. Records their backends. */
function meetingBeforeTheCheck(backends: number[]): CalendarConnectionRevocationPort {
    let open: () => void = () => undefined;
    const bothArrived = new Promise<void>((resolve) => {
        open = resolve;
    });
    return {
        async revoke(request) {
            await getDb().transaction(async (tx) => {
                const { rows } = await tx.execute<{ pid: number }>(
                    sql`SELECT pg_backend_pid() AS pid`
                );
                backends.push(Number(rows[0]?.pid));
                if (backends.length === 2) open();
                await bothArrived;
            });
            return calendarConnectionRevocationAdapter.revoke(request);
        }
    };
}

beforeAll(async () => {
    ensureVaultKey();
    await testDb.setup();
    validateApiEnv();
});

afterAll(async () => {
    setCalendarConnectionRevocationPort(previousPort);
    await testDb.teardown();
});

beforeEach(async () => {
    const ownerId = (await createOwner()).id;
    listings = [await seedCommonListing({ ownerId }), await seedCommonListing({ ownerId })];
    activeAtRevocation = [];
    setCalendarConnectionRevocationPort(calendarConnectionRevocationAdapter);
    vi.stubGlobal('fetch', async (url: string | URL) => {
        if (String(url) !== 'https://oauth2.googleapis.com/revoke') {
            throw new Error('Unexpected outbound request');
        }
        activeAtRevocation.push(await countActive());
        return new Response('{}');
    });
    await connectBoth(ownerId);
});

afterEach(() => {
    vi.restoreAllMocks();
    vi.unstubAllGlobals();
});

describe('two connections of one account closing at the same time (HOS-4082)', () => {
    it('both are off before either looks for the other: both ask Google', async () => {
        const backends: number[] = [];
        setCalendarConnectionRevocationPort(meetingBeforeTheCheck(backends));

        const results = await Promise.all(listings.map(disconnect));

        expect(new Set(backends).size).toBe(2);
        expect(results.map(({ revocation }) => revocation)).toEqual(['revoked', 'revoked']);
        expect(activeAtRevocation).toEqual([0, 0]);
    });

    it.each([
        ['first', 0, 1],
        ['second', 1, 0]
    ] as const)('the %s one looks while the other is still on: only the last asks', async (_name, early, late) => {
        expect(await disconnect(listings[early])).toMatchObject({ revocation: 'closed-locally' });
        expect(activeAtRevocation).toEqual([]);

        expect(await disconnect(listings[late])).toMatchObject({ revocation: 'revoked' });
        expect(activeAtRevocation).toEqual([0]);
    });

    it(`${ROUNDS} free races: always one revocation or more, never with a connection on`, async () => {
        const ownerId = (await createOwner()).id;
        for (let round = 0; round < ROUNDS; round += 1) {
            activeAtRevocation = [];
            await connectBoth(ownerId);

            const pair = round % 2 === 0 ? listings : [...listings].reverse();
            await Promise.all(pair.map(disconnect));

            expect(activeAtRevocation.length).toBeGreaterThanOrEqual(1);
            expect(activeAtRevocation.filter((active) => active > 0)).toEqual([]);
            expect(await countActive()).toBe(0);
        }
    });
});

describe('a write the database refuses while closing (HOS-4082)', () => {
    /** Makes Postgres refuse a write to the calendars, repeating the whole row in its error. */
    async function refuse(operation: 'UPDATE' | 'DELETE', work: () => Promise<void>) {
        const db = getDb();
        await db.execute(sql`
            CREATE FUNCTION hos4082_refuse() RETURNS trigger LANGUAGE plpgsql AS $$
            BEGIN
                RAISE EXCEPTION 'refused %', OLD::text USING DETAIL = OLD::text;
            END $$`);
        await db.execute(sql`
            CREATE TRIGGER hos4082_refuse BEFORE ${sql.raw(operation)}
            ON accommodation_calendar_sync FOR EACH ROW EXECUTE FUNCTION hos4082_refuse()`);
        try {
            await work();
        } finally {
            await db.execute(sql`DROP TRIGGER hos4082_refuse ON accommodation_calendar_sync`);
            await db.execute(sql`DROP FUNCTION hos4082_refuse()`);
        }
    }

    it('stores the SQLSTATE and no value of the row', async () => {
        const [first] = listings;
        const [row] = await getDb()
            .select()
            .from(accommodationCalendarSync)
            .where(eq(accommodationCalendarSync.accommodationId, first));
        if (!row) throw new Error('The connection was not stored');
        const secrets = [
            row.providerAccountDigest,
            row.accessTokenCiphertext,
            row.refreshTokenCiphertext,
            row.externalCalendarId,
            'refresh-shared',
            'access-shared'
        ];
        const error = vi.spyOn(apiLogger, 'error');

        // The sibling is still active, so our copy is deleted, and that is what fails.
        await refuse('DELETE', async () => {
            expect(await disconnect(first)).toMatchObject({ revocation: 'failed' });
        });

        const [marked] = await getDb()
            .select()
            .from(accommodationCalendarSync)
            .where(eq(accommodationCalendarSync.accommodationId, first));
        const said = [String(marked?.lastErrorMessage), JSON.stringify(error.mock.calls)];
        for (const text of said) {
            expect(text).toContain(REVOCATION_FAILURE_PREFIX);
            expect(text).toContain('database error P0001');
            expect(secrets.filter((secret) => secret && text.includes(secret))).toEqual([]);
        }
    });

    it('rethrows the SQLSTATE and no value when the connection cannot be switched off', async () => {
        await refuse('UPDATE', async () => {
            const failure = await disconnect(listings[0]).catch((thrown: unknown) => thrown);

            const { message, stack, cause } = failure as Error;
            const text = JSON.stringify([message, stack, cause, String((cause as Error).stack)]);
            expect(text).toContain('P0001');
            expect(text).not.toMatch(/refused|@example|shared/);
        });
        expect(activeAtRevocation).toEqual([]);
    });
});
