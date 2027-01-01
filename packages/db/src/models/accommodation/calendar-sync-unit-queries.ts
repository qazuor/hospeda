/**
 * Queries of `accommodation_calendar_sync` that are scoped by unit (HOS-4084).
 *
 * A connection belongs to ONE unit, or to a common listing (`unitId: null`), so the
 * listing and the provider alone do not identify it. They live outside
 * `accommodationCalendarSync.model.ts` because that file is already over the size limit;
 * the model delegates to them and keeps the logging and the error contract.
 */
import {
    type AccommodationCalendarSync,
    type CalendarEventScopeEnum,
    CalendarSyncStatusEnum,
    OccupancySourceEnum
} from '@repo/schemas';
import { and, asc, eq, isNull, notInArray, or, type SQL, sql } from 'drizzle-orm';
import { accommodations } from '../../schemas/accommodation/accommodation.dbschema.ts';
import { accommodationUnits } from '../../schemas/accommodation/accommodation_unit.dbschema.ts';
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
    /** Digest of the account behind it (HOS-4082). Omitted, the next sync fills it in. */
    readonly providerAccountDigest?: string | null;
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
 * Reconnecting replaces both digests, or clears the ones that are not given: the stored ones may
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
        providerAccountDigest: connection.providerAccountDigest ?? null,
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
                set: {
                    ...freshColumns,
                    syncToken: null,
                    lastErrorMessage: null,
                    lastErrorKind: null,
                    // HOS-4604: the name survives only a reconnect to the same calendar.
                    // `primary` is an alias that another account also has, so it never keeps one.
                    externalCalendarName: sql`CASE WHEN ${accommodationCalendarSync.externalCalendarId} = ${freshColumns.externalCalendarId} AND ${accommodationCalendarSync.externalCalendarId} <> 'primary' THEN ${accommodationCalendarSync.externalCalendarName} ELSE NULL END`
                }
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

/**
 * Tells WHICH credential a row holds, without the secret itself.
 *
 * Reconnecting keeps the row id and replaces the credential, so the id alone does not prove
 * that a row still holds what was read. An IV is random in every encryption and not secret.
 */
export interface CredentialMark {
    readonly accessTokenIv: string;
    readonly refreshTokenIv: string | null;
}

/**
 * Whether the row still holds the credential that was read. A refresh replaces the access
 * token, so that one is only compared when the credential has no refresh token.
 *
 * It goes in the `WHERE` of the write itself: a write that waits for a reconnect to commit
 * checks the row again, while a read before the write would not.
 */
export function holdsCredential({
    accessTokenIv,
    refreshTokenIv
}: CredentialMark): SQL | undefined {
    return refreshTokenIv === null
        ? and(
              isNull(accommodationCalendarSync.refreshTokenIv),
              eq(accommodationCalendarSync.accessTokenIv, accessTokenIv)
          )
        : eq(accommodationCalendarSync.refreshTokenIv, refreshTokenIv);
}

/**
 * Stores the digest of the Google account behind a connection.
 *
 * It writes only while the row is still the one that was read: active, Google, without an
 * account digest and holding the same credential. If the host reconnected with another account
 * meanwhile, nothing is written. A connection without a digest completes on its next sync.
 *
 * @param input.db - The client to run on.
 * @param input.connectionId - The connection whose account digest to store.
 * @param input.credentialMark - The credential the account was read with.
 * @param input.providerAccountDigest - The digest to store.
 * @returns Whether the row was completed.
 */
export async function fillProviderAccountDigest({
    db,
    connectionId,
    credentialMark,
    providerAccountDigest
}: {
    readonly db: DrizzleClient;
    readonly connectionId: string;
    readonly credentialMark: CredentialMark;
    readonly providerAccountDigest: string;
}): Promise<boolean> {
    const rows = await db
        .update(accommodationCalendarSync)
        .set({ providerAccountDigest })
        .where(
            and(
                eq(accommodationCalendarSync.id, connectionId),
                eq(accommodationCalendarSync.provider, OccupancySourceEnum.GOOGLE_CALENDAR),
                eq(accommodationCalendarSync.isActive, true),
                isNull(accommodationCalendarSync.providerAccountDigest),
                holdsCredential(credentialMark)
            )
        )
        .returning({ id: accommodationCalendarSync.id });
    return rows.length > 0;
}

/**
 * Deletes a connection whose credential is closed on our side only, tokens included.
 *
 * It deletes only while the row still holds the credential that was read: a host who
 * reconnects meanwhile keeps the new one.
 *
 * @param input.db - The client or transaction to run on.
 * @param input.connectionId - The connection to delete.
 * @param input.credentialMark - The credential that is being closed.
 * @returns Whether the row was deleted.
 */
export async function deleteConnectionByCredential({
    db,
    connectionId,
    credentialMark
}: {
    readonly db: DrizzleClient;
    readonly connectionId: string;
    readonly credentialMark: CredentialMark;
}): Promise<boolean> {
    const rows = await db
        .delete(accommodationCalendarSync)
        .where(and(eq(accommodationCalendarSync.id, connectionId), holdsCredential(credentialMark)))
        .returning({ id: accommodationCalendarSync.id });
    return rows.length > 0;
}

/** The account digests in play when revoking one Google connection (HOS-4082). */
export interface AccountRevocationContext {
    /** The connection's own account digest, or `null` when it is not known yet. */
    readonly ownDigest: string | null;
    /**
     * Account digests of the owner's OTHER active Google connections (`null` for one saved
     * before account digests existed).
     */
    readonly siblingDigests: readonly (string | null)[];
}

/**
 * Reads what the "revoke only with the account's last connection" rule needs.
 *
 * The owner is the listing's owner (`accommodations.owner_id`), never `created_by_id`, which
 * may be a support actor. Only active Google connections of the same owner count as siblings,
 * and never one that closes in the same operation: it will not use the account either, so
 * counting it would leave the grant open with nobody left to revoke it.
 *
 * @param input.db - The client or transaction to run on.
 * @param input.connectionId - The connection being revoked.
 * @param input.closingConnectionIds - The connections the same operation closes, if several.
 * @returns The context, or `null` when the connection row does not exist.
 */
export async function findAccountRevocationContext({
    db,
    connectionId,
    closingConnectionIds = []
}: {
    readonly db: DrizzleClient;
    readonly connectionId: string;
    readonly closingConnectionIds?: readonly string[];
}): Promise<AccountRevocationContext | null> {
    const ownRows = await db
        .select({
            ownerId: accommodations.ownerId,
            digest: accommodationCalendarSync.providerAccountDigest
        })
        .from(accommodationCalendarSync)
        .innerJoin(accommodations, eq(accommodations.id, accommodationCalendarSync.accommodationId))
        .where(eq(accommodationCalendarSync.id, connectionId))
        .limit(1);
    const own = ownRows[0];
    if (own === undefined) return null;

    const siblings = await db
        .select({ digest: accommodationCalendarSync.providerAccountDigest })
        .from(accommodationCalendarSync)
        .innerJoin(accommodations, eq(accommodations.id, accommodationCalendarSync.accommodationId))
        .where(
            and(
                eq(accommodations.ownerId, own.ownerId),
                isNull(accommodations.deletedAt),
                eq(accommodationCalendarSync.provider, OccupancySourceEnum.GOOGLE_CALENDAR),
                eq(accommodationCalendarSync.isActive, true),
                notInArray(accommodationCalendarSync.id, [connectionId, ...closingConnectionIds])
            )
        );
    return {
        ownDigest: own.digest,
        siblingDigests: siblings.map(({ digest }) => digest)
    };
}

/**
 * Whether revoking the grant of a Google account could cut a connection that works (HOS-4098).
 *
 * For a grant that was just issued and is not stored, so there is no row to start from, as
 * {@link findAccountRevocationContext} needs. Google keeps one grant per account, whoever owns the
 * listing, so an equal digest counts anywhere. One not known yet counts when it is of that owner
 * or of that listing, which may have changed hands meanwhile.
 *
 * @param input.db - The client to run on.
 * @param input.providerAccountDigest - The digest of the account.
 * @param input.ownerId - Who the grant was asked for.
 * @param input.accommodationId - The listing it was asked for.
 * @returns `true` when an active connection uses the account, or may use it.
 */
export async function isGoogleAccountInUse({
    db,
    providerAccountDigest,
    ownerId,
    accommodationId
}: {
    readonly db: DrizzleClient;
    readonly providerAccountDigest: string;
    readonly ownerId: string;
    readonly accommodationId: string;
}): Promise<boolean> {
    const rows = await db
        .select({ id: accommodationCalendarSync.id })
        .from(accommodationCalendarSync)
        .innerJoin(accommodations, eq(accommodations.id, accommodationCalendarSync.accommodationId))
        .where(
            and(
                isNull(accommodations.deletedAt),
                eq(accommodationCalendarSync.provider, OccupancySourceEnum.GOOGLE_CALENDAR),
                eq(accommodationCalendarSync.isActive, true),
                or(
                    eq(accommodationCalendarSync.providerAccountDigest, providerAccountDigest),
                    and(
                        isNull(accommodationCalendarSync.providerAccountDigest),
                        or(
                            eq(accommodations.ownerId, ownerId),
                            eq(accommodations.id, accommodationId)
                        )
                    )
                )
            )
        )
        .limit(1);
    return rows.length > 0;
}

/** The sync health of one connection, without its address, credential or digests. */
export type UnitCalendarHealth = Pick<
    AccommodationCalendarSync,
    'provider' | 'isActive' | 'lastSyncAt' | 'lastSyncStatus' | 'lastErrorMessage'
> & {
    /** Present when the account is connected and the owner has not chosen its calendar (HOS-4098). */
    readonly needsCalendarSelection?: true;
    /** Active Google only: which events of that calendar block days (HOS-4604). */
    readonly eventScope?: CalendarEventScopeEnum;
    /** Active Google only: access was lost and only a reconnect fixes it (HOS-4604). */
    readonly requiresReconnect?: boolean;
};

/** The calendars of one unit. */
export interface UnitCalendarConnections {
    readonly unitId: string;
    /** Every connection it ever had, active or not; empty when it never had one. */
    readonly connections: readonly UnitCalendarHealth[];
}

/**
 * Reads the calendars of every live unit of a listing, in ONE query (HOS-4088).
 *
 * It names the columns one by one: a secret column added to the table later cannot get out.
 *
 * @param input.db - The client to run on.
 * @param input.accommodationId - The listing, already authorized.
 * @returns The units in the owner's order, also the ones without a calendar.
 */
export async function findUnitCalendarConnections({
    db,
    accommodationId
}: {
    readonly db: DrizzleClient;
    readonly accommodationId: string;
}): Promise<UnitCalendarConnections[]> {
    const sync = accommodationCalendarSync;
    const rows = await db
        .select({
            unitId: accommodationUnits.id,
            connection: {
                provider: sync.provider,
                isActive: sync.isActive,
                lastSyncAt: sync.lastSyncAt,
                lastSyncStatus: sync.lastSyncStatus,
                lastErrorMessage: sync.lastErrorMessage,
                externalCalendarId: sync.externalCalendarId,
                eventScope: sync.eventScope,
                lastErrorKind: sync.lastErrorKind
            }
        })
        .from(accommodationUnits)
        .leftJoin(
            sync,
            and(
                eq(sync.unitId, accommodationUnits.id),
                eq(sync.accommodationId, accommodationUnits.accommodationId),
                isNull(sync.remoteDeletionPendingAt)
            )
        )
        .where(
            and(
                eq(accommodationUnits.accommodationId, accommodationId),
                isNull(accommodationUnits.deletedAt)
            )
        )
        .orderBy(asc(accommodationUnits.sortOrder), asc(accommodationUnits.id), asc(sync.provider));

    const units = new Map<string, UnitCalendarHealth[]>();
    for (const { unitId, connection } of rows) {
        const connections = units.get(unitId) ?? [];
        if (connection !== null) {
            // The id of a Google calendar is an email address: only its absence gets out.
            const { externalCalendarId, eventScope, lastErrorKind, ...health } = connection;
            const isActiveGoogle =
                health.isActive && health.provider === OccupancySourceEnum.GOOGLE_CALENDAR;
            connections.push({
                ...health,
                ...(isActiveGoogle
                    ? {
                          eventScope,
                          requiresReconnect:
                              health.lastSyncStatus === CalendarSyncStatusEnum.ERROR &&
                              lastErrorKind === 'terminal',
                          ...(externalCalendarId === null ? { needsCalendarSelection: true } : {})
                      }
                    : {})
            } as UnitCalendarHealth);
        }
        units.set(unitId, connections);
    }
    return [...units].map(([unitId, connections]) => ({ unitId, connections }));
}
