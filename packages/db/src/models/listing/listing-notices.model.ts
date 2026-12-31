import type { AccommodationFamily, UnitNoun } from '@repo/schemas';
import { PublicationStatusEnum } from '@repo/schemas';
import { and, asc, eq, inArray, isNull, sql } from 'drizzle-orm';
import { getDb } from '../../client.ts';
import {
    type DomainEventChange,
    domainEvent
} from '../../schemas/domain-event/domain_event.dbschema.ts';
import { fixRequests } from '../../schemas/listing/fix_request.dbschema.ts';
import type { DrizzleClient } from '../../types.ts';
import type { OpenListingFixRequest } from './listing-moderation.model.ts';
import {
    type ListingVertical,
    listingFamily,
    listingUnitNoun
} from './listing-publication.model.ts';

const TABLES: Record<ListingVertical, string> = {
    accommodation: 'accommodations',
    venue: 'venues',
    experience: 'experiences'
};

const STATUSES: ReadonlySet<string> = new Set(Object.values(PublicationStatusEnum));

/** One `listing.status_changed` event, flattened to what the notices read. */
export interface ListingStatusChangeFact {
    readonly listingId: string;
    readonly from: PublicationStatusEnum | null;
    readonly to: PublicationStatusEnum;
    readonly actorType: string;
    readonly reason: string | null;
    readonly occurredAt: Date;
    readonly correlationId: string;
    /** The `archiveOrigin` change of an archive event (`PB4`/`PB5`), if any. */
    readonly archiveOrigin: PublicationStatusEnum | null;
}

/** The last lift of a moderation (`MODERATED` → another state but `PURGED`). */
export interface ListingLiftFact {
    readonly at: Date;
    /** Where the lift's intention left the listing (follows its own chain, e.g. `PB13` → `PB3`). */
    readonly returnedTo: PublicationStatusEnum;
}

/** The most recent `businessLines` change of a listing (HOS-1875, DEC-FAC-056). */
export interface ListingBusinessLinesChangeFact {
    readonly at: Date;
    /** `admin` for a third party's edit, `owner` for the owner's own. */
    readonly actorType: string;
    readonly before: readonly string[];
    readonly after: readonly string[];
}

/** One listing of an owner with the facts its notices are built from (H2). */
export interface ListingNoticeRow {
    readonly id: string;
    readonly name: string;
    /** HOS-55: only a `SINGLE` listing uses up the plan's listing cap. */
    readonly family: AccommodationFamily;
    readonly publicationStatus: PublicationStatusEnum;
    readonly deletionAnnouncedAt: Date | null;
    /** The most recent transition INTO the listing's current status, if recorded. */
    readonly enteredCurrentStatus: ListingStatusChangeFact | null;
    /** The most recent lift of a moderation, if any. */
    readonly lastLift: ListingLiftFact | null;
    /** The open fix request, if any. */
    readonly openFixRequest: OpenListingFixRequest | null;
    /**
     * The most recent `businessLines` change of any actor (HOS-1875). Optional
     * so every pre-existing row shape keeps compiling; the read always sets it.
     */
    readonly lastBusinessLinesChange?: ListingBusinessLinesChangeFact | null;
    /** The owner's word for the units of a complex or hotel (HOS-55). `null` in a common one. */
    readonly unitNoun?: UnitNoun | null;
}

/** A listing row as the notices query reads it. */
export interface ListingNoticeListing {
    readonly id: string;
    readonly name: string;
    /** HOS-55: only a `SINGLE` listing uses up the plan's listing cap. */
    readonly family: AccommodationFamily;
    readonly publicationStatus: PublicationStatusEnum;
    readonly deletionAnnouncedAt: Date | null;
    /** The owner's word for the units of a complex or hotel (HOS-55). `null` in a common one. */
    readonly unitNoun?: UnitNoun | null;
}

/** A `listing.status_changed` row as the notices query reads it. */
export interface ListingStatusChangedEventRow {
    readonly entityId: string;
    readonly actorType: string;
    readonly reason: string | null;
    readonly occurredAt: Date;
    readonly correlationId: string;
    readonly changes: readonly DomainEventChange[];
}

/** An open fix request row keyed by its listing. */
export interface ListingOpenFixRequestRow extends OpenListingFixRequest {
    readonly listingId: string;
}

/** A `listing.edited` row carrying a `businessLines` change, as the read sees it. */
export interface ListingBusinessLinesChangedEventRow {
    readonly entityId: string;
    readonly actorType: string;
    readonly occurredAt: Date;
    readonly changes: readonly DomainEventChange[];
}

function asStatus(value: unknown): PublicationStatusEnum | null {
    return typeof value === 'string' && STATUSES.has(value)
        ? (value as PublicationStatusEnum)
        : null;
}

/** Flattens one event row; null when it carries no `publicationStatus` change. */
export function toStatusChangeFact(
    event: ListingStatusChangedEventRow
): ListingStatusChangeFact | null {
    const status = event.changes.find((change) => change.field === 'publicationStatus');
    const to = asStatus(status?.new);
    if (!to) return null;
    const origin = event.changes.find((change) => change.field === 'archiveOrigin');
    return {
        listingId: event.entityId,
        from: asStatus(status?.old),
        to,
        actorType: event.actorType,
        reason: event.reason,
        occurredAt: event.occurredAt,
        correlationId: event.correlationId,
        archiveOrigin: asStatus(origin?.new)
    };
}

/** The stored `old`/`new` values of a change, strings only. */
function storedLineValues(value: unknown): readonly string[] {
    return Array.isArray(value)
        ? value.filter((entry): entry is string => typeof entry === 'string')
        : [];
}

/** Flattens one `listing.edited` row; null when it carries no `businessLines` change. */
function toBusinessLinesChangeFact(
    event: ListingBusinessLinesChangedEventRow
): ListingBusinessLinesChangeFact | null {
    const change = event.changes.find((candidate) => candidate.field === 'businessLines');
    if (!change) return null;
    return {
        at: event.occurredAt,
        actorType: event.actorType,
        before: storedLineValues(change.old),
        after: storedLineValues(change.new)
    };
}

/** Latest first; same instant keeps the later array position (insertion order). */
function latest<T extends { readonly occurredAt: Date }>(items: readonly T[]): T | null {
    let found: T | null = null;
    for (const item of items) {
        if (!found || item.occurredAt.getTime() >= found.occurredAt.getTime()) found = item;
    }
    return found;
}

/** Latest first for the business-lines facts, which carry their instant as `at`. */
function latestChange(
    items: readonly ListingBusinessLinesChangeFact[]
): ListingBusinessLinesChangeFact | null {
    let found: ListingBusinessLinesChangeFact | null = null;
    for (const item of items) {
        if (!found || item.at.getTime() >= found.at.getTime()) found = item;
    }
    return found;
}

/**
 * Resolves the last lift of a moderation and where its intention left the
 * listing. The events of one transaction share their instant, so the chain is
 * followed by status (`from` of the next = `to` of the previous) inside the
 * lift's correlation, never by order.
 */
function resolveLastLift(facts: readonly ListingStatusChangeFact[]): ListingLiftFact | null {
    const lift = latest(
        facts.filter(
            (fact) =>
                fact.from === PublicationStatusEnum.MODERATED &&
                fact.to !== PublicationStatusEnum.PURGED &&
                fact.to !== PublicationStatusEnum.MODERATED
        )
    );
    if (!lift) return null;
    const chain = facts.filter(
        (fact) => fact.correlationId === lift.correlationId && fact !== lift
    );
    let returnedTo = lift.to;
    const used = new Set<ListingStatusChangeFact>();
    for (;;) {
        const next = chain.find(
            (fact) =>
                !used.has(fact) &&
                fact.from === returnedTo &&
                fact.occurredAt.getTime() >= lift.occurredAt.getTime()
        );
        if (!next) break;
        used.add(next);
        returnedTo = next.to;
    }
    return { at: lift.occurredAt, returnedTo };
}

/**
 * Pure assembly of the notice rows of one owner's listings from the four
 * reads (listings, their status events, their open fix requests and their
 * `businessLines` changes). Exported for the unit test.
 *
 * @param input.listings - The owner's listings, in display order.
 * @param input.events - Their `listing.status_changed` events, oldest first.
 * @param input.fixRequests - Their open fix requests.
 * @param input.businessLinesChanges - Their `listing.edited` events carrying a
 *   `businessLines` change, oldest first.
 * @returns One row per listing, in the same order.
 */
export function assembleListingNoticeRows(input: {
    readonly listings: readonly ListingNoticeListing[];
    readonly events: readonly ListingStatusChangedEventRow[];
    readonly fixRequests: readonly ListingOpenFixRequestRow[];
    readonly businessLinesChanges: readonly ListingBusinessLinesChangedEventRow[];
}): readonly ListingNoticeRow[] {
    const factsByListing = new Map<string, ListingStatusChangeFact[]>();
    for (const event of input.events) {
        const fact = toStatusChangeFact(event);
        if (!fact) continue;
        const list = factsByListing.get(fact.listingId) ?? [];
        list.push(fact);
        factsByListing.set(fact.listingId, list);
    }
    const changesByListing = new Map<string, ListingBusinessLinesChangeFact[]>();
    for (const event of input.businessLinesChanges) {
        const change = toBusinessLinesChangeFact(event);
        if (!change) continue;
        const list = changesByListing.get(event.entityId) ?? [];
        list.push(change);
        changesByListing.set(event.entityId, list);
    }
    const fixByListing = new Map(input.fixRequests.map((row) => [row.listingId, row]));
    return input.listings.map((listing) => {
        const facts = factsByListing.get(listing.id) ?? [];
        const fix = fixByListing.get(listing.id);
        return {
            id: listing.id,
            name: listing.name,
            family: listing.family,
            publicationStatus: listing.publicationStatus,
            deletionAnnouncedAt: listing.deletionAnnouncedAt,
            enteredCurrentStatus: latest(
                facts.filter((fact) => fact.to === listing.publicationStatus)
            ),
            lastLift: resolveLastLift(facts),
            openFixRequest: fix
                ? {
                      id: fix.id,
                      reason: fix.reason,
                      suggestedDate: fix.suggestedDate,
                      openedAt: fix.openedAt,
                      openedById: fix.openedById,
                      ownerReportedFixedAt: fix.ownerReportedFixedAt
                  }
                : null,
            lastBusinessLinesChange: latestChange(changesByListing.get(listing.id) ?? []),
            unitNoun: listing.unitNoun ?? null
        };
    });
}

/**
 * Composition read of Mi Cuenta (HOS-1492, V8a.1b, H2): every listing of one
 * owner in one vertical — `PURGED` ones included, they keep `deleted_at` NULL —
 * with the facts its notices are built from. Four queries per call (listings,
 * their status events, their open fix requests and their `businessLines`
 * changes), never one per listing.
 */
export const listingNoticesModel = {
    /**
     * Reads the notice rows of an owner's listings in a vertical.
     *
     * @param args.vertical - The listing vertical (also the events' entity type).
     * @param args.ownerId - The owner.
     * @param args.tx - Optional transaction; the shared client otherwise.
     * @returns One row per non-deleted listing, oldest first.
     */
    async readOwnerListingNotices(args: {
        readonly vertical: ListingVertical;
        readonly ownerId: string;
        readonly tx?: DrizzleClient;
    }): Promise<readonly ListingNoticeRow[]> {
        const client = args.tx ?? getDb();
        const result = await client.execute(sql<{
            id: string;
            name: string;
            family: string;
            unitNoun: string | null;
            publicationStatus: string;
            deletionAnnouncedAt: string | Date | null;
        }>`
            SELECT id, name, ${listingFamily(args.vertical)} AS family,
                   ${listingUnitNoun(args.vertical)} AS "unitNoun",
                   publication_status AS "publicationStatus",
                   deletion_announced_at AS "deletionAnnouncedAt"
            FROM ${sql.identifier(TABLES[args.vertical])}
            WHERE owner_id = ${args.ownerId}::uuid AND deleted_at IS NULL
            ORDER BY created_at ASC, id ASC`);
        const listings: ListingNoticeListing[] = result.rows.map((row) => ({
            id: String(row.id),
            name: String(row.name),
            family: row.family as AccommodationFamily,
            unitNoun: row.unitNoun as UnitNoun | null,
            publicationStatus: row.publicationStatus as PublicationStatusEnum,
            deletionAnnouncedAt:
                row.deletionAnnouncedAt === null || row.deletionAnnouncedAt === undefined
                    ? null
                    : new Date(String(row.deletionAnnouncedAt))
        }));
        if (listings.length === 0) return [];
        const ids = listings.map((listing) => listing.id);
        const events = await client
            .select({
                entityId: domainEvent.entityId,
                actorType: domainEvent.actorType,
                reason: domainEvent.reason,
                occurredAt: domainEvent.occurredAt,
                correlationId: domainEvent.correlationId,
                changes: domainEvent.changes
            })
            .from(domainEvent)
            .where(
                and(
                    eq(domainEvent.eventType, 'listing.status_changed'),
                    eq(domainEvent.entityType, args.vertical),
                    inArray(domainEvent.entityId, ids)
                )
            )
            .orderBy(asc(domainEvent.occurredAt), asc(domainEvent.seq));
        const open = await client
            .select()
            .from(fixRequests)
            .where(
                and(
                    eq(fixRequests.entityType, args.vertical),
                    inArray(fixRequests.entityId, ids),
                    isNull(fixRequests.closedAt)
                )
            );
        const businessLinesChanges = await client
            .select({
                entityId: domainEvent.entityId,
                actorType: domainEvent.actorType,
                occurredAt: domainEvent.occurredAt,
                changes: domainEvent.changes
            })
            .from(domainEvent)
            .where(
                and(
                    eq(domainEvent.eventType, 'listing.edited'),
                    eq(domainEvent.entityType, args.vertical),
                    inArray(domainEvent.entityId, ids),
                    sql`${domainEvent.changes} @> ${JSON.stringify([{ field: 'businessLines' }])}::jsonb`
                )
            )
            .orderBy(asc(domainEvent.occurredAt), asc(domainEvent.seq));
        return assembleListingNoticeRows({
            listings,
            events,
            fixRequests: open.map((row) => ({
                listingId: row.entityId,
                id: row.id,
                reason: row.reason,
                suggestedDate: row.suggestedDate,
                openedAt: row.openedAt,
                openedById: row.openedById,
                ownerReportedFixedAt: row.ownerReportedFixedAt
            })),
            businessLinesChanges
        });
    }
};
