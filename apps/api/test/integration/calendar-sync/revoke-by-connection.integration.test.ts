/**
 * Revoking a calendar closes exactly the requested connection (HOS-4086).
 *
 * Two units of one listing hold two different Google accounts. Everything is real except
 * Google itself: the rows, the vault, the adapter, the purge and its daily retry. The fake
 * Google answers the revocation endpoint only, and records which token reached it.
 */
import { randomUUID } from 'node:crypto';
import {
    accommodationCalendarSync,
    accommodationCommonAreas,
    accommodationMedia,
    accommodationOccupancy,
    accommodations,
    accommodationUnitGroups,
    accommodationUnits,
    eq,
    getDb
} from '@repo/db';
import {
    OccupancySourceEnum,
    PermissionEnum,
    PublicationStatusEnum,
    RoleEnum,
    VerticalEnum
} from '@repo/schemas';
import {
    AccommodationService,
    type CalendarConnectionRevocationPort,
    disconnectCalendarConnection,
    getCalendarConnectionRevocationPort,
    REVOCATION_FAILURE_PREFIX,
    setCalendarConnectionRevocationPort
} from '@repo/service-core';
import { runRemoteDeletionRetry } from '@repo/verticals';
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { purgeInactiveListing } from '../../../../../packages/verticals/src/publication/purge-inactive-listing';
import { calendarConnectionRevocationAdapter } from '../../../src/services/calendar-sync/calendar-connection-revocation.adapter';
import { buildProviderAccountDigest } from '../../../src/services/calendar-sync/provider-account-digest';
import {
    getGoogleCredential,
    saveGoogleConnection
} from '../../../src/services/google-calendar/google-calendar-credential.repository';
import { saveIcalConnection } from '../../../src/services/ical-calendar/ical-credential.repository';
import { injectClock, systemClock } from '../../../src/utils/clock';
import { validateApiEnv } from '../../../src/utils/env';
import { getListingPublicationPorts } from '../../../src/utils/listing-publication/ports';
import { getPurgeAfterCommit } from '../../../src/utils/listing-publication/purge-ports';
import { getRemoteDeletionRetryPorts } from '../../../src/utils/listing-publication/remote-deletion-retry-ports';
import { apiLogger } from '../../../src/utils/logger';
import { testDb } from '../../e2e/setup/test-database';
import { createOwner } from '../listing-publication/publication-routes.helpers';
import {
    allowSeveralUnits,
    ensureVaultKey,
    seedCommonListing,
    seedComplex
} from './unit-calendars.helpers';

const { GOOGLE_CALENDAR, AIRBNB, MANUAL } = OccupancySourceEnum;
const DAY_MS = 86_400_000;

/** The fake Google: tokens it was asked to revoke, and tokens it refuses to revoke. */
const google = { revoked: [] as string[], refuses: new Set<string>() };

let previousPort: CalendarConnectionRevocationPort | undefined;
let restoreIndexes: () => Promise<void>;
let ownerId: string;

beforeAll(async () => {
    ensureVaultKey();
    await testDb.setup();
    validateApiEnv();
    injectClock({ clock: systemClock });
    previousPort = getCalendarConnectionRevocationPort();
    setCalendarConnectionRevocationPort(calendarConnectionRevocationAdapter);
    restoreIndexes = await allowSeveralUnits();
    ownerId = (await createOwner()).id;
});

afterAll(async () => {
    setCalendarConnectionRevocationPort(previousPort);
    await restoreIndexes();
    await testDb.teardown();
});

beforeEach(() => {
    google.revoked = [];
    google.refuses.clear();
    vi.stubGlobal('fetch', async (url: string | URL, init?: RequestInit) => {
        if (String(url) !== 'https://oauth2.googleapis.com/revoke') {
            throw new Error('Unexpected outbound request');
        }
        const token = new URLSearchParams(String(init?.body)).get('token') ?? '';
        google.revoked.push(token);
        return new Response('{}', { status: google.refuses.has(token) ? 503 : 200 });
    });
});

afterEach(() => {
    vi.unstubAllGlobals();
});

/** Connects a Google account whose tokens carry its label, and returns the connection id. */
async function connectGoogle({
    accommodationId,
    unitId,
    label
}: {
    readonly accommodationId: string;
    readonly unitId: string | null;
    readonly label: string;
}): Promise<string> {
    await saveGoogleConnection({
        accommodationId,
        unitId,
        externalCalendarId: `${label}@example.test`,
        accessToken: `access-${label}`,
        refreshToken: `refresh-${label}`,
        createdById: ownerId
    });
    const credential = await getGoogleCredential({ accommodationId, unitId });
    if (!credential) throw new Error('The connection was not stored');
    // HOS-4082: these fixtures hold DIFFERENT accounts, so each gets its own digest. A
    // connection without one is treated as an unknown account and is never revoked at Google.
    // The random suffix keeps this file's connections (which share one owner across tests)
    // from ever counting as siblings of a connection created by another test.
    await getDb()
        .update(accommodationCalendarSync)
        .set({
            providerAccountDigest: buildProviderAccountDigest({
                primaryCalendarId: `${label}-${randomUUID()}@example.test`
            })
        })
        .where(eq(accommodationCalendarSync.id, credential.connectionId));
    return credential.connectionId;
}

/** A complex with a different Google account in each unit. */
async function complexWithTwoAccounts() {
    const complex = await seedComplex({ ownerId });
    const { accommodationId, coral, ceibo } = complex;
    return {
        ...complex,
        coralConnection: await connectGoogle({ accommodationId, unitId: coral, label: 'coral' }),
        ceiboConnection: await connectGoogle({ accommodationId, unitId: ceibo, label: 'ceibo' })
    };
}

const disconnectGoogle = (scope: { accommodationId: string; unitId: string | null }) =>
    disconnectCalendarConnection({ ...scope, provider: GOOGLE_CALENDAR, logger: apiLogger });

const softDelete = (accommodationId: string) =>
    new AccommodationService({ logger: apiLogger }).softDelete(
        {
            id: ownerId,
            roles: [RoleEnum.HOST],
            permissions: [PermissionEnum.ACCOMMODATION_DELETE_OWN]
        },
        accommodationId
    );

const connectionsOf = (accommodationId: string) =>
    getDb()
        .select()
        .from(accommodationCalendarSync)
        .where(eq(accommodationCalendarSync.accommodationId, accommodationId));

/** Makes a listing due for the inactivity purge and purges it. */
async function purge(listingId: string) {
    const now = new Date();
    await getDb()
        .update(accommodations)
        .set({
            publicationStatus: PublicationStatusEnum.ARCHIVED,
            inactiveSince: new Date(now.getTime() - 400 * DAY_MS),
            deadlinesVersion: 1,
            deletionAnnouncedAt: new Date(now.getTime() - DAY_MS)
        })
        .where(eq(accommodations.id, listingId));
    return purgeInactiveListing({
        ...getListingPublicationPorts(),
        billing: {
            coverage: async () => ({ covered: false, sources: [] }),
            retentionStopped: async () => ({
                stopped: false,
                pauseEndedAt: null,
                coverageLostAt: null
            })
        },
        afterCommit: getPurgeAfterCommit(),
        clock: { now: () => now },
        previousPassStartedAt: now,
        vertical: VerticalEnum.ACCOMMODATION,
        listingId,
        ownerId,
        correlationId: randomUUID()
    });
}

/** Runs the daily retry over the marked connections of one listing. */
async function retryRevocations(accommodationId: string) {
    const ports = getRemoteDeletionRetryPorts();
    const own = new Set((await connectionsOf(accommodationId)).map(({ id }) => id));
    return runRemoteDeletionRetry({
        ports: {
            ...ports,
            pending: {
                listMarkedMedia: async () => ({ items: [], next: null }),
                listMarkedCalendarConnections: async (page) => {
                    const marked = await ports.pending.listMarkedCalendarConnections(page);
                    return {
                        ...marked,
                        items: marked.items.filter(({ connectionId }) => own.has(connectionId))
                    };
                }
            },
            monitor: { ping: async () => undefined }
        }
    });
}

describe('revocation by connection (HOS-4086)', () => {
    it('AC-7.17: disconnecting one unit revokes its account and keeps the other credential', async () => {
        const { accommodationId, coral, ceibo, ceiboConnection } = await complexWithTwoAccounts();
        const ceiboRow = async () =>
            (await connectionsOf(accommodationId)).find(({ id }) => id === ceiboConnection);
        const before = await ceiboRow();

        const result = await disconnectGoogle({ accommodationId, unitId: coral });

        expect(result).toEqual({ disconnected: true, revocation: 'revoked' });
        expect(google.revoked).toEqual(['refresh-coral']);
        expect(before).toBeDefined();
        expect(await ceiboRow()).toEqual(before);
        expect(await getGoogleCredential({ accommodationId, unitId: coral })).toMatchObject({
            isActive: false
        });
        expect(await getGoogleCredential({ accommodationId, unitId: ceibo })).toMatchObject({
            isActive: true,
            accessToken: 'access-ceibo',
            refreshToken: 'refresh-ceibo'
        });
    });

    it('a failed disconnect marks only the row of that unit', async () => {
        const { accommodationId, ceibo, coralConnection, ceiboConnection } =
            await complexWithTwoAccounts();
        google.refuses.add('refresh-ceibo');

        const result = await disconnectGoogle({ accommodationId, unitId: ceibo });

        expect(result).toEqual({ disconnected: true, revocation: 'failed' });
        const rows = await connectionsOf(accommodationId);
        expect(rows.find(({ id }) => id === ceiboConnection)?.lastErrorMessage).toContain(
            REVOCATION_FAILURE_PREFIX
        );
        expect(rows.find(({ id }) => id === coralConnection)).toMatchObject({
            isActive: true,
            lastErrorMessage: null
        });
    });

    it('naming no unit in a complex disconnects nothing', async () => {
        const { accommodationId } = await complexWithTwoAccounts();

        expect(await disconnectGoogle({ accommodationId, unitId: null })).toEqual({
            disconnected: false,
            revocation: 'skipped'
        });
        expect(google.revoked).toEqual([]);
    });

    it('deleting the listing revokes each account with its own token and marks the failed one', async () => {
        const { accommodationId, coralConnection, ceiboConnection } =
            await complexWithTwoAccounts();
        google.refuses.add('refresh-ceibo');

        const result = await softDelete(accommodationId);

        expect(result.error).toBeUndefined();
        expect([...google.revoked].sort()).toEqual(['refresh-ceibo', 'refresh-coral']);
        const rows = await connectionsOf(accommodationId);
        expect(rows.map(({ isActive }) => isActive)).toEqual([false, false]);
        expect(rows.find(({ id }) => id === ceiboConnection)?.lastErrorMessage).toContain(
            REVOCATION_FAILURE_PREFIX
        );
        expect(rows.find(({ id }) => id === coralConnection)?.lastErrorMessage).toBeNull();
    });

    it('AC-22.4: the purge closes each account, erases the iCal copy and leaves nothing', async () => {
        const { accommodationId, unitGroupId, coral } = await complexWithTwoAccounts();
        await saveIcalConnection({
            accommodationId,
            unitId: coral,
            provider: AIRBNB,
            feedUrl: 'https://calendars.example.test/coral.ics?s=synthetic',
            createdById: ownerId
        });
        const db = getDb();
        await db
            .insert(accommodationCommonAreas)
            .values({ accommodationId, kind: 'POOL', name: 'Pileta' });
        await db.insert(accommodationMedia).values({
            accommodationId,
            unitGroupId,
            url: 'https://example.test/coral.jpg',
            moderationState: 'APPROVED',
            state: 'visible',
            sortOrder: 0
        });
        await db.insert(accommodationOccupancy).values({
            accommodationId,
            unitId: coral,
            date: '2027-01-10',
            source: MANUAL,
            createdById: ownerId
        });

        const result = await purge(accommodationId);

        expect(result).toMatchObject({ purged: true, warnings: [] });
        expect([...google.revoked].sort()).toEqual(['refresh-ceibo', 'refresh-coral']);
        const tables = [
            accommodationUnitGroups,
            accommodationUnits,
            accommodationCommonAreas,
            accommodationOccupancy,
            accommodationMedia,
            accommodationCalendarSync
        ];
        const left = await Promise.all(
            tables.map((table) => db.$count(table, eq(table.accommodationId, accommodationId)))
        );
        expect(left).toEqual([0, 0, 0, 0, 0, 0]);
    });

    it('a revocation that fails in the purge is the only one the retry repeats', async () => {
        const { accommodationId, ceiboConnection } = await complexWithTwoAccounts();
        google.refuses.add('refresh-ceibo');

        const result = await purge(accommodationId);

        expect(result).toMatchObject({ purged: true, warnings: ['REMOTE_DELETION_FAILED'] });
        const marked = await connectionsOf(accommodationId);
        expect(marked.map(({ id }) => id)).toEqual([ceiboConnection]);
        expect(marked[0]?.remoteDeletionPendingAt).not.toBeNull();

        google.revoked = [];
        google.refuses.clear();
        const retry = await retryRevocations(accommodationId);

        expect(retry).toMatchObject({ calendarDeleted: 1, failures: [] });
        expect(google.revoked).toEqual(['refresh-ceibo']);
        expect(await connectionsOf(accommodationId)).toEqual([]);
    });

    describe('a common listing with one Google account behaves as before', () => {
        const commonListing = async () => {
            const accommodationId = await seedCommonListing({ ownerId });
            await connectGoogle({ accommodationId, unitId: null, label: 'common' });
            return accommodationId;
        };

        it('disconnects', async () => {
            const accommodationId = await commonListing();

            expect(await disconnectGoogle({ accommodationId, unitId: null })).toEqual({
                disconnected: true,
                revocation: 'revoked'
            });
            expect(google.revoked).toEqual(['refresh-common']);
            expect(await connectionsOf(accommodationId)).toMatchObject([
                { isActive: false, lastErrorMessage: null }
            ]);
        });

        it('is deleted', async () => {
            const accommodationId = await commonListing();

            expect((await softDelete(accommodationId)).error).toBeUndefined();
            expect(google.revoked).toEqual(['refresh-common']);
            expect(await connectionsOf(accommodationId)).toMatchObject([{ isActive: false }]);
        });

        it('is purged', async () => {
            const accommodationId = await commonListing();

            expect(await purge(accommodationId)).toMatchObject({ purged: true, warnings: [] });
            expect(google.revoked).toEqual(['refresh-common']);
            expect(await connectionsOf(accommodationId)).toEqual([]);
        });
    });
});
