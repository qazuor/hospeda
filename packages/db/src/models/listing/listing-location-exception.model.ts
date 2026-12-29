/**
 * Persistence of the owner-requested location exceptions (HOS-2192): the request
 * rows, the append-only audit events, and the admin queue / history reads.
 *
 * Business rules (who may ask, what a stale request is, the revoke refusal) live
 * in `@repo/service-core`; every method here is one statement, takes an optional
 * transaction and never decides anything. Events are only ever INSERTED: there is
 * no update or delete method for them, and a static test pins that.
 */
import type { LocationExceptionEventAction, LocationExceptionRequestStatus } from '@repo/schemas';
import { PublicationStatusEnum, VerticalEnum } from '@repo/schemas';
import { and, desc, eq, sql } from 'drizzle-orm';
import { getDb } from '../../client.ts';
import {
    type LocationExceptionEntityType,
    locationExceptionEvents,
    locationExceptionRequests,
    type SelectLocationExceptionRequest
} from '../../schemas/listing/location-exception.dbschema.ts';
import { users } from '../../schemas/user/user.dbschema.ts';
import type { DrizzleClient } from '../../types.ts';
import type { LocationKeyVertical } from './listing-location.model.ts';

const TABLES: Record<LocationKeyVertical, string> = {
    [VerticalEnum.ACCOMMODATION]: 'accommodations',
    [VerticalEnum.VENUE]: 'venues'
};

/** The requests of one vertical and status that the admin queue shows; a stale pending one is left out. */
function queueSource(args: {
    readonly vertical: LocationKeyVertical;
    readonly status: LocationExceptionRequestStatus;
}) {
    return {
        from: sql`FROM location_exception_request r
                JOIN ${sql.identifier(TABLES[args.vertical])} l ON l.id = r.entity_id AND l.deleted_at IS NULL
                     AND l.publication_status <> ${PublicationStatusEnum.PURGED}`,
        where: sql`WHERE r.entity_type = ${args.vertical} AND r.status = ${args.status}
                  AND (r.status <> 'PENDING' OR r.target_location IS NOT NULL
                       OR r.location_key = l.location_key)`
    };
}

function rowsOf<T>(result: unknown): T[] {
    return ((result as { rows?: T[] }).rows ?? []) as T[];
}

/** A listing row locked for the duration of a transaction. */
export interface LockedListing {
    readonly id: string;
    readonly ownerId: string;
    readonly name: string;
    readonly destinationId: string | null;
    readonly locationKey: string | null;
    readonly publicationStatus: string;
    /** `true` when an exception is in force for the key the row holds now. */
    readonly hasException: boolean;
    /** The key the stored grant is bound to (in force or dormant), or `null` when there is none. */
    readonly exceptionKey: string | null;
}

/** One row of the admin queue, before the API names the parts. */
export interface LocationExceptionQueueRow {
    readonly requestId: string;
    readonly status: LocationExceptionRequestStatus;
    readonly listingId: string;
    readonly listingName: string;
    readonly ownerId: string;
    readonly ownerName: string;
    readonly ownerEmail: string;
    readonly street: string | null;
    readonly number: string | null;
    readonly floor: string | null;
    readonly apartment: string | null;
    readonly destinationId: string | null;
    /** `true` when the address above is the one the owner wants to move to. */
    readonly targetsNewAddress: boolean;
    readonly collidingListings: readonly { readonly id: string; readonly name: string }[];
    readonly reason: string;
    readonly decisionReason: string | null;
    readonly requestedAt: Date;
}

/** One audit event with the actor's display name. */
export interface LocationExceptionEventRow {
    readonly id: string;
    readonly action: LocationExceptionEventAction;
    readonly actorId: string | null;
    readonly actorName: string | null;
    readonly reason: string | null;
    readonly requestId: string | null;
    readonly createdAt: Date;
}

/** The grant columns of a listing, for the admin state read. */
export interface LocationExceptionGrant {
    readonly hasException: boolean;
    readonly by: string | null;
    readonly reason: string | null;
    readonly at: Date | null;
}

/** Model of the location-exception requests and their audit trail. */
export const listingLocationExceptionModel = {
    /**
     * Reads one live listing `FOR UPDATE`, so request/approve/revoke on the same
     * listing serialize.
     *
     * @returns The row, or `null` when it does not exist or is deleted.
     */
    async lockListing(args: {
        readonly vertical: LocationKeyVertical;
        readonly id: string;
        readonly tx: DrizzleClient;
    }): Promise<LockedListing | null> {
        const result = await args.tx.execute(
            sql`SELECT id, owner_id, name, destination_id::text AS destination_id, location_key, publication_status,
                       (location_exception_at IS NOT NULL
                        AND location_key IS NOT NULL
                        AND location_exception_key = location_key) AS has_exception,
                       CASE WHEN location_exception_at IS NOT NULL THEN location_exception_key END AS exception_key
                FROM ${sql.identifier(TABLES[args.vertical])}
                WHERE id = ${args.id} AND deleted_at IS NULL
                  AND publication_status <> ${PublicationStatusEnum.PURGED}
                FOR UPDATE`
        );
        const row = rowsOf<{
            id: string;
            owner_id: string;
            name: string;
            destination_id: string | null;
            location_key: string | null;
            publication_status: string;
            has_exception: boolean;
            exception_key: string | null;
        }>(result)[0];
        if (!row) return null;
        return {
            id: row.id,
            ownerId: row.owner_id,
            name: row.name,
            destinationId: row.destination_id,
            locationKey: row.location_key,
            publicationStatus: row.publication_status,
            hasException: row.has_exception === true,
            exceptionKey: row.exception_key
        };
    },

    /**
     * Takes the transaction-scoped advisory lock of one owner, vertical and place
     * key, so the exception changes of the listings sharing a place (request, grant,
     * approve, revoke) serialize. Held until the transaction ends.
     */
    async lockOwnerKey(args: {
        readonly vertical: LocationKeyVertical;
        readonly ownerId: string;
        readonly locationKey: string;
        readonly tx: DrizzleClient;
    }): Promise<void> {
        await args.tx.execute(
            sql`SELECT pg_advisory_xact_lock(hashtextextended(${`${args.vertical}:${args.ownerId}:${args.locationKey}`}, 0))`
        );
    },

    /**
     * Finds ANOTHER PUBLISHED, live listing of the same owner and vertical holding
     * the same key, whether or not it holds an exception. Used to refuse a revoke
     * that would leave two published listings on one place.
     *
     * @returns The oldest such listing's id, or `null`.
     */
    async findPublishedSibling(args: {
        readonly vertical: LocationKeyVertical;
        readonly ownerId: string;
        readonly locationKey: string;
        readonly excludeId: string;
        readonly tx: DrizzleClient;
    }): Promise<string | null> {
        const result = await args.tx.execute(
            sql`SELECT id FROM ${sql.identifier(TABLES[args.vertical])}
                WHERE location_key = ${args.locationKey}
                  AND owner_id = ${args.ownerId}
                  AND id <> ${args.excludeId}
                  AND publication_status = ${PublicationStatusEnum.PUBLISHED}
                  AND deleted_at IS NULL
                ORDER BY created_at ASC LIMIT 1`
        );
        return rowsOf<{ id: string }>(result)[0]?.id ?? null;
    },

    /** One request by id of the given vertical, WITHOUT a lock (to learn which listing to lock first). */
    async findRequest(args: {
        readonly vertical: LocationKeyVertical;
        readonly requestId: string;
        readonly tx: DrizzleClient;
    }): Promise<SelectLocationExceptionRequest | null> {
        const [row] = await args.tx
            .select()
            .from(locationExceptionRequests)
            .where(
                and(
                    eq(locationExceptionRequests.id, args.requestId),
                    eq(locationExceptionRequests.entityType, args.vertical)
                )
            )
            .limit(1);
        return row ?? null;
    },

    /**
     * Grants an exception for an explicit place key (a move request): the columns are
     * written with `location_exception_key = key`, so the exception stays dormant until
     * `location_key` equals it, i.e. until the listing is saved at that address.
     */
    async grantForKey(args: {
        readonly vertical: LocationKeyVertical;
        readonly id: string;
        readonly locationKey: string;
        readonly adminId: string;
        readonly reason: string;
        readonly at: Date;
        readonly tx: DrizzleClient;
    }): Promise<void> {
        await args.tx.execute(
            sql`UPDATE ${sql.identifier(TABLES[args.vertical])}
                SET location_exception_by = ${args.adminId},
                    location_exception_reason = ${args.reason},
                    location_exception_at = ${args.at},
                    location_exception_key = ${args.locationKey}
                WHERE id = ${args.id} AND deleted_at IS NULL`
        );
    },

    /** Appends one audit event. The only write the events table has. */
    async insertEvent(args: {
        readonly vertical: LocationKeyVertical;
        readonly listingId: string;
        readonly action: LocationExceptionEventAction;
        readonly actorId: string | null;
        readonly reason?: string | null;
        readonly locationKey?: string | null;
        readonly requestId?: string | null;
        readonly tx?: DrizzleClient;
    }): Promise<void> {
        await (args.tx ?? getDb()).insert(locationExceptionEvents).values({
            entityType: args.vertical as LocationExceptionEntityType,
            entityId: args.listingId,
            action: args.action,
            actorId: args.actorId,
            reason: args.reason ?? null,
            locationKey: args.locationKey ?? null,
            requestId: args.requestId ?? null
        });
    },

    /** The pending request of a listing, locked, or `null`. */
    async findPendingForListing(args: {
        readonly vertical: LocationKeyVertical;
        readonly listingId: string;
        readonly tx: DrizzleClient;
    }): Promise<SelectLocationExceptionRequest | null> {
        const [row] = await args.tx
            .select()
            .from(locationExceptionRequests)
            .where(
                and(
                    eq(locationExceptionRequests.entityType, args.vertical),
                    eq(locationExceptionRequests.entityId, args.listingId),
                    eq(locationExceptionRequests.status, 'PENDING')
                )
            )
            .for('update')
            .limit(1);
        return row ?? null;
    },

    /** One request by id of the given vertical, locked, or `null`. */
    async findRequestForUpdate(args: {
        readonly vertical: LocationKeyVertical;
        readonly requestId: string;
        readonly tx: DrizzleClient;
    }): Promise<SelectLocationExceptionRequest | null> {
        const [row] = await args.tx
            .select()
            .from(locationExceptionRequests)
            .where(
                and(
                    eq(locationExceptionRequests.id, args.requestId),
                    eq(locationExceptionRequests.entityType, args.vertical)
                )
            )
            .for('update')
            .limit(1);
        return row ?? null;
    },

    /** Inserts a `PENDING` request. A second pending one raises `23505` on the partial index. */
    async insertRequest(args: {
        readonly vertical: LocationKeyVertical;
        readonly listingId: string;
        readonly requestedBy: string;
        readonly locationKey: string;
        readonly targetLocation?: SelectLocationExceptionRequest['targetLocation'];
        readonly reason: string;
        readonly tx: DrizzleClient;
    }): Promise<SelectLocationExceptionRequest> {
        const [row] = await args.tx
            .insert(locationExceptionRequests)
            .values({
                entityType: args.vertical as LocationExceptionEntityType,
                entityId: args.listingId,
                requestedBy: args.requestedBy,
                locationKey: args.locationKey,
                targetLocation: args.targetLocation ?? null,
                reason: args.reason
            })
            .returning();
        if (!row) throw new Error('location_exception_request insert returned no row');
        return row;
    },

    /**
     * Moves a `PENDING` request to a final state. The `status = 'PENDING'` guard
     * makes a second resolution a no-op.
     *
     * @returns `true` when the row was pending and is now resolved.
     */
    async resolveRequest(args: {
        readonly requestId: string;
        readonly status: Exclude<LocationExceptionRequestStatus, 'PENDING'>;
        readonly decidedBy: string | null;
        readonly decisionReason: string | null;
        readonly at: Date;
        readonly tx: DrizzleClient;
    }): Promise<boolean> {
        const rows = await args.tx
            .update(locationExceptionRequests)
            .set({
                status: args.status,
                decidedBy: args.decidedBy,
                decidedAt: args.at,
                decisionReason: args.decisionReason
            })
            .where(
                and(
                    eq(locationExceptionRequests.id, args.requestId),
                    eq(locationExceptionRequests.status, 'PENDING')
                )
            )
            .returning({ id: locationExceptionRequests.id });
        return rows.length > 0;
    },

    /** The latest request of a listing for the owner's view, or `null`. */
    async findLatestForListing(args: {
        readonly vertical: LocationKeyVertical;
        readonly listingId: string;
        readonly locationKey: string | null;
        readonly tx?: DrizzleClient;
    }): Promise<SelectLocationExceptionRequest | null> {
        // An ordinary request is shown while the listing keeps the address it was made
        // for; a move request (it carries `target_location`) is shown whatever the
        // current address is, because its whole point is an address the listing is not at.
        const [row] = await (args.tx ?? getDb())
            .select()
            .from(locationExceptionRequests)
            .where(
                and(
                    eq(locationExceptionRequests.entityType, args.vertical),
                    eq(locationExceptionRequests.entityId, args.listingId),
                    args.locationKey
                        ? sql`(${locationExceptionRequests.locationKey} = ${args.locationKey}
                               OR ${locationExceptionRequests.targetLocation} IS NOT NULL)`
                        : sql`${locationExceptionRequests.targetLocation} IS NOT NULL`,
                    sql`${locationExceptionRequests.status} <> 'SUPERSEDED'`
                )
            )
            .orderBy(desc(locationExceptionRequests.requestedAt))
            .limit(1);
        return row ?? null;
    },

    /** The audit history of a listing, newest first. */
    async listEvents(args: {
        readonly vertical: LocationKeyVertical;
        readonly listingId: string;
        readonly tx?: DrizzleClient;
    }): Promise<readonly LocationExceptionEventRow[]> {
        const rows = await (args.tx ?? getDb())
            .select({
                id: locationExceptionEvents.id,
                action: locationExceptionEvents.action,
                actorId: locationExceptionEvents.actorId,
                actorName: users.displayName,
                actorEmail: users.email,
                reason: locationExceptionEvents.reason,
                requestId: locationExceptionEvents.requestId,
                createdAt: locationExceptionEvents.createdAt
            })
            .from(locationExceptionEvents)
            .leftJoin(users, eq(users.id, locationExceptionEvents.actorId))
            .where(
                and(
                    eq(locationExceptionEvents.entityType, args.vertical),
                    eq(locationExceptionEvents.entityId, args.listingId)
                )
            )
            .orderBy(desc(locationExceptionEvents.createdAt), desc(locationExceptionEvents.id));
        return rows.map((row) => ({
            id: row.id,
            action: row.action,
            actorId: row.actorId,
            actorName: row.actorName ?? row.actorEmail ?? null,
            reason: row.reason,
            requestId: row.requestId,
            createdAt: row.createdAt
        }));
    },

    /** The current grant columns of a listing, for the admin state read. */
    async getGrant(args: {
        readonly vertical: LocationKeyVertical;
        readonly id: string;
        readonly tx?: DrizzleClient;
    }): Promise<LocationExceptionGrant | null> {
        const result = await (args.tx ?? getDb()).execute(
            sql`SELECT location_exception_by AS by, location_exception_reason AS reason,
                       location_exception_at AS at,
                       (location_exception_at IS NOT NULL
                        AND location_key IS NOT NULL
                        AND location_exception_key = location_key) AS has_exception
                FROM ${sql.identifier(TABLES[args.vertical])}
                WHERE id = ${args.id} AND deleted_at IS NULL LIMIT 1`
        );
        const row = rowsOf<{
            by: string | null;
            reason: string | null;
            at: Date | string | null;
            has_exception: boolean;
        }>(result)[0];
        if (!row) return null;
        return {
            hasException: row.has_exception === true,
            by: row.by,
            reason: row.reason,
            at: row.at ? new Date(row.at) : null
        };
    },

    /** Counts the pending queue of one vertical, as `listRequests` lists it, and dates its oldest request. */
    async summarizePendingRequests(args: {
        readonly vertical: LocationKeyVertical;
    }): Promise<{ readonly count: number; readonly oldestAt: Date | null }> {
        const source = queueSource({ vertical: args.vertical, status: 'PENDING' });
        const result = await getDb().execute(
            sql`SELECT count(*)::int AS total, min(r.requested_at) AS oldest_at
                ${source.from} ${source.where}`
        );
        const row = rowsOf<{ total: number; oldest_at: Date | string | null }>(result)[0];
        return {
            count: row?.total ?? 0,
            oldestAt: row?.oldest_at ? new Date(row.oldest_at) : null
        };
    },

    /**
     * Pages the admin queue of one vertical and status. Each row carries the
     * listing, its owner, the address and the PUBLISHED, live, non-excepted
     * listings of the SAME owner that share its key (the ones it collides with).
     * A pending request whose key no longer matches the listing is stale and is
     * left out of the `PENDING` queue.
     */
    async listRequests(args: {
        readonly vertical: LocationKeyVertical;
        readonly status: LocationExceptionRequestStatus;
        readonly page: number;
        readonly pageSize: number;
        readonly tx?: DrizzleClient;
    }): Promise<{ readonly items: readonly LocationExceptionQueueRow[]; readonly total: number }> {
        const table = sql.identifier(TABLES[args.vertical]);
        const source = queueSource(args);
        const offset = (args.page - 1) * args.pageSize;
        const db = args.tx ?? getDb();
        const counted = await db.execute(
            sql`SELECT count(*)::int AS total ${source.from} ${source.where}`
        );
        const total = Number(rowsOf<{ total: number }>(counted)[0]?.total ?? 0);
        const result = await db.execute(
            sql`SELECT r.id AS request_id, r.status, r.reason, r.decision_reason, r.requested_at,
                       l.id AS listing_id, l.name AS listing_name,
                       l.destination_id::text AS destination_id,
                       COALESCE(r.target_location->>'street', l.location->>'street') AS street,
                       COALESCE(r.target_location->>'number', l.location->>'number') AS number,
                       CASE WHEN r.target_location IS NULL THEN l.location->>'floor' ELSE r.target_location->>'floor' END AS floor,
                       CASE WHEN r.target_location IS NULL THEN l.location->>'apartment' ELSE r.target_location->>'apartment' END AS apartment,
                       (r.target_location IS NOT NULL) AS targets_new_address,
                       u.id AS owner_id, COALESCE(u.display_name, u.first_name, u.email) AS owner_name,
                       u.email AS owner_email,
                       COALESCE((
                           SELECT json_agg(json_build_object('id', c.id, 'name', c.name) ORDER BY c.created_at)
                           FROM ${table} c
                           WHERE c.owner_id = l.owner_id AND c.location_key = r.location_key
                             AND c.id <> l.id AND c.deleted_at IS NULL
                             AND c.publication_status = ${PublicationStatusEnum.PUBLISHED}
                             AND (c.location_exception_at IS NULL
                                  OR c.location_exception_key IS DISTINCT FROM c.location_key)
                       ), '[]'::json) AS colliding
                ${source.from}
                LEFT JOIN users u ON u.id = l.owner_id
                ${source.where}
                ORDER BY r.requested_at ASC, r.id ASC
                LIMIT ${args.pageSize} OFFSET ${offset}`
        );
        const rows = rowsOf<{
            request_id: string;
            status: LocationExceptionRequestStatus;
            reason: string;
            decision_reason: string | null;
            requested_at: Date | string;
            listing_id: string;
            listing_name: string;
            destination_id: string | null;
            street: string | null;
            number: string | null;
            floor: string | null;
            apartment: string | null;
            targets_new_address: boolean;
            owner_id: string;
            owner_name: string | null;
            owner_email: string | null;
            colliding: { id: string; name: string }[];
        }>(result);
        return {
            items: rows.map((row) => ({
                requestId: row.request_id,
                status: row.status,
                listingId: row.listing_id,
                listingName: row.listing_name,
                ownerId: row.owner_id,
                ownerName: row.owner_name ?? '',
                ownerEmail: row.owner_email ?? '',
                street: row.street,
                number: row.number,
                floor: row.floor,
                apartment: row.apartment,
                destinationId: row.destination_id,
                targetsNewAddress: row.targets_new_address === true,
                collidingListings: row.colliding,
                reason: row.reason,
                decisionReason: row.decision_reason,
                requestedAt: new Date(row.requested_at)
            })),
            total
        };
    }
};
