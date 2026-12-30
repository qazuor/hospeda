/**
 * Follows and locks a conversation that a merge of listings may have moved (HOS-55, U13.10).
 *
 * When one person had an inquiry in several listings that became one, a single conversation stays
 * and the others are soft-deleted. Which one took their place is written in the `snapshot` of the
 * conversion, so a link that names an old one can still be opened.
 *
 * Lock order: the listing first, then conversations by `id`. A merge holds the listings before it
 * takes any conversation.
 */
import { and, asc, eq, isNull, sql } from 'drizzle-orm';
import { accommodations } from '../../schemas/accommodation/accommodation.dbschema.ts';
import type { SelectConversation } from '../../schemas/conversation/conversations.dbschema.ts';
import { conversations } from '../../schemas/conversation/conversations.dbschema.ts';
import type { DrizzleClient } from '../../types.ts';

/** A listing is merged very few times; this only stops a loop over damaged data. */
const MAX_MERGES = 10;

interface ById {
    readonly db: DrizzleClient;
    readonly id: string;
}

const read = async ({ db, id }: ById): Promise<SelectConversation | undefined> =>
    (await db.select().from(conversations).where(eq(conversations.id, id)).limit(1))[0];

/** The id of the conversation that took the messages of this one, or `null`. */
async function readNext({ db, id }: ById): Promise<string | null> {
    const { rows } = await db.execute(sql`
        SELECT moved ->> 'into' AS "into"
        FROM conversations old
        JOIN accommodation_conversion_source source
          ON source.accommodation_id = old.accommodation_id
        JOIN accommodation_conversion conversion
          ON conversion.id = source.conversion_id AND conversion.status = 'APPLIED'
        CROSS JOIN LATERAL jsonb_array_elements(
            coalesce(conversion.snapshot -> 'moved' -> 'conversations', '[]'::jsonb)
        ) AS moved
        WHERE old.id = ${id}
          AND moved ->> 'id' = ${id}
          AND moved ->> 'into' <> ${id}
        LIMIT 1`);
    const into = (rows[0] as { into?: unknown } | undefined)?.into;
    return typeof into === 'string' ? into : null;
}

/**
 * The live conversation that took the messages of a deleted one in a merge of listings.
 *
 * @param input.id - The deleted conversation
 * @returns The live one, or `null` when nothing took its place
 */
export async function findMergedConversation({ db, id }: ById): Promise<SelectConversation | null> {
    let next = await readNext({ db, id });
    for (let step = 0; next && step < MAX_MERGES; step++) {
        const row = await read({ db, id: next });
        if (row && !row.deletedAt) return row;
        next = row ? await readNext({ db, id: next }) : null;
    }
    return null;
}

/**
 * Takes a conversation, or the one that took its place, until the transaction ends. If a merge has
 * it, this waits and then answers with what the merge left.
 *
 * @returns The live row as it is now, or `null` when it was deleted and nothing took its place
 */
export async function lockCurrentConversation({
    db,
    id
}: ById): Promise<SelectConversation | null> {
    let next: string | null = id;
    for (let step = 0; next && step < MAX_MERGES; step++) {
        const [row]: SelectConversation[] = await db
            .select()
            .from(conversations)
            .where(eq(conversations.id, next))
            .for('update');
        if (!row) return null;
        if (!row.deletedAt) return row;
        next = await readNext({ db, id: next });
    }
    return null;
}

/**
 * Keeps a listing from being merged until the transaction ends, and waits for a merge that has it.
 *
 * `FOR KEY SHARE` only conflicts with `FOR UPDATE`, which a merge takes, and with deleting the row
 * or changing its key. It does NOT stop an ordinary soft delete, nor any other update of the
 * listing: one of those can still commit before the caller does, and leave a new inquiry in a
 * deleted listing. It does not stop other inquiries either.
 *
 * @returns Whether the listing was deleted when the lock was given
 */
export async function lockListingOfConversation({
    db,
    accommodationId
}: {
    readonly db: DrizzleClient;
    readonly accommodationId: string;
}): Promise<{ readonly isDeleted: boolean }> {
    const [row] = await db
        .select({ deletedAt: accommodations.deletedAt })
        .from(accommodations)
        .where(eq(accommodations.id, accommodationId))
        .for('key share');
    return { isDeleted: !row || row.deletedAt !== null };
}

/** The live, verified conversation of the same email in the same listing. */
async function findVerifiedSibling({
    db,
    row
}: {
    readonly db: DrizzleClient;
    readonly row: SelectConversation;
}): Promise<SelectConversation | null> {
    if (!row.anonymousEmail || !row.accommodationId) return null;
    const [sibling] = await db
        .select()
        .from(conversations)
        .where(
            and(
                eq(conversations.accommodationId, row.accommodationId),
                eq(conversations.anonymousEmail, row.anonymousEmail),
                eq(conversations.anonymousEmailVerified, true),
                isNull(conversations.deletedAt)
            )
        )
        .limit(1);
    return sibling ?? null;
}

/**
 * Where a verification link that was already used leads, when its conversation is no longer there:
 * the one a merge left, or the one of the same email that received its message.
 *
 * One that was deleted without being verified leads nowhere.
 */
export async function findVerifiedSuccessor({ db, id }: ById): Promise<SelectConversation | null> {
    const merged = await findMergedConversation({ db, id });
    if (merged) return merged;
    const row = await read({ db, id });
    return row?.deletedAt && row.anonymousEmailVerified ? findVerifiedSibling({ db, row }) : null;
}

/**
 * Takes what the verification of an email needs: the listing, and every conversation of that email
 * in it. A merge may have left two there, and only one of them can be verified.
 *
 * @returns `sibling`: the verified one that has to receive the message, or `null`
 */
export async function lockForVerification({
    db,
    id
}: ById): Promise<{ readonly sibling: SelectConversation | null }> {
    let listingId: string | null = null;
    // A merge that had the listing moved the conversation while this waited: take the new one too.
    for (let step = 0; step < MAX_MERGES; step++) {
        const row = await read({ db, id });
        if (!row) return { sibling: null };
        if (row.deletedAt) return { sibling: await findVerifiedSuccessor({ db, id }) };
        const { accommodationId, anonymousEmail } = row;
        if (!accommodationId || !anonymousEmail) return { sibling: null };
        if (accommodationId === listingId) {
            const rows = await db
                .select()
                .from(conversations)
                .where(
                    and(
                        eq(conversations.accommodationId, accommodationId),
                        eq(conversations.anonymousEmail, anonymousEmail),
                        isNull(conversations.deletedAt)
                    )
                )
                .orderBy(asc(conversations.id))
                .for('update');
            const sibling = rows.find((other) => other.id !== id && other.anonymousEmailVerified);
            // The same link opened twice at once: the other one delivered the message.
            if (!rows.some((other) => other.id === id)) continue;
            return { sibling: sibling ?? null };
        }
        listingId = accommodationId;
        await lockListingOfConversation({ db, accommodationId });
    }
    return { sibling: null };
}
