import { type IntegrationEventModel, integrationEventModel } from '@repo/db';
import type { IntegrationFeedQuery, IntegrationFeedResponse } from '@repo/schemas';
import { toIntegrationEventEnvelope } from './integration-event-envelope';

/** Input of {@link readIntegrationFeed}. */
export interface ReadIntegrationFeedInput {
    /** The client's subscribed types: the feed never serves another type. */
    readonly eventTypes: readonly string[];
    /** The parsed `after` / `limit` query. */
    readonly query: IntegrationFeedQuery;
    readonly eventModel?: IntegrationEventModel;
}

/**
 * Reads one page of the machine feed (HOS-2780 spec 7.9, contract v1 "Feed (pull)"):
 * non-quarantined events of the client's subscribed types with `seq > after`,
 * ascending. One extra row is read to know `hasMore` without a count. `nextAfter` is
 * the last `seq` served, or `after` itself on an empty page, so a client can always
 * send it back as is.
 *
 * Because `seq` is assigned after commit under the relay lock (D-1), a reader that
 * resumes from `nextAfter` never skips an event that commits later.
 *
 * @param input - The subscribed types, the query and an optional model.
 * @returns The page.
 */
export async function readIntegrationFeed(
    input: ReadIntegrationFeedInput
): Promise<IntegrationFeedResponse> {
    const rows = await (input.eventModel ?? integrationEventModel).listFeedPage({
        eventTypes: input.eventTypes,
        afterSeq: input.query.after,
        limit: input.query.limit + 1
    });
    const page = rows.slice(0, input.query.limit);
    const last = page.at(-1);
    return {
        events: page.map((event) => toIntegrationEventEnvelope({ event })),
        nextAfter: last ? Number(last.seq) : input.query.after,
        hasMore: rows.length > input.query.limit
    };
}
