/**
 * One external calendar feeds one unit (HOS-4085).
 *
 * The same calendar in two units would block both for every booking. A unit is compared
 * against every listing and unit of its owner; a common listing, only against units, so two
 * common listings may keep sharing a calendar as they always could.
 *
 * @module services/calendar-sync/calendar-duplicate-check
 */

import {
    CALENDAR_FEED_DIGEST_UNIQUE,
    type ConnectedFeed,
    type ConnectionScope,
    type CredentialMark,
    type DrizzleClient,
    fillFeedDigest,
    findConnectedFeed,
    getDb,
    holdListingOfOwner,
    lockCalendarFeedsOfOwner,
    lockCalendarScope,
    shareListingForCalendarWrite,
    sql,
    withTransaction
} from '@repo/db';
import { type OccupancySourceEnum, ServiceErrorCode } from '@repo/schemas';
import { entityNotFoundError, extractPostgresErrorCause, ServiceError } from '@repo/service-core';
import { hideQueryValues } from '../../utils/hide-query-values.js';
import { apiLogger } from '../../utils/logger.js';

/** The refusal, naming where the calendar already is. It never carries the feed URL. */
const alreadyConnected = (connected: ConnectedFeed | null): ServiceError =>
    new ServiceError(
        ServiceErrorCode.CALENDAR_ALREADY_CONNECTED,
        'That calendar is already connected to another of your units.',
        { unitName: connected?.unitName ?? null, listingName: connected?.listingName ?? null }
    );

/** Whether the database refused a second unit of one listing with the same calendar. */
export const isDigestClash = (error: unknown): boolean => {
    const cause = extractPostgresErrorCause(error);
    return cause?.code === '23505' && cause.constraint === CALENDAR_FEED_DIGEST_UNIQUE;
};

/**
 * Saves a connection unless its calendar already feeds another unit of the owner.
 *
 * The check and the save share one transaction and one lock per owner, so of two
 * simultaneous connects only the first one is saved. Any request to the provider goes
 * BEFORE calling this: nothing may wait on the network while the lock is held.
 *
 * @param input.scope - The connection being saved. Reconnecting it is always allowed.
 * @param input.feedDigest - The digest of its calendar, or `null` when it reads none yet: then
 *   nothing can clash and the rest is checked all the same (HOS-4098).
 * @param input.expectedOwnerId - When given, the listing must still be of that owner, and it
 *   cannot change hands until the save commits (HOS-4098).
 * @param input.save - Writes the connection with the given transaction.
 * @returns Whatever `save` returns.
 * @throws {ServiceError} `CALENDAR_ALREADY_CONNECTED` (409) with `unitName` and `listingName`,
 *   or `NOT_FOUND` when the listing does not exist, is deleted or is no longer of the expected
 *   owner, or the unit is not a live one of it.
 */
export async function saveUnlessConnected<T>({
    scope,
    feedDigest,
    expectedOwnerId,
    save
}: {
    readonly scope: ConnectionScope;
    readonly feedDigest: string | null;
    readonly expectedOwnerId?: string;
    readonly save: (tx: DrizzleClient) => Promise<T>;
}): Promise<T> {
    let ownerId: string | null = null;
    try {
        return await withTransaction(async (tx) => {
            // Longest wait for another connection of the same owner to finish saving.
            await tx.execute(sql`SET LOCAL statement_timeout = '30s'`);
            ownerId = await lockCalendarFeedsOfOwner({
                tx,
                accommodationId: scope.accommodationId
            });
            if (ownerId === null) {
                throw new ServiceError(ServiceErrorCode.NOT_FOUND, 'Accommodation not found');
            }
            // Behind the lock: a merge that this waited for deleted the listing (HOS-55).
            const { accommodationId } = scope;
            const isLive = await (expectedOwnerId === undefined
                ? shareListingForCalendarWrite({ tx, accommodationId })
                : holdListingOfOwner({ tx, accommodationId, ownerId: expectedOwnerId }));
            if (!isLive) {
                throw new ServiceError(ServiceErrorCode.NOT_FOUND, 'Accommodation not found');
            }
            // A unit deleted while its feed was being read must not get a connection.
            if (
                scope.unitId !== null &&
                !(await lockCalendarScope({
                    tx,
                    accommodationId: scope.accommodationId,
                    unitId: scope.unitId
                }))
            ) {
                throw entityNotFoundError({ entityName: 'accommodationUnit' });
            }
            const connected =
                feedDigest === null
                    ? null
                    : await findConnectedFeed({ db: tx, ownerId, scope, feedDigest });
            if (connected !== null) throw alreadyConnected(connected);
            return save(tx);
        });
    } catch (error) {
        // A sync completing an old digest does not take the lock, so the index can still
        // refuse the row. The transaction is gone: look for the other unit outside it.
        // Whoever catches this logs it, and a failed query carries the digest and the tokens.
        if (ownerId === null || feedDigest === null || !isDigestClash(error)) {
            throw hideQueryValues({ error });
        }
        const connected = await findConnectedFeed({
            db: getDb(),
            ownerId,
            scope,
            feedDigest
        }).catch((lookupError: unknown) => {
            throw hideQueryValues({ error: lookupError });
        });
        throw alreadyConnected(connected);
    }
}

/**
 * Completes the digest of a connection saved before digests existed, after a good sync.
 *
 * It never fails the sync nor disconnects anything: if the calendar turns out to be in
 * another unit of the listing, the digest stays empty and the clash is logged.
 *
 * @param input.connectionId - The connection that synced.
 * @param input.accommodationId - Its listing, for the log.
 * @param input.provider - Its provider.
 * @param input.externalCalendarId - The Google calendar id that was read, or `null`.
 * @param input.credentialMark - The credential it was read with, for an account's calendar.
 * @param input.resolveDigest - Computes the digest, or `null` when it cannot be known.
 */
export async function completeFeedDigest({
    connectionId,
    accommodationId,
    provider,
    externalCalendarId,
    credentialMark,
    resolveDigest
}: {
    readonly connectionId: string;
    readonly accommodationId: string;
    readonly provider: OccupancySourceEnum;
    readonly externalCalendarId: string | null;
    readonly credentialMark?: CredentialMark;
    readonly resolveDigest: () => string | null | Promise<string | null>;
}): Promise<void> {
    const logContext = { connectionId, accommodationId, provider };
    try {
        const feedDigest = await resolveDigest();
        if (feedDigest === null) return;
        await fillFeedDigest({
            db: getDb(),
            connectionId,
            provider,
            externalCalendarId,
            feedDigest,
            credentialMark
        });
    } catch (error) {
        // The message of a failed query holds its parameters, so only the code is logged.
        apiLogger.warn(
            { ...logContext, code: extractPostgresErrorCause(error)?.code ?? null },
            isDigestClash(error)
                ? 'calendar-feed-digest: calendar already used by another unit; digest left empty'
                : 'calendar-feed-digest: could not complete the digest; next sync retries'
        );
    }
}
