/**
 * Owner iCal export: token lifecycle and feed read (HOS-2588).
 *
 * One row per unit in `accommodation_calendar_export`, or per listing when it is a
 * common one (`unitId: null`, HOS-4089): every query says which. Issuing is a
 * single upsert, so concurrent regenerations leave exactly one valid digest
 * (the last write). The public read resolves the token by digest and then
 * re-checks everything that can invalidate it on EVERY request: the row is not
 * revoked, its unit (if any) is not deleted, the listing still exists and is not
 * archived/purged, the issuing owner is still the listing's owner, and the owner's effective set still
 * grants `CAN_SYNC_EXTERNAL_CALENDAR`. Every miss is the same `not_found`.
 *
 * @module services/calendar-export/calendar-export.service
 */

import {
    accommodationCalendarExport,
    accommodationOccupancy,
    accommodations,
    accommodationUnits,
    and,
    asc,
    type DrizzleClient,
    eq,
    getDb,
    gte,
    isNull,
    lt,
    matchesUnit
} from '@repo/db';
import {
    CalendarExportTokenSchema,
    EntitlementKeyEnum,
    OccupancySourceEnum,
    PublicationStatusEnum,
    VerticalEnum
} from '@repo/schemas';
import { entityNotFoundError } from '@repo/service-core';
import { getListingAccessPorts } from '../../utils/listing-access/ports';
import { getTodayInMarketTimezone } from '../calendar-sync/date-range';
import { generateCalendarExportToken, hashCalendarExportToken } from './calendar-export-token';
import { addDaysToDate, buildFeedEtag, serializeIcalFeed } from './ical-feed';

/** Calendar days after today that the feed covers (today is also included). */
export const EXPORT_WINDOW_DAYS = 365;

/** Identifies one export link: the one of a unit, or the one of a common listing. */
export interface CalendarExportScope {
    readonly accommodationId: string;
    /** The unit, or `null` for a common listing. */
    readonly unitId: string | null;
}

/** The export row of one scope, and of no other. */
const matchesScope = ({ accommodationId, unitId }: CalendarExportScope) =>
    and(
        eq(accommodationCalendarExport.accommodationId, accommodationId),
        matchesUnit({ column: accommodationCalendarExport.unitId, unitId })
    );

/**
 * Whether a unit exists in that listing and is not deleted. Its status does not matter: a
 * hidden, stored or out-of-service unit still exports.
 *
 * @param input.accommodationId - The listing, already authorized.
 * @param input.unitId - The unit.
 * @param input.tx - The transaction to read with, when the answer has to hold until it ends.
 */
export async function isLiveUnitOfListing(input: {
    readonly accommodationId: string;
    readonly unitId: string;
    readonly tx?: DrizzleClient;
}): Promise<boolean> {
    const rows = await (input.tx ?? getDb())
        .select({ id: accommodationUnits.id })
        .from(accommodationUnits)
        .where(
            and(
                eq(accommodationUnits.id, input.unitId),
                eq(accommodationUnits.accommodationId, input.accommodationId),
                isNull(accommodationUnits.deletedAt)
            )
        )
        .limit(1);
    return rows.length > 0;
}

/** Stored state of one export link, without the digest. */
export interface CalendarExportState {
    readonly active: boolean;
    readonly issuedAt: Date | null;
    readonly rotatedAt: Date | null;
}

/**
 * Reads the export state of a unit or common listing. Never returns the token or digest.
 *
 * A link issued by a previous owner is reported as none: the feed itself
 * refuses it after a transfer, so the status must not claim it is live.
 *
 * @param input.accommodationId - The accommodation.
 * @param input.unitId - The unit, or `null` for a common listing.
 * @param input.ownerId - The listing's current owner.
 */
export async function getCalendarExportState(
    input: CalendarExportScope & { readonly ownerId: string }
): Promise<CalendarExportState> {
    const [row] = await getDb()
        .select({
            ownerId: accommodationCalendarExport.ownerId,
            revokedAt: accommodationCalendarExport.revokedAt,
            issuedAt: accommodationCalendarExport.issuedAt,
            rotatedAt: accommodationCalendarExport.rotatedAt
        })
        .from(accommodationCalendarExport)
        .where(matchesScope(input))
        .limit(1);
    if (!row || row.ownerId !== input.ownerId) {
        return { active: false, issuedAt: null, rotatedAt: null };
    }
    return {
        active: row.revokedAt === null,
        issuedAt: row.issuedAt,
        rotatedAt: row.revokedAt === null ? row.rotatedAt : null
    };
}

/**
 * Locks the listing of a link until the transaction ends, and refuses one that is deleted: a merge
 * that this waited for moved its link, which still answers, to another listing (HOS-55).
 */
async function lockLiveListing(tx: DrizzleClient, accommodationId: string): Promise<void> {
    const [listing] = await tx
        .select({ deletedAt: accommodations.deletedAt })
        .from(accommodations)
        .where(eq(accommodations.id, accommodationId))
        .for('no key update');
    if (!listing || listing.deletedAt) throw entityNotFoundError({ entityName: 'accommodation' });
}

/**
 * Issues or regenerates the feed token in one atomic upsert. A previous token
 * stops working the instant this commits. A revoked feed is revived. `uid_scope` is left
 * alone, so the subscribers of a converted listing do not see every event replaced.
 *
 * Issues of one listing run one at a time, behind a lock on its row: while the old index on the
 * listing alone coexists with the per-unit one (until U14.9), simultaneous first issues would
 * collide or deadlock on the index that the `ON CONFLICT` does not name. The lock does not
 * block writes of rows that reference the listing.
 *
 * It also makes a deletion of the unit wait, and the unit is checked behind it: a link that a
 * deletion revoked is never revived.
 *
 * @param input.accommodationId - The accommodation.
 * @param input.unitId - The unit, or `null` for a common listing.
 * @param input.ownerId - The listing's current owner; pins the token to them.
 * @param input.now - Issue instant (injected for tests).
 * @returns The raw token (show once) and the row timestamps.
 * @throws {ServiceError} `NOT_FOUND` when the listing is deleted, or the unit is deleted or of
 *   another listing.
 */
export async function issueCalendarExport(
    input: CalendarExportScope & { readonly ownerId: string; readonly now?: Date }
): Promise<{ readonly token: string; readonly issuedAt: Date; readonly rotatedAt: Date }> {
    const { token, digest } = generateCalendarExportToken();
    const now = input.now ?? new Date();
    const [row] = await getDb().transaction(async (tx) => {
        await lockLiveListing(tx, input.accommodationId);
        const { accommodationId, unitId } = input;
        if (
            unitId !== null &&
            !(await isLiveUnitOfListing({ accommodationId, unitId, tx: tx as DrizzleClient }))
        ) {
            throw entityNotFoundError({ entityName: 'accommodationUnit' });
        }
        return tx
            .insert(accommodationCalendarExport)
            .values({
                accommodationId: input.accommodationId,
                unitId: input.unitId,
                ownerId: input.ownerId,
                tokenDigest: digest,
                issuedAt: now,
                rotatedAt: now
            })
            .onConflictDoUpdate({
                target: [
                    accommodationCalendarExport.accommodationId,
                    accommodationCalendarExport.unitId
                ],
                set: {
                    ownerId: input.ownerId,
                    tokenDigest: digest,
                    revokedAt: null,
                    rotatedAt: now,
                    updatedAt: now
                }
            })
            .returning({
                issuedAt: accommodationCalendarExport.issuedAt,
                rotatedAt: accommodationCalendarExport.rotatedAt
            });
    });
    if (!row) throw new Error('calendar export upsert returned no row');
    return { token, issuedAt: row.issuedAt, rotatedAt: row.rotatedAt };
}

/**
 * Revokes the live feed of a unit or common listing, and no other. Idempotent: revoking a
 * missing or already revoked feed changes nothing and reports `revoked: false`.
 *
 * @param input.accommodationId - The accommodation.
 * @param input.unitId - The unit, or `null` for a common listing.
 * @param input.now - Revoke instant (injected for tests).
 * @throws {ServiceError} `NOT_FOUND` when the listing is deleted.
 */
export async function revokeCalendarExport(
    input: CalendarExportScope & { readonly now?: Date }
): Promise<{ readonly revoked: boolean }> {
    const now = input.now ?? new Date();
    const rows = await getDb().transaction(async (tx) => {
        await lockLiveListing(tx, input.accommodationId);
        return tx
            .update(accommodationCalendarExport)
            .set({ revokedAt: now, updatedAt: now })
            .where(and(matchesScope(input), isNull(accommodationCalendarExport.revokedAt)))
            .returning({ id: accommodationCalendarExport.id });
    });
    return { revoked: rows.length > 0 };
}

/** Outcome of {@link readCalendarExportFeed}. */
export type CalendarExportFeedResult =
    | { readonly kind: 'ok'; readonly body: string; readonly etag: string }
    | { readonly kind: 'not_found' };

/** Publication states whose listing no longer answers a feed. */
const RETIRED_PUBLICATION_STATUSES: readonly string[] = [
    PublicationStatusEnum.ARCHIVED,
    PublicationStatusEnum.PURGED
];

/**
 * Resolves a feed token to its serialized calendar. Runs the full eligibility
 * check on every call, so it is the single place that decides whether an old
 * URL, or an old ETag, still gets an answer.
 *
 * Backend failures are NOT swallowed: they throw, so the route answers a
 * server error and a client never mistakes an outage for an empty calendar.
 *
 * @param input.token - The raw token from the URL path.
 * @param input.today - Today in the market timezone (injected for tests).
 * @returns The feed, or `not_found` for every kind of miss.
 */
export async function readCalendarExportFeed(input: {
    readonly token: string;
    readonly today?: string;
}): Promise<CalendarExportFeedResult> {
    if (!CalendarExportTokenSchema.safeParse(input.token).success) return { kind: 'not_found' };

    const [row] = await getDb()
        .select({
            accommodationId: accommodationCalendarExport.accommodationId,
            unitId: accommodationCalendarExport.unitId,
            liveUnitId: accommodationUnits.id,
            uidScope: accommodationCalendarExport.uidScope,
            exportOwnerId: accommodationCalendarExport.ownerId,
            revokedAt: accommodationCalendarExport.revokedAt,
            currentOwnerId: accommodations.ownerId,
            deletedAt: accommodations.deletedAt,
            publicationStatus: accommodations.publicationStatus
        })
        .from(accommodationCalendarExport)
        .innerJoin(
            accommodations,
            eq(accommodations.id, accommodationCalendarExport.accommodationId)
        )
        .leftJoin(
            accommodationUnits,
            and(
                eq(accommodationUnits.id, accommodationCalendarExport.unitId),
                isNull(accommodationUnits.deletedAt)
            )
        )
        .where(
            eq(
                accommodationCalendarExport.tokenDigest,
                hashCalendarExportToken({ token: input.token }).digest
            )
        )
        .limit(1);

    if (
        !row ||
        row.revokedAt !== null ||
        (row.unitId !== null && row.liveUnitId === null) ||
        row.deletedAt !== null ||
        RETIRED_PUBLICATION_STATUSES.includes(row.publicationStatus) ||
        row.currentOwnerId !== row.exportOwnerId
    ) {
        return { kind: 'not_found' };
    }

    const vertical = VerticalEnum.ACCOMMODATION;
    const effective = await getListingAccessPorts().freshEffectiveSet({
        userId: row.exportOwnerId,
        vertical
    });
    const granted =
        effective.entitlements.get({
            key: EntitlementKeyEnum.CAN_SYNC_EXTERNAL_CALENDAR,
            userId: row.exportOwnerId,
            vertical
        }) ?? 0;
    if (granted <= 0) return { kind: 'not_found' };

    const from = input.today ?? getTodayInMarketTimezone();
    const to = addDaysToDate({ date: from, days: EXPORT_WINDOW_DAYS + 1 });
    const blocks = await getDb()
        .select({
            date: accommodationOccupancy.date,
            updatedAt: accommodationOccupancy.updatedAt
        })
        .from(accommodationOccupancy)
        .where(
            and(
                eq(accommodationOccupancy.accommodationId, row.accommodationId),
                matchesUnit({ column: accommodationOccupancy.unitId, unitId: row.unitId }),
                eq(accommodationOccupancy.source, OccupancySourceEnum.MANUAL),
                eq(accommodationOccupancy.isBlocked, true),
                gte(accommodationOccupancy.date, from),
                lt(accommodationOccupancy.date, to)
            )
        )
        .orderBy(asc(accommodationOccupancy.date));

    const body = serializeIcalFeed({
        scopeId: row.uidScope ?? row.unitId ?? row.accommodationId,
        blocks
    });
    return { kind: 'ok', body, etag: buildFeedEtag({ body }) };
}
