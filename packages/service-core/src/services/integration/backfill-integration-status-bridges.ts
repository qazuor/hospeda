import { and, type DrizzleClient, inArray, integrationEvents, isNull, sql } from '@repo/db';
import type { IntegrationBackfillFact } from './backfill-integration-facts';
import { factString } from './translators/fact-values';
import { LISTING_TABLE_VERTICALS } from './translators/translate-listing-fact';
import { partnerContractStatus } from './translators/translate-partner-fact';

/**
 * The `…:backfill` status bridges of the historical backfill (HOS-2780 spec 7.4, 7.11,
 * 8.2).
 *
 * A subscription's and a listing's status changes carry a per-fact natural key, and
 * the subscription stores no instant of its status changes, so past statuses cannot be
 * rebuilt. What the backfill CAN state is the current status. When the last status the
 * outbox already emitted for the entity (its creation event or its last status change,
 * not quarantined) differs from the current one, the backfill adds one status change
 * from that emitted status to the current one, with the `…:backfill` key, dated with the
 * row's `updated_at`. When nothing was emitted yet, the backfill's own creation event
 * already carries the current status and no bridge is needed; an entity the
 * translators skip (a `LAPIDA`, a partner without owner) never emitted anything, so it
 * gets no bridge either.
 *
 * The caller computes bridges under the relay lock, after draining the committed facts
 * and leaving out every entity that still has a fact pending or failed: so "the last
 * emitted status" already includes every captured change, and a bridge never repeats a
 * status change the relay emits (or emitted) for the same transition.
 *
 * The bridge is a synthetic UPDATE fact (the current row with the emitted status on its
 * `old` side) translated by the same translator as everything else.
 */

/** Ids per query. */
const ID_QUERY_CHUNK = 1000;

/** The vertical of each listing table, partner included (spec 8.6). */
const LISTING_VERTICALS: Readonly<Record<string, string>> = {
    ...LISTING_TABLE_VERTICALS,
    partners: 'partner'
};

/** A placeholder instant for a partner `old` side: only the status it maps to matters. */
const PLACEHOLDER_INSTANT = '1970-01-01T00:00:00+00:00';

/** A partner row whose mapped contract status is `status`, or null for an unknown status. */
function partnerRowWithStatus(
    row: Readonly<Record<string, unknown>>,
    status: string
): Readonly<Record<string, unknown>> | null {
    const base = {
        ...row,
        deleted_at: null,
        revoked_at: null,
        presence_moderated: false,
        content_approved_at: null
    };
    if (status === 'DRAFT') return base;
    if (status === 'PUBLISHED') return { ...base, content_approved_at: PLACEHOLDER_INSTANT };
    if (status === 'MODERATED') return { ...base, presence_moderated: true };
    if (status === 'ARCHIVED') return { ...base, deleted_at: PLACEHOLDER_INSTANT };
    return null;
}

/** Splits a list into chunks. */
function chunks<T>(items: readonly T[]): T[][] {
    const out: T[][] = [];
    for (let start = 0; start < items.length; start += ID_QUERY_CHUNK) {
        out.push(items.slice(start, start + ID_QUERY_CHUNK));
    }
    return out;
}

/** The last emitted status of each subscription (creation or status change, by `seq`). */
async function lastSubscriptionStatuses(input: {
    readonly tx: DrizzleClient;
    readonly ids: readonly string[];
}): Promise<ReadonlyMap<string, string>> {
    const out = new Map<string, string>();
    const entity = sql<string>`${integrationEvents.data} ->> 'subscriptionId'`;
    for (const ids of chunks(input.ids)) {
        const rows = await input.tx
            .selectDistinctOn([entity], {
                id: entity,
                status: sql<
                    string | null
                >`coalesce(${integrationEvents.data} ->> 'to', ${integrationEvents.data} ->> 'status')`
            })
            .from(integrationEvents)
            .where(
                and(
                    inArray(integrationEvents.type, [
                        'subscription.created',
                        'subscription.status_changed'
                    ]),
                    isNull(integrationEvents.quarantinedAt),
                    inArray(entity, ids)
                )
            )
            .orderBy(entity, sql`${integrationEvents.seq} DESC`);
        for (const row of rows) if (row.status) out.set(row.id, row.status);
    }
    return out;
}

/** The last emitted status of each listing, keyed `<vertical>:<listingId>`. */
async function lastListingStatuses(input: {
    readonly tx: DrizzleClient;
    readonly ids: readonly string[];
}): Promise<ReadonlyMap<string, string>> {
    const out = new Map<string, string>();
    const entity = sql<string>`(${integrationEvents.data} ->> 'vertical') || ':' || (${integrationEvents.data} ->> 'listingId')`;
    for (const ids of chunks(input.ids)) {
        const rows = await input.tx
            .selectDistinctOn([entity], {
                key: entity,
                status: sql<string | null>`${integrationEvents.data} ->> 'status'`
            })
            .from(integrationEvents)
            .where(
                and(
                    inArray(integrationEvents.type, [
                        'listing.created',
                        'listing.updated',
                        'listing.status_changed'
                    ]),
                    isNull(integrationEvents.quarantinedAt),
                    inArray(sql<string>`${integrationEvents.data} ->> 'listingId'`, ids)
                )
            )
            .orderBy(entity, sql`${integrationEvents.seq} DESC`);
        for (const row of rows) if (row.status) out.set(row.key, row.status);
    }
    return out;
}

/** The current contract status of a listing row. */
function currentListingStatus(input: {
    readonly table: string;
    readonly row: Readonly<Record<string, unknown>>;
}): string | null {
    return input.table === 'partners'
        ? partnerContractStatus({ row: input.row })
        : factString({ row: input.row, column: 'publication_status' });
}

/**
 * Whether a synthetic fact is one a status bridge can be built from: the INSERT of a
 * subscription or of a listing (partner included).
 *
 * @param fact - The synthetic fact.
 * @returns True for a subscription or listing INSERT.
 */
export function isIntegrationStatusBridgeSource(fact: IntegrationBackfillFact['fact']): boolean {
    return (
        fact.op === 'INSERT' &&
        (fact.tableName === 'subscription' || LISTING_VERTICALS[fact.tableName] !== undefined)
    );
}

/**
 * Builds the status bridges of a backfill chunk.
 *
 * Considers the subscription and listing INSERT facts among `facts` (the others are
 * ignored), read under the relay lock after the drain. An entity with no emitted
 * status gets no bridge: its creation (live, or the backfill's own) carries the current
 * status.
 *
 * @param input - `{ tx, facts }`: the chunk's transaction and the synthetic facts.
 * @returns One synthetic status-change fact per entity whose emitted status is stale.
 */
export async function buildIntegrationStatusBridges(input: {
    readonly tx: DrizzleClient;
    readonly facts: readonly IntegrationBackfillFact[];
}): Promise<readonly IntegrationBackfillFact[]> {
    const sources = input.facts.filter(({ fact }) => isIntegrationStatusBridgeSource(fact));
    const subscriptions = sources.filter(({ fact }) => fact.tableName === 'subscription');
    const listings = sources.filter(({ fact }) => fact.tableName !== 'subscription');
    const subscriptionStatuses = await lastSubscriptionStatuses({
        tx: input.tx,
        ids: subscriptions.map(({ fact }) => fact.rowId)
    });
    const listingStatuses = await lastListingStatuses({
        tx: input.tx,
        ids: [...new Set(listings.map(({ fact }) => fact.rowId))]
    });

    const bridges: IntegrationBackfillFact[] = [];
    for (const { fact, changedAt } of subscriptions) {
        const emitted = subscriptionStatuses.get(fact.rowId);
        const current = factString({ row: fact.new, column: 'status' });
        if (!emitted || !current || emitted === current) continue;
        bridges.push({
            fact: {
                ...fact,
                op: 'UPDATE',
                old: { ...fact.new, status: emitted },
                capturedAt: changedAt ?? fact.capturedAt
            },
            changedAt
        });
    }
    for (const { fact, changedAt } of listings) {
        const vertical = LISTING_VERTICALS[fact.tableName];
        const emitted = listingStatuses.get(`${vertical}:${fact.rowId}`);
        const current = currentListingStatus({ table: fact.tableName, row: fact.new });
        if (!emitted || !current || emitted === current) continue;
        const old =
            fact.tableName === 'partners'
                ? partnerRowWithStatus(fact.new, emitted)
                : { ...fact.new, publication_status: emitted };
        if (old === null) continue;
        bridges.push({
            fact: { ...fact, op: 'UPDATE', old, capturedAt: changedAt ?? fact.capturedAt },
            changedAt
        });
    }
    return bridges;
}
