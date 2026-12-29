/**
 * A Google grant is revoked only with the account's last connection (HOS-4082).
 *
 * Two units of one owner share one Google account. Disconnecting one must not revoke the
 * grant the other still uses; only the last connection revokes it at Google. Everything is
 * real except Google itself: the rows, the vault, the adapter, the purge and its daily retry.
 * The fake Google answers the revocation endpoint and the calendar API, and records which
 * token reached the revocation endpoint.
 */
import { randomUUID } from 'node:crypto';
import {
    accommodationCalendarSync,
    accommodationCalendarSyncModel,
    accommodations,
    eq,
    getDb,
    sql
} from '@repo/db';
import { OccupancySourceEnum, PublicationStatusEnum, VerticalEnum } from '@repo/schemas';
import {
    type CalendarConnectionRevocationPort,
    cascadeCalendarConnectionsOnAccommodationDelete,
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
import { syncAccommodationCalendar } from '../../../src/services/google-calendar/google-calendar-sync.service';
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

const { GOOGLE_CALENDAR } = OccupancySourceEnum;
const DAY_MS = 86_400_000;
const MAIN_CALENDAR_ID = 'main@example.test';

/** The fake Google: tokens it was asked to revoke, and tokens it refuses to revoke. */
const google = { revoked: [] as string[], refuses: new Set<string>() };

/** A fake Google that answers the calendar API and the revocation endpoint. */
function googleAnswer(url: string, init?: RequestInit): Response {
    if (url === 'https://oauth2.googleapis.com/revoke') {
        const token = new URLSearchParams(String(init?.body)).get('token') ?? '';
        google.revoked.push(token);
        return new Response('{}', { status: google.refuses.has(token) ? 503 : 200 });
    }
    if (!url.startsWith('https://www.googleapis.com/calendar/v3/')) {
        throw new Error('Unexpected outbound request');
    }
    if (url.includes('/events')) return Response.json({ items: [] });
    if (url.includes('/calendarList/')) {
        return Response.json({ id: MAIN_CALENDAR_ID, summary: 'Main', primary: true });
    }
    return Response.json({ items: [] });
}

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
});

afterAll(async () => {
    setCalendarConnectionRevocationPort(previousPort);
    await restoreIndexes();
    await testDb.teardown();
});

beforeEach(async () => {
    ownerId = (await createOwner()).id;
    google.revoked = [];
    google.refuses.clear();
    vi.stubGlobal('fetch', async (url: string | URL, init?: RequestInit) =>
        googleAnswer(String(url), init)
    );
});

afterEach(() => {
    vi.restoreAllMocks();
    vi.unstubAllGlobals();
});

/** The digest of one Google account, identified by its main calendar's id. */
const digestOf = (account: string) =>
    buildProviderAccountDigest({ primaryCalendarId: `${account}@example.test` });

/** Connects a Google account and returns the connection id. */
async function connectGoogle({
    accommodationId,
    unitId,
    account,
    withDigest = true
}: {
    readonly accommodationId: string;
    readonly unitId: string | null;
    readonly account: string;
    /** Omit to store no account digest, as a connection saved before digests existed. */
    readonly withDigest?: boolean;
}): Promise<string> {
    await saveGoogleConnection({
        accommodationId,
        unitId,
        externalCalendarId: `${account}@example.test`,
        accessToken: `access-${account}`,
        refreshToken: `refresh-${account}`,
        tokenExpiresAt: new Date(Date.now() + 3_600_000),
        createdById: ownerId
    });
    const credential = await getGoogleCredential({ accommodationId, unitId });
    if (!credential) throw new Error('The connection was not stored');
    if (withDigest) {
        await getDb()
            .update(accommodationCalendarSync)
            .set({ providerAccountDigest: digestOf(account) })
            .where(eq(accommodationCalendarSync.id, credential.connectionId));
    }
    return credential.connectionId;
}

/** The connection rows of one listing, keyed by id. */
const connectionsOf = (accommodationId: string) =>
    getDb()
        .select()
        .from(accommodationCalendarSync)
        .where(eq(accommodationCalendarSync.accommodationId, accommodationId));

const disconnectGoogle = (scope: { accommodationId: string; unitId: string | null }) =>
    disconnectCalendarConnection({ ...scope, provider: GOOGLE_CALENDAR, logger: apiLogger });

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

describe('revoke only with the last connection of the account (HOS-4082)', () => {
    it('AC-7.7/AC-7.8: disconnecting the first of two units that share an account sends no revocation and the other keeps syncing; the last one revokes once', async () => {
        const { accommodationId, coral, ceibo } = await seedComplex({ ownerId });
        await connectGoogle({ accommodationId, unitId: coral, account: 'shared' });
        await connectGoogle({ accommodationId, unitId: ceibo, account: 'shared' });

        const first = await disconnectGoogle({ accommodationId, unitId: coral });

        expect(first).toEqual({ disconnected: true, revocation: 'closed-locally' });
        expect(google.revoked).toEqual([]);
        // Our copy of the credential is gone, not just switched off.
        expect(await getGoogleCredential({ accommodationId, unitId: coral })).toBeNull();
        expect(await getGoogleCredential({ accommodationId, unitId: ceibo })).toMatchObject({
            isActive: true,
            accessToken: 'access-shared',
            refreshToken: 'refresh-shared'
        });
        // The sibling still syncs, so its grant was not cut.
        expect(await syncAccommodationCalendar({ accommodationId, unitId: ceibo })).toMatchObject({
            status: 'ok'
        });

        const last = await disconnectGoogle({ accommodationId, unitId: ceibo });

        expect(last).toEqual({ disconnected: true, revocation: 'revoked' });
        expect(google.revoked).toEqual(['refresh-shared']);
    });

    it('AC-22.10: a purge that fails to revoke one of two accounts retries only that one', async () => {
        const { accommodationId, coral, ceibo } = await seedComplex({ ownerId });
        await connectGoogle({ accommodationId, unitId: coral, account: 'coral' });
        await connectGoogle({ accommodationId, unitId: ceibo, account: 'ceibo' });
        google.refuses.add('refresh-ceibo');

        const result = await purge(accommodationId);

        expect(result).toMatchObject({ purged: true, warnings: ['REMOTE_DELETION_FAILED'] });
        expect([...google.revoked].sort()).toEqual(['refresh-ceibo', 'refresh-coral']);
        const marked = await connectionsOf(accommodationId);
        expect(marked.map(({ externalCalendarId }) => externalCalendarId)).toEqual([
            'ceibo@example.test'
        ]);

        google.revoked = [];
        google.refuses.clear();
        const retry = await retryRevocations(accommodationId);

        expect(retry).toMatchObject({ calendarDeleted: 1, failures: [] });
        expect(google.revoked).toEqual(['refresh-ceibo']);
        expect(await connectionsOf(accommodationId)).toEqual([]);
    });

    it('a connection without a digest is closed locally with zero requests to Google', async () => {
        const { accommodationId, coral } = await seedComplex({ ownerId });
        await connectGoogle({ accommodationId, unitId: coral, account: 'old', withDigest: false });

        const result = await purge(accommodationId);

        expect(result).toMatchObject({ purged: true, warnings: [] });
        expect(google.revoked).toEqual([]);
        expect(await connectionsOf(accommodationId)).toEqual([]);
    });

    it('two owners sharing an account do not count against each other', async () => {
        const stranger = (await createOwner()).id;
        const mine = await seedComplex({ ownerId });
        const theirs = await seedComplex({ ownerId: stranger });
        await connectGoogle({
            accommodationId: mine.accommodationId,
            unitId: mine.coral,
            account: 'shared'
        });
        await connectGoogle({
            accommodationId: theirs.accommodationId,
            unitId: theirs.coral,
            account: 'shared'
        });

        const result = await disconnectGoogle({
            accommodationId: mine.accommodationId,
            unitId: mine.coral
        });

        expect(result).toEqual({ disconnected: true, revocation: 'revoked' });
        expect(google.revoked).toEqual(['refresh-shared']);
        expect(
            await getGoogleCredential({
                accommodationId: theirs.accommodationId,
                unitId: theirs.coral
            })
        ).toMatchObject({ isActive: true });
    });

    it('regression: a common listing with a digest and one connection still revokes at Google', async () => {
        const accommodationId = await seedCommonListing({ ownerId });
        await connectGoogle({ accommodationId, unitId: null, account: 'common' });

        const result = await disconnectGoogle({ accommodationId, unitId: null });

        expect(result).toEqual({ disconnected: true, revocation: 'revoked' });
        expect(google.revoked).toEqual(['refresh-common']);
        expect(await connectionsOf(accommodationId)).toMatchObject([
            { isActive: false, lastErrorMessage: null }
        ]);
    });

    it('the sync completes the account digest of a connection that has none', async () => {
        const { accommodationId, coral } = await seedComplex({ ownerId });
        const connectionId = await connectGoogle({
            accommodationId,
            unitId: coral,
            account: 'main',
            withDigest: false
        });

        const result = await syncAccommodationCalendar({ accommodationId, unitId: coral });

        expect(result).toMatchObject({ status: 'ok' });
        const [row] = await connectionsOf(accommodationId);
        expect(row?.id).toBe(connectionId);
        expect(row?.providerAccountDigest).toBe(digestOf('main'));
    });

    it('a reconnect with another account during the account read keeps the old digest out', async () => {
        const { accommodationId, coral } = await seedComplex({ ownerId });
        const scope = { accommodationId, unitId: coral, withDigest: false };
        await connectGoogle({ ...scope, account: 'main' });
        let reconnected = false;
        vi.stubGlobal('fetch', async (url: string | URL, init?: RequestInit) => {
            if (String(url).includes('/calendarList/primary') && !reconnected) {
                reconnected = true;
                await connectGoogle({ ...scope, account: 'other' });
            }
            return googleAnswer(String(url), init);
        });

        await syncAccommodationCalendar({ accommodationId, unitId: coral });

        expect(reconnected).toBe(true);
        expect(await getGoogleCredential({ accommodationId, unitId: coral })).toMatchObject({
            refreshToken: 'refresh-other',
            hasProviderAccountDigest: false
        });
    });
});

describe('closing the local credential when Google is skipped (HOS-4082)', () => {
    it('disconnecting a connection without a digest deletes its credential and says so', async () => {
        const accommodationId = await seedCommonListing({ ownerId });
        await connectGoogle({ accommodationId, unitId: null, account: 'old', withDigest: false });
        const info = vi.spyOn(apiLogger, 'info');

        const result = await disconnectGoogle({ accommodationId, unitId: null });

        expect(result).toEqual({ disconnected: true, revocation: 'closed-locally' });
        expect(google.revoked).toEqual([]);
        expect(await connectionsOf(accommodationId)).toEqual([]);
        const logged = JSON.stringify(info.mock.calls);
        expect(logged).toContain('closed locally');
        expect(logged).not.toMatch(/Revoked calendar credential|refresh-old|access-old|@example/);
    });

    it('deleting a listing whose account is used by another one deletes only its credential', async () => {
        const deleted = await seedCommonListing({ ownerId });
        const kept = await seedCommonListing({ ownerId });
        await connectGoogle({ accommodationId: deleted, unitId: null, account: 'shared' });
        await connectGoogle({ accommodationId: kept, unitId: null, account: 'shared' });

        const result = await cascadeCalendarConnectionsOnAccommodationDelete({
            accommodationId: deleted,
            logger: apiLogger
        });

        expect(result).toEqual({
            deactivated: 1,
            revoked: 0,
            closedLocally: 1,
            revocationFailures: 0
        });
        expect(google.revoked).toEqual([]);
        expect(await connectionsOf(deleted)).toEqual([]);
        expect(await getGoogleCredential({ accommodationId: kept, unitId: null })).toMatchObject({
            isActive: true,
            refreshToken: 'refresh-shared'
        });
    });

    it('keeps the credential when the revocation Google owed us fails', async () => {
        const accommodationId = await seedCommonListing({ ownerId });
        await connectGoogle({ accommodationId, unitId: null, account: 'last' });
        google.refuses.add('refresh-last');

        const result = await disconnectGoogle({ accommodationId, unitId: null });

        expect(result).toEqual({ disconnected: true, revocation: 'failed' });
        expect(await getGoogleCredential({ accommodationId, unitId: null })).toMatchObject({
            isActive: false,
            refreshToken: 'refresh-last'
        });
    });
});

describe('deleting inside the transaction of the caller (HOS-4082)', () => {
    /** Deletes the calendars of a listing inside a transaction, as a caller with `tx` does. */
    const cascadeInTransaction = (accommodationId: string) =>
        getDb().transaction(async (tx) => {
            // A write from another connection would wait for this transaction forever.
            await tx.execute(sql`SET LOCAL idle_in_transaction_session_timeout = '5s'`);
            return cascadeCalendarConnectionsOnAccommodationDelete({
                accommodationId,
                tx,
                logger: apiLogger
            });
        });

    it('two units closing together are not siblings, so the account is revoked', async () => {
        const { accommodationId, coral, ceibo } = await seedComplex({ ownerId });
        await connectGoogle({ accommodationId, unitId: coral, account: 'tx' });
        await connectGoogle({ accommodationId, unitId: ceibo, account: 'tx' });

        const result = await cascadeInTransaction(accommodationId);

        expect(result).toMatchObject({ deactivated: 2, revoked: 2, revocationFailures: 0 });
        expect(new Set(google.revoked)).toEqual(new Set(['refresh-tx']));
    });

    it('units closing together are not siblings even if their deactivation failed', async () => {
        const { accommodationId, coral, ceibo } = await seedComplex({ ownerId });
        await connectGoogle({ accommodationId, unitId: coral, account: 'both' });
        await connectGoogle({ accommodationId, unitId: ceibo, account: 'both' });
        vi.spyOn(
            accommodationCalendarSyncModel,
            'deactivateAllByAccommodation'
        ).mockRejectedValueOnce(new Error('deadlock detected'));

        const result = await cascadeCalendarConnectionsOnAccommodationDelete({
            accommodationId,
            logger: apiLogger
        });

        expect(result).toMatchObject({ deactivated: 0, revoked: 2, closedLocally: 0 });
        expect(new Set(google.revoked)).toEqual(new Set(['refresh-both']));
    });

    it('a failed revocation is stamped on the row and keeps its credential', async () => {
        const accommodationId = await seedCommonListing({ ownerId });
        await connectGoogle({ accommodationId, unitId: null, account: 'tx' });
        google.refuses.add('refresh-tx');

        const result = await cascadeInTransaction(accommodationId);

        expect(result).toMatchObject({ deactivated: 1, revoked: 0, revocationFailures: 1 });
        const [row] = await connectionsOf(accommodationId);
        expect(row?.lastErrorMessage).toContain(REVOCATION_FAILURE_PREFIX);
        expect(await getGoogleCredential({ accommodationId, unitId: null })).toMatchObject({
            refreshToken: 'refresh-tx'
        });
    });

    it('a rollback restores the credential that was closed locally', async () => {
        const accommodationId = await seedCommonListing({ ownerId });
        await connectGoogle({ accommodationId, unitId: null, account: 'tx', withDigest: false });

        await expect(
            getDb().transaction(async (tx) => {
                await cascadeCalendarConnectionsOnAccommodationDelete({
                    accommodationId,
                    tx,
                    logger: apiLogger
                });
                throw new Error('rolled back');
            })
        ).rejects.toThrow('rolled back');

        expect(await getGoogleCredential({ accommodationId, unitId: null })).toMatchObject({
            isActive: true,
            refreshToken: 'refresh-tx'
        });
    });
});
