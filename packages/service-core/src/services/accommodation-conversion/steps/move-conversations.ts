/**
 * The inquiries of the origins of a merge (HOS-55, U13.10). The person who wrote to two of the
 * listings that become one is left with a single conversation, with every message in order.
 *
 * Nothing is deleted: the conversation without messages stays, marked as deleted, and the links
 * that opened it open the one that took them. Nobody is written to.
 *
 * @module services/accommodation-conversion/steps/move-conversations
 */
import {
    and,
    asc,
    conversationAccessTokens,
    conversationNotificationSchedules,
    conversations,
    type DrizzleClient,
    eq,
    inArray,
    isNull,
    messages,
    sql
} from '@repo/db';
import {
    type ApplyConversionContext,
    type CheckedConversion,
    checkedConversion
} from '../apply-conversion-types';
import {
    type ConversationGroup,
    joinedConversationValues,
    planConversationMerge
} from '../conversation-merge-plan';

/**
 * Leaves one pending notice per side, the one that was to be sent first, and passes it to the
 * conversation that stays. The others are cancelled: the database admits one of each.
 */
async function joinSchedules(
    { tx, clock }: ApplyConversionContext,
    { survivor, merged }: ConversationGroup
): Promise<void> {
    const pending = await tx
        .select({
            id: conversationNotificationSchedules.id,
            conversationId: conversationNotificationSchedules.conversationId,
            side: conversationNotificationSchedules.recipientSide
        })
        .from(conversationNotificationSchedules)
        .where(
            and(
                inArray(
                    conversationNotificationSchedules.conversationId,
                    [survivor, ...merged].map(({ id }) => id)
                ),
                isNull(conversationNotificationSchedules.cancelledAt)
            )
        )
        .orderBy(
            asc(conversationNotificationSchedules.pendingNotificationAt),
            asc(conversationNotificationSchedules.id)
        );
    const kept = pending.filter(
        ({ side }, index) => pending.findIndex((other) => other.side === side) === index
    );
    for (const { id } of pending.filter((schedule) => !kept.includes(schedule))) {
        await tx
            .update(conversationNotificationSchedules)
            .set({ cancelledAt: clock.now() })
            .where(eq(conversationNotificationSchedules.id, id));
    }
    for (const { id } of kept.filter(({ conversationId }) => conversationId !== survivor.id)) {
        await tx
            .update(conversationNotificationSchedules)
            .set({ conversationId: survivor.id })
            .where(eq(conversationNotificationSchedules.id, id));
    }
}

/** Counts a conversation again from its messages. One that never had any keeps what it says. */
const countedFromMessages = (conversationId: string) => {
    const of = (what: 'count(*)::int' | 'min(created_at)' | 'max(created_at)', side?: string) =>
        sql`(SELECT ${sql.raw(what)} FROM messages
             WHERE conversation_id = ${conversationId} AND deleted_at IS NULL
             ${side ? sql`AND sender_type::text = ${side}` : sql``})`;
    return {
        guestMessageCount: of('count(*)::int', 'GUEST'),
        ownerMessageCount: of('count(*)::int', 'OWNER'),
        firstGuestMessageAt: of('min(created_at)', 'GUEST'),
        firstOwnerReplyAt: of('min(created_at)', 'OWNER'),
        lastGuestMessageAt: of('max(created_at)', 'GUEST'),
        lastOwnerMessageAt: of('max(created_at)', 'OWNER'),
        lastActivityAt: sql`coalesce(${of('max(created_at)')}, ${conversations.lastActivityAt})`
    };
};

/** Passes the messages, the links and the notices of some conversations to the one that stays. */
async function join(ctx: ApplyConversionContext, group: ConversationGroup): Promise<void> {
    const { tx, actor, clock } = ctx;
    const { survivor } = group;
    const ids = group.merged.map(({ id }) => id);
    // First of all: the database admits one live conversation per person and listing.
    await tx
        .update(conversations)
        .set({ deletedAt: clock.now(), deletedById: actor.id })
        .where(inArray(conversations.id, ids));
    await tx
        .update(messages)
        .set({ conversationId: survivor.id })
        .where(inArray(messages.conversationId, ids));
    await tx
        .update(conversationAccessTokens)
        .set({ conversationId: survivor.id })
        .where(inArray(conversationAccessTokens.conversationId, ids));
    await joinSchedules(ctx, group);
}

/**
 * Passes the inquiries of the origins to the listing that stays, one per person.
 *
 * @param ctx - The context of the application
 */
export async function moveConversations(ctx: ApplyConversionContext): Promise<void> {
    const { tx, conversion, counts } = ctx;
    if (conversion.kind !== 'MERGE') return;
    const checked = checkedConversion(ctx);
    const { targetId } = checked.source;
    const { unverified, groups } = await planConversationMerge({ tx, checked });
    if (unverified.length > 0) {
        await tx
            .update(conversations)
            // Only the listing: the link that was sent is tied to the rest of the row.
            .set({ accommodationId: targetId })
            .where(
                inArray(
                    conversations.id,
                    unverified.map(({ id }) => id)
                )
            );
    }
    for (const group of groups) {
        if (group.merged.length > 0) await join(ctx, group);
        await tx
            .update(conversations)
            .set({
                ...joinedConversationValues({ group, checked }),
                ...(group.merged.length > 0 && countedFromMessages(group.survivor.id))
            })
            .where(eq(conversations.id, group.survivor.id));
    }
    // The number the preview shows: the ones the origins had.
    counts.conversations =
        unverified.length +
        groups
            .flatMap(({ survivor, merged }) => [survivor, ...merged])
            .filter(({ accommodationId }) => accommodationId !== targetId).length;
    counts.mergedConversations = groups.reduce((total, { merged }) => total + merged.length, 0);
}

/**
 * What the stored copy says of an inquiry. The contact of the guest (name, email, phone) is left
 * out on purpose: it is personal data, and the copy outlives the inquiry. Its texts and links are
 * not there either, only their ids. So the copy cannot undo the contact a joined inquiry took from
 * another one; the row that was emptied still has its own.
 */
export interface MovedConversation {
    readonly id: string;
    readonly listingId: string | null;
    /** The one that has its messages now. It is itself when it only changed listing. */
    readonly into: string;
    readonly messageIds: readonly string[];
    readonly tokenIds: readonly string[];
    readonly before: Record<string, unknown>;
}

/**
 * Which inquiries a merge moves, and where, with the state they had. For the copy that is stored
 * before anything changes; `into` is also what opens the links to a conversation that was joined.
 *
 * @param input.tx - The transaction, with the inquiries locked
 * @param input.checked - The listings and the plan
 */
export async function readMovedConversations({
    tx,
    checked
}: {
    readonly tx: DrizzleClient;
    readonly checked: CheckedConversion;
}): Promise<readonly MovedConversation[]> {
    const { unverified, groups } = await planConversationMerge({ tx, checked });
    const moved = [
        ...unverified.map((row) => ({ row, into: row.id })),
        ...groups.flatMap(({ survivor, merged }) =>
            [survivor, ...merged].map((row) => ({ row, into: survivor.id }))
        )
    ];
    const ids = moved.map(({ row }) => row.id);
    if (ids.length === 0) return [];
    const texts = await tx
        .select({ id: messages.id, of: messages.conversationId })
        .from(messages)
        .where(inArray(messages.conversationId, ids))
        .orderBy(asc(messages.id));
    const tokens = await tx
        .select({ id: conversationAccessTokens.id, of: conversationAccessTokens.conversationId })
        .from(conversationAccessTokens)
        .where(inArray(conversationAccessTokens.conversationId, ids))
        .orderBy(asc(conversationAccessTokens.id));
    const idsOf = (rows: readonly { readonly id: string; readonly of: string }[], id: string) =>
        rows.filter((row) => row.of === id).map((row) => row.id);
    return moved.map(({ row, into }) => ({
        id: row.id,
        listingId: row.accommodationId,
        into,
        messageIds: idsOf(texts, row.id),
        tokenIds: idsOf(tokens, row.id),
        before: {
            status: row.status,
            userId: row.userId,
            closedAt: row.closedAt,
            blockedAt: row.blockedAt,
            blockReason: row.blockReason,
            checkIn: row.checkIn,
            checkOut: row.checkOut,
            guests: row.guests,
            archivedByGuest: row.archivedByGuest,
            archivedByOwner: row.archivedByOwner,
            lastReadAtByGuest: row.lastReadAtByGuest,
            lastReadAtByOwner: row.lastReadAtByOwner,
            requestedUnits: row.requestedUnits
        }
    }));
}
