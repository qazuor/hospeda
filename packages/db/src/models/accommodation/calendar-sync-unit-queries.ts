/**
 * Queries of `accommodation_calendar_sync` that are scoped by unit (HOS-4084).
 *
 * A connection belongs to ONE unit, or to a common listing (`unitId: null`), so the
 * listing and the provider alone do not identify it. They live outside
 * `accommodationCalendarSync.model.ts` because that file is already over the size limit;
 * the model delegates to them and keeps the logging and the error contract.
 */
import type { AccommodationCalendarSync, OccupancySourceEnum } from '@repo/schemas';
import { and, eq } from 'drizzle-orm';
import { accommodationCalendarSync } from '../../schemas/accommodation/accommodationCalendarSync.dbschema.ts';
import type { DrizzleClient } from '../../types.ts';
import { matchesUnit } from './unit-scope.ts';

/** The unique index that predates the units. U14.9 drops it, and the retry below with it. */
const LEGACY_PROVIDER_UNIQUE = 'accommodationCalendarSync_accommodationId_provider_uq';

/** Identifies the connection of one unit, or of a common listing, with one provider. */
export interface ConnectionScope {
    readonly accommodationId: string;
    /** The unit, or `null` for a common listing. */
    readonly unitId: string | null;
    readonly provider: OccupancySourceEnum;
}

/** Input shape for `AccommodationCalendarSyncModel.upsertConnection`. */
export interface UpsertConnectionInput extends ConnectionScope {
    readonly externalCalendarId?: string | null;
    readonly accessTokenCiphertext: string;
    readonly accessTokenIv: string;
    readonly accessTokenAuthTag: string;
    readonly refreshTokenCiphertext?: string | null;
    readonly refreshTokenIv?: string | null;
    readonly refreshTokenAuthTag?: string | null;
    readonly tokenScope?: string | null;
    readonly tokenExpiresAt?: Date | null;
    /** Digest of the calendar (HOS-4085). Omitted, it stays NULL until the next sync. */
    readonly feedDigest?: string | null;
    readonly createdById: string;
}

/**
 * Reads the connection of one unit (or common listing) with one provider.
 *
 * @param input.db - The client or transaction to run on.
 * @param input.scope - Listing, unit and provider.
 * @returns The row, or `null` when there is none.
 */
export async function selectConnectionByScope({
    db,
    scope
}: {
    readonly db: DrizzleClient;
    readonly scope: ConnectionScope;
}): Promise<AccommodationCalendarSync | null> {
    const rows = await db
        .select()
        .from(accommodationCalendarSync)
        .where(
            and(
                eq(accommodationCalendarSync.accommodationId, scope.accommodationId),
                matchesUnit({ column: accommodationCalendarSync.unitId, unitId: scope.unitId }),
                eq(accommodationCalendarSync.provider, scope.provider)
            )
        )
        .limit(1);
    return (rows[0] as AccommodationCalendarSync | undefined) ?? null;
}

/** Whether the database refused the row because of the index that predates the units. */
function isLegacyUniqueViolation(error: unknown): boolean {
    const seen = new Set<unknown>();
    let current = error;
    while (current && typeof current === 'object' && !seen.has(current)) {
        seen.add(current);
        const candidate = current as { code?: string; constraint?: string; cause?: unknown };
        if (candidate.code === '23505' && candidate.constraint === LEGACY_PROVIDER_UNIQUE) {
            return true;
        }
        current = candidate.cause;
    }
    return false;
}

/**
 * Creates the connection, or re-establishes it in place, keyed by listing, unit and provider.
 *
 * Reconnecting replaces the feed digest and clears the account one: the stored ones may
 * belong to another feed URL or account.
 *
 * While the old `(accommodation, provider)` index coexists with the per-unit one, two
 * simultaneous first connects of a common listing can collide on the OLD index, which the
 * `ON CONFLICT` does not name. The loser retries once and then finds the committed row. Two
 * units are not retried: there the old index forbids the second one, and it has to fail.
 *
 * @param input.db - The client to run on.
 * @param input.tx - The caller's transaction, if any: the first attempt runs in a savepoint.
 * @param input.connection - The connection to store, with its secrets already encrypted.
 * @returns The stored row, or `null` if the database returned none.
 */
export async function upsertConnectionByScope({
    db,
    tx,
    connection
}: {
    readonly db: DrizzleClient;
    readonly tx?: DrizzleClient;
    readonly connection: UpsertConnectionInput;
}): Promise<AccommodationCalendarSync | null> {
    const { accommodationId, unitId, provider, createdById } = connection;
    const now = new Date();
    const freshColumns = {
        externalCalendarId: connection.externalCalendarId ?? null,
        accessTokenCiphertext: connection.accessTokenCiphertext,
        accessTokenIv: connection.accessTokenIv,
        accessTokenAuthTag: connection.accessTokenAuthTag,
        refreshTokenCiphertext: connection.refreshTokenCiphertext ?? null,
        refreshTokenIv: connection.refreshTokenIv ?? null,
        refreshTokenAuthTag: connection.refreshTokenAuthTag ?? null,
        tokenScope: connection.tokenScope ?? null,
        tokenExpiresAt: connection.tokenExpiresAt ?? null,
        feedDigest: connection.feedDigest ?? null,
        providerAccountDigest: null,
        lastSyncStatus: 'PENDING' as const,
        isActive: true,
        updatedAt: now
    };

    const run = async (client: DrizzleClient): Promise<AccommodationCalendarSync | null> => {
        const rows = await client
            .insert(accommodationCalendarSync)
            .values({
                accommodationId,
                unitId,
                provider,
                ...freshColumns,
                createdById,
                createdAt: now
            })
            .onConflictDoUpdate({
                target: [
                    accommodationCalendarSync.accommodationId,
                    accommodationCalendarSync.unitId,
                    accommodationCalendarSync.provider
                ],
                // A fresh (re-)connection has no incremental sync state yet.
                set: { ...freshColumns, syncToken: null, lastErrorMessage: null }
            })
            .returning();
        return (rows[0] as AccommodationCalendarSync | undefined) ?? null;
    };

    if (unitId !== null) return run(db);
    try {
        return await (tx === undefined ? run(db) : tx.transaction(run));
    } catch (error) {
        if (!isLegacyUniqueViolation(error)) throw error;
        return run(db);
    }
}
