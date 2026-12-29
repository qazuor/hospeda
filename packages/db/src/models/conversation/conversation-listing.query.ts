import {
    type ConversationVertical,
    ConversationVerticalSchema,
    conversationListingRef,
    PublicationStatusEnum
} from '@repo/schemas';
import { and, eq, inArray, isNull, ne, or, sql } from 'drizzle-orm';
import { getDb } from '../../client.ts';
import { accommodations } from '../../schemas/accommodation/accommodation.dbschema.ts';
import { conversations } from '../../schemas/conversation/conversations.dbschema.ts';
import { experiences } from '../../schemas/experience/experiences.dbschema.ts';
import { venues } from '../../schemas/venue/venue.dbschema.ts';
import type { DrizzleClient } from '../../types.ts';
import { AccommodationModel } from '../accommodation/accommodation.model.ts';
import { ExperienceModel } from '../experience/experience.model.ts';
import { VenueModel } from '../venue/venue.model.ts';

export const conversationListingColumns = {
    accommodation: conversations.accommodationId,
    venue: conversations.venueId,
    experience: conversations.experienceId
} as const;

const tables = { accommodation: accommodations, venue: venues, experience: experiences } as const;

/** Resolve the listing using its own table, including soft-deleted listings. */
export async function readConversationListing(
    fields: Parameters<typeof conversationListingRef>[0],
    tx?: DrizzleClient,
    accommodationModel?: Pick<AccommodationModel, 'findById'>
) {
    const ref = conversationListingRef(fields);
    if (!ref) return null;
    const models = {
        accommodation: () => accommodationModel ?? new AccommodationModel(),
        venue: () => new VenueModel(),
        experience: () => new ExperienceModel()
    };
    return models[ref.vertical]().findById(ref.id, tx);
}

/** Resolves names for one page with one query per represented vertical, including deleted listings. */
export async function readConversationListingNames({
    items,
    tx
}: {
    readonly items: readonly Parameters<typeof conversationListingRef>[0][];
    readonly tx?: DrizzleClient;
}): Promise<Map<string, { id: string; name: string; vertical: ConversationVertical }>> {
    const idsByVertical = new Map<ConversationVertical, Set<string>>();
    for (const item of items) {
        const ref = conversationListingRef(item);
        if (!ref) continue;
        const ids = idsByVertical.get(ref.vertical) ?? new Set<string>();
        ids.add(ref.id);
        idsByVertical.set(ref.vertical, ids);
    }

    const names = new Map<string, { id: string; name: string; vertical: ConversationVertical }>();
    if (idsByVertical.size === 0) return names;

    const db = tx ?? getDb();
    await Promise.all(
        [...idsByVertical].map(async ([vertical, ids]) => {
            const table = tables[vertical];
            const rows = await db
                .select({ id: table.id, name: table.name })
                .from(table)
                .where(inArray(table.id, [...ids]));
            for (const { id, name } of rows) names.set(`${vertical}:${id}`, { id, name, vertical });
        })
    );
    return names;
}

/** Build an SQL scope without materializing all listing IDs. */
export function conversationOwnerScope(input: {
    readonly db?: DrizzleClient;
    readonly ownerId: string;
    readonly includeDeleted?: boolean;
    readonly excludePurged?: boolean;
    readonly vertical?: ConversationVertical;
    readonly listingId?: string;
}) {
    const db = input.db ?? getDb();
    const verticals = input.vertical ? [input.vertical] : ConversationVerticalSchema.options;
    return (
        or(
            ...verticals.map((vertical) => {
                const table = tables[vertical];
                return inArray(
                    conversationListingColumns[vertical],
                    db
                        .select({ id: table.id })
                        .from(table)
                        .where(
                            and(
                                eq(table.ownerId, input.ownerId),
                                input.includeDeleted ? undefined : isNull(table.deletedAt),
                                input.excludePurged
                                    ? ne(table.publicationStatus, PublicationStatusEnum.PURGED)
                                    : undefined,
                                input.listingId ? eq(table.id, input.listingId) : undefined
                            )
                        )
                );
            })
        ) ?? sql`false`
    );
}

/** Look up an owned conversation without reading messages or mutating read receipts. */
export async function readOwnedListingConversation(input: {
    readonly conversationId: string;
    readonly ownerId: string;
    readonly includeDeleted?: boolean;
    readonly excludePurged?: boolean;
}) {
    const db = getDb();
    const [row] = await db
        .select()
        .from(conversations)
        .where(
            and(
                eq(conversations.id, input.conversationId),
                isNull(conversations.deletedAt),
                conversationOwnerScope({ ...input, db })
            )
        )
        .limit(1);
    return row ?? null;
}

/**
 * Ids of every listing the owner holds across the three inquiry verticals
 * (accommodation, venue, experience), soft-deleted listings included, for the
 * service-layer owner scope checks (`conversation.permissions.ts`).
 *
 * @param input.ownerId - The owner whose listings are read.
 * @param input.db - Optional client or transaction.
 * @returns The listing ids; empty when the owner holds nothing.
 */
export async function listOwnedConversationListingIds(input: {
    readonly ownerId: string;
    readonly db?: DrizzleClient;
}): Promise<string[]> {
    const db = input.db ?? getDb();
    const rows = await Promise.all(
        ConversationVerticalSchema.options.map((vertical) => {
            const table = tables[vertical];
            return db.select({ id: table.id }).from(table).where(eq(table.ownerId, input.ownerId));
        })
    );
    return rows.flat().map((row) => row.id);
}
