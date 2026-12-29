/**
 * Queries behind the "one external calendar feeds one unit" rule (HOS-4085).
 *
 * The digest is computed by `apps/api`, which owns the key: these queries only compare it.
 * They let the driver error through, so the caller can tell a unique violation apart.
 */
import type { AccommodationCalendarSync, OccupancySourceEnum } from '@repo/schemas';
import { and, asc, eq, isNotNull, isNull, not, type SQL, sql } from 'drizzle-orm';
import { accommodations } from '../../schemas/accommodation/accommodation.dbschema.ts';
import { accommodationUnits } from '../../schemas/accommodation/accommodation_unit.dbschema.ts';
import { accommodationCalendarSync } from '../../schemas/accommodation/accommodationCalendarSync.dbschema.ts';
import type { DrizzleClient } from '../../types.ts';
import {
    type ConnectionScope,
    type CredentialMark,
    holdsCredential
} from './calendar-sync-unit-queries.ts';
import { matchesUnit } from './unit-scope.ts';

/** Partial unique index: one active feed per unit inside one listing. */
export const CALENDAR_FEED_DIGEST_UNIQUE =
    'accommodationCalendarSync_accommodationId_feedDigest_uq';

/**
 * A connection as it is stored. The shared `AccommodationCalendarSync` type leaves the digest
 * out, so that no response can carry it; the model still returns it with the row.
 */
export type StoredCalendarConnection = AccommodationCalendarSync &
    Pick<typeof accommodationCalendarSync.$inferSelect, 'feedDigest' | 'providerAccountDigest'>;

/** Where a calendar is already connected. */
export interface ConnectedFeed {
    /** The unit that uses it, or `null` when it is a common listing. */
    readonly unitName: string | null;
    readonly listingName: string;
}

/**
 * Serializes the calendar connections of one owner until the transaction ends.
 *
 * @param input.tx - The transaction that checks and saves.
 * @param input.accommodationId - A listing of the owner.
 * @returns The owner id, or `null` when the listing does not exist.
 */
export async function lockCalendarFeedsOfOwner({
    tx,
    accommodationId
}: {
    readonly tx: DrizzleClient;
    readonly accommodationId: string;
}): Promise<string | null> {
    const rows = await tx
        .select({ ownerId: accommodations.ownerId })
        .from(accommodations)
        .where(eq(accommodations.id, accommodationId))
        .limit(1);
    const ownerId = rows[0]?.ownerId;
    if (!ownerId) return null;
    await tx.execute(
        sql`SELECT pg_advisory_xact_lock(hashtextextended(${`calendar-feed:${ownerId}`}, 0))`
    );
    return ownerId;
}

/**
 * Finds ANOTHER active connection of the owner that reads the same calendar.
 *
 * Two common listings may share a calendar, as they always could, so a common listing is
 * only compared against units.
 *
 * @param input.db - The client or transaction to run on.
 * @param input.ownerId - Whose listings to look at.
 * @param input.scope - The connection being saved, which never clashes with itself.
 * @param input.feedDigest - The digest of the calendar.
 * @returns Where it is connected, or `null` when it is free.
 */
export async function findConnectedFeed({
    db,
    ownerId,
    scope,
    feedDigest
}: {
    readonly db: DrizzleClient;
    readonly ownerId: string;
    readonly scope: ConnectionScope;
    readonly feedDigest: string;
}): Promise<ConnectedFeed | null> {
    const isItself = and(
        eq(accommodationCalendarSync.accommodationId, scope.accommodationId),
        matchesUnit({ column: accommodationCalendarSync.unitId, unitId: scope.unitId }),
        eq(accommodationCalendarSync.provider, scope.provider)
    ) as SQL;
    const rows = await db
        .select({ unitName: accommodationUnits.name, listingName: accommodations.name })
        .from(accommodationCalendarSync)
        .innerJoin(accommodations, eq(accommodations.id, accommodationCalendarSync.accommodationId))
        .leftJoin(accommodationUnits, eq(accommodationUnits.id, accommodationCalendarSync.unitId))
        .where(
            and(
                eq(accommodations.ownerId, ownerId),
                isNull(accommodations.deletedAt),
                eq(accommodationCalendarSync.isActive, true),
                eq(accommodationCalendarSync.feedDigest, feedDigest),
                scope.unitId === null ? isNotNull(accommodationCalendarSync.unitId) : undefined,
                not(isItself)
            )
        )
        .orderBy(asc(accommodationCalendarSync.createdAt), asc(accommodationCalendarSync.id))
        .limit(1);
    return rows[0] ?? null;
}

/**
 * Completes the digest of a connection that has none yet.
 *
 * It writes only while the row is still the one that was read: active, without a digest and,
 * for Google, pointing at the same calendar.
 *
 * @param input.db - The client to run on.
 * @param input.connectionId - The connection to complete.
 * @param input.provider - Its provider.
 * @param input.externalCalendarId - The calendar id that was read, or `null` for a feed.
 * @param input.feedDigest - The digest to store.
 * @param input.credentialMark - The credential the calendar was read with, if it has an account:
 * `primary` names another calendar once the host reconnects with a different one.
 * @returns Whether the row was completed.
 */
export async function fillFeedDigest({
    db,
    connectionId,
    provider,
    externalCalendarId,
    feedDigest,
    credentialMark
}: {
    readonly db: DrizzleClient;
    readonly connectionId: string;
    readonly provider: OccupancySourceEnum;
    readonly externalCalendarId: string | null;
    readonly feedDigest: string;
    readonly credentialMark?: CredentialMark;
}): Promise<boolean> {
    const rows = await db
        .update(accommodationCalendarSync)
        .set({ feedDigest })
        .where(
            and(
                eq(accommodationCalendarSync.id, connectionId),
                eq(accommodationCalendarSync.provider, provider),
                eq(accommodationCalendarSync.isActive, true),
                isNull(accommodationCalendarSync.feedDigest),
                externalCalendarId === null
                    ? undefined
                    : eq(accommodationCalendarSync.externalCalendarId, externalCalendarId),
                credentialMark && holdsCredential(credentialMark)
            )
        )
        .returning({ id: accommodationCalendarSync.id });
    return rows.length > 0;
}
