/**
 * Owner iCal export: token lifecycle and feed read (HOS-2588).
 *
 * One row per accommodation in `accommodation_calendar_export`. Issuing is a
 * single upsert, so concurrent regenerations leave exactly one valid digest
 * (the last write). The public read resolves the token by digest and then
 * re-checks everything that can invalidate it on EVERY request: the row is not
 * revoked, the listing still exists and is not archived/purged, the issuing
 * owner is still the listing's owner, and the owner's effective set still
 * grants `CAN_SYNC_EXTERNAL_CALENDAR`. Every miss is the same `not_found`.
 *
 * @module services/calendar-export/calendar-export.service
 */

import {
    accommodationCalendarExport,
    accommodationOccupancy,
    accommodations,
    and,
    asc,
    eq,
    getDb,
    gte,
    isNull,
    lt
} from '@repo/db';
import {
    CalendarExportTokenSchema,
    EntitlementKeyEnum,
    OccupancySourceEnum,
    PublicationStatusEnum,
    VerticalEnum
} from '@repo/schemas';
import { getListingAccessPorts } from '../../utils/listing-access/ports';
import { getTodayInMarketTimezone } from '../calendar-sync/date-range';
import { generateCalendarExportToken, hashCalendarExportToken } from './calendar-export-token';
import { addDaysToDate, buildFeedEtag, serializeIcalFeed } from './ical-feed';

/** Calendar days after today that the feed covers (today is also included). */
export const EXPORT_WINDOW_DAYS = 365;

/** Stored state of one accommodation's export, without the digest. */
export interface CalendarExportState {
    readonly active: boolean;
    readonly issuedAt: Date | null;
    readonly rotatedAt: Date | null;
}

/**
 * Reads the export state of an accommodation. Never returns the token or digest.
 *
 * A link issued by a previous owner is reported as none: the feed itself
 * refuses it after a transfer, so the status must not claim it is live.
 *
 * @param input.accommodationId - The accommodation.
 * @param input.ownerId - The listing's current owner.
 */
export async function getCalendarExportState(input: {
    readonly accommodationId: string;
    readonly ownerId: string;
}): Promise<CalendarExportState> {
    const [row] = await getDb()
        .select({
            ownerId: accommodationCalendarExport.ownerId,
            revokedAt: accommodationCalendarExport.revokedAt,
            issuedAt: accommodationCalendarExport.issuedAt,
            rotatedAt: accommodationCalendarExport.rotatedAt
        })
        .from(accommodationCalendarExport)
        .where(eq(accommodationCalendarExport.accommodationId, input.accommodationId))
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
 * Issues or regenerates the feed token in one atomic upsert. A previous token
 * stops working the instant this commits. A revoked feed is revived.
 *
 * @param input.accommodationId - The accommodation.
 * @param input.ownerId - The listing's current owner; pins the token to them.
 * @param input.now - Issue instant (injected for tests).
 * @returns The raw token (show once) and the row timestamps.
 */
export async function issueCalendarExport(input: {
    readonly accommodationId: string;
    readonly ownerId: string;
    readonly now?: Date;
}): Promise<{ readonly token: string; readonly issuedAt: Date; readonly rotatedAt: Date }> {
    const { token, digest } = generateCalendarExportToken();
    const now = input.now ?? new Date();
    const [row] = await getDb()
        .insert(accommodationCalendarExport)
        .values({
            accommodationId: input.accommodationId,
            ownerId: input.ownerId,
            tokenDigest: digest,
            issuedAt: now,
            rotatedAt: now
        })
        .onConflictDoUpdate({
            target: accommodationCalendarExport.accommodationId,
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
    if (!row) throw new Error('calendar export upsert returned no row');
    return { token, issuedAt: row.issuedAt, rotatedAt: row.rotatedAt };
}

/**
 * Revokes the live feed. Idempotent: revoking a missing or already revoked
 * feed changes nothing and reports `revoked: false`.
 *
 * @param input.accommodationId - The accommodation.
 * @param input.now - Revoke instant (injected for tests).
 */
export async function revokeCalendarExport(input: {
    readonly accommodationId: string;
    readonly now?: Date;
}): Promise<{ readonly revoked: boolean }> {
    const now = input.now ?? new Date();
    const rows = await getDb()
        .update(accommodationCalendarExport)
        .set({ revokedAt: now, updatedAt: now })
        .where(
            and(
                eq(accommodationCalendarExport.accommodationId, input.accommodationId),
                isNull(accommodationCalendarExport.revokedAt)
            )
        )
        .returning({ id: accommodationCalendarExport.id });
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
                eq(accommodationOccupancy.source, OccupancySourceEnum.MANUAL),
                eq(accommodationOccupancy.isBlocked, true),
                gte(accommodationOccupancy.date, from),
                lt(accommodationOccupancy.date, to)
            )
        )
        .orderBy(asc(accommodationOccupancy.date));

    const body = serializeIcalFeed({ accommodationId: row.accommodationId, blocks });
    return { kind: 'ok', body, etag: buildFeedEtag({ body }) };
}
