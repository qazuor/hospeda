/** What guests left in the listings of a merge (HOS-55 U13.10). Their rows are committed. */
import { createHash, randomBytes } from 'node:crypto';
import {
    accommodationReviewReplies,
    accommodationReviews,
    accommodations,
    asc,
    conversationAccessTokens,
    conversationNotificationSchedules,
    conversations,
    eq,
    inArray,
    messages,
    sql,
    users
} from '@repo/db';
import { PermissionEnum, PublicationStatusEnum } from '@repo/schemas';
import { expect } from 'vitest';
import {
    AccommodationConversionService,
    APPLY_CONVERSION_STEPS
} from '../../../src/services/accommodation-conversion';
import type { Actor } from '../../../src/types';
import { flagsOn, seedUser } from './accommodation-conversion.helpers';
import { type arrange, cleanConversions } from './apply-conversion.helpers';
import { getServiceTestDb } from './helpers';

export const at = (day: number, hour = 12) => new Date(Date.UTC(2026, 9, day, hour));

let guests: string[] = [];
let listings: string[] = [];

/** Deletes what the test committed. A listing cannot go while it has a conversation. */
export async function cleanGuests() {
    const db = getServiceTestDb();
    if (listings.length > 0) {
        await db.delete(conversations).where(inArray(conversations.accommodationId, listings));
    }
    await cleanConversions();
    if (guests.length > 0) await db.delete(users).where(inArray(users.id, guests));
    guests = [];
    listings = [];
}

/** So {@link cleanGuests} finds the conversations of these listings. */
export const track = (ids: readonly string[]) => listings.push(...ids);

export async function seedGuest(): Promise<string> {
    const id = crypto.randomUUID();
    await seedUser(getServiceTestDb(), id, 'Staff');
    guests.push(id);
    return id;
}

/** Whoever the routes write as. */
export const writer = (id: string): Actor => ({
    id,
    roles: [],
    permissions: [
        PermissionEnum.CONVERSATION_REPLY_ANY,
        PermissionEnum.CONVERSATION_REPLY_OWN,
        PermissionEnum.CONVERSATION_VIEW_OWN,
        PermissionEnum.CONVERSATION_VIEW_ANY,
        PermissionEnum.CONVERSATION_VIEW_ALL
    ]
});

const CATEGORIES = [
    'cleanliness',
    'hospitality',
    'services',
    'accuracy',
    'communication',
    'location'
];

/** A review with the same score in every category. */
export async function seedReview(
    values: Partial<typeof accommodationReviews.$inferInsert> & {
        readonly userId: string;
        readonly accommodationId: string;
    },
    replies: Partial<typeof accommodationReviewReplies.$inferInsert>[] = []
): Promise<string> {
    const db = getServiceTestDb();
    const id = values.id ?? crypto.randomUUID();
    const averageRating = values.averageRating ?? 4;
    await db.insert(accommodationReviews).values({
        rating: Object.fromEntries(CATEGORIES.map((name) => [name, averageRating])) as never,
        averageRating,
        title: 'Título',
        content: 'Contenido',
        ...values,
        id
    });
    if (replies.length > 0) {
        await db.insert(accommodationReviewReplies).values(
            replies.map((reply) => ({
                reviewId: id,
                authorUserId: values.userId,
                content: 'Gracias',
                ...reply
            }))
        );
    }
    return id;
}

export async function seedConversation(
    values: Partial<typeof conversations.$inferInsert> & { readonly accommodationId: string },
    texts: readonly {
        readonly from: 'GUEST' | 'OWNER' | 'SYSTEM';
        readonly at: Date;
        readonly body: string;
        readonly deletedAt?: Date;
    }[] = []
): Promise<string> {
    const db = getServiceTestDb();
    const id = values.id ?? crypto.randomUUID();
    const count = (side: string) => texts.filter(({ from }) => from === side).length;
    await db.insert(conversations).values({
        status: 'OPEN',
        guestMessageCount: count('GUEST'),
        ownerMessageCount: count('OWNER'),
        ...values,
        id
    });
    if (texts.length > 0) {
        await db.insert(messages).values(
            texts.map(({ from, at: createdAt, body, deletedAt }) => ({
                conversationId: id,
                senderType: from,
                body,
                createdAt,
                deletedAt
            }))
        );
    }
    return id;
}

/** A link a guest has in their mail. */
export async function seedLink(conversationId: string, revokedAt: Date | null = null) {
    const rawToken = randomBytes(16).toString('hex');
    await getServiceTestDb()
        .insert(conversationAccessTokens)
        .values({
            conversationId,
            tokenHash: createHash('sha256').update(rawToken).digest('hex'),
            expiresAt: new Date(Date.now() + 86_400_000),
            revokedAt
        });
    return rawToken;
}

export const seedNotice = (conversationId: string, side: 'GUEST' | 'OWNER', due: Date) =>
    getServiceTestDb()
        .insert(conversationNotificationSchedules)
        .values({
            conversationId,
            recipientSide: side,
            pendingNotificationAt: due,
            streakStartedAt: due
        })
        .returning({ id: conversationNotificationSchedules.id });

/** Every column of the reviews and conversations of these listings, as PostgreSQL writes them. */
export async function guestRows(ids: readonly string[]) {
    const db = getServiceTestDb();
    const list = sql.param([...ids]);
    const read = async (query: ReturnType<typeof sql>) =>
        (await db.execute(query)).rows.map((row) => (row as { row: Record<string, unknown> }).row);
    const ofConversation = (table: string) =>
        read(sql`SELECT to_jsonb(t) AS row FROM ${sql.identifier(table)} t
                 JOIN conversations c ON c.id = t.conversation_id
                 WHERE c.accommodation_id = ANY(${list}::uuid[]) ORDER BY t.id`);
    return {
        reviews: await read(sql`SELECT to_jsonb(t) AS row FROM accommodation_reviews t
                 WHERE t.accommodation_id = ANY(${list}::uuid[]) ORDER BY t.id`),
        replies: await read(sql`SELECT to_jsonb(t) AS row FROM accommodation_review_replies t
                 JOIN accommodation_reviews r ON r.id = t.review_id
                 WHERE r.accommodation_id = ANY(${list}::uuid[]) ORDER BY t.id`),
        conversations: await read(sql`SELECT to_jsonb(t) AS row FROM conversations t
                 WHERE t.accommodation_id = ANY(${list}::uuid[]) ORDER BY t.id`),
        messages: await ofConversation('messages'),
        tokens: await ofConversation('conversation_access_tokens'),
        notices: await ofConversation('conversation_notification_schedules')
    };
}

export const readConversationRow = async (id: string) => {
    const [row] = await getServiceTestDb()
        .select()
        .from(conversations)
        .where(eq(conversations.id, id));
    if (!row) throw new Error('The conversation does not exist');
    return row;
};

export const textsOf = async (conversationId: string) =>
    (
        await getServiceTestDb()
            .select({ body: messages.body })
            .from(messages)
            .where(eq(messages.conversationId, conversationId))
            .orderBy(asc(messages.createdAt), asc(messages.id))
    ).map(({ body }) => body);

export const statsOf = async (id: string) => {
    const [row] = await getServiceTestDb()
        .select({
            reviewsCount: accommodations.reviewsCount,
            averageRating: accommodations.averageRating
        })
        .from(accommodations)
        .where(eq(accommodations.id, id));
    return row;
};

/** What the owner is shown before accepting. */
export const previewOf = async ({
    admin: actor,
    conversionId
}: Pick<Awaited<ReturnType<typeof arrange>>, 'admin' | 'conversionId'>) =>
    (
        await new AccommodationConversionService({
            flags: flagsOn,
            readUnitLimit: async () => 5,
            readPhotoCaps: async () => ({ gallery: 15, unitGroup: 5 })
        }).preview({ actor, conversionId })
    ).preview;

/** Waits until a connection of this database waits for a lock. */
export const untilSomebodyWaits = () =>
    expect
        .poll(
            async () => {
                const { rows } = await getServiceTestDb().execute(
                    sql`SELECT count(DISTINCT pid)::int AS n FROM pg_stat_activity
                        WHERE datname = current_database() AND wait_event_type = 'Lock'`
                );
                return (rows[0] as { n: number }).n;
            },
            { timeout: 10_000 }
        )
        .toBe(1);

type Steps = typeof APPLY_CONVERSION_STEPS;

/** The steps of a merge, with something done before one of them. */
export const stepsWith = (
    name: Steps[number]['name'],
    before: (ctx: Parameters<Steps[number]['run']>[0]) => Promise<void>
): Steps =>
    APPLY_CONVERSION_STEPS.map((step) =>
        step.name === name
            ? {
                  name,
                  run: async (ctx) => {
                      await before(ctx);
                      return (await step.run(ctx)) as undefined;
                  }
              }
            : step
    );

/**
 * Publishes the listings of a merge that was accepted as drafts: a guest writes to nothing else.
 * The first step still sees them as they were accepted, so no publication service is needed.
 */
export async function publishFor(
    merge: Pick<Awaited<ReturnType<typeof arrange>>, 'targetId' | 'sourceIds'>,
    steps: Steps
): Promise<Steps> {
    const change = (
        db: Pick<ReturnType<typeof getServiceTestDb>, 'update'>,
        publicationStatus: PublicationStatusEnum
    ) =>
        db
            .update(accommodations)
            .set({ publicationStatus })
            .where(inArray(accommodations.id, [merge.targetId, ...merge.sourceIds]));
    await change(getServiceTestDb(), PublicationStatusEnum.PUBLISHED);
    return steps.map((step) =>
        step.name === 'check'
            ? {
                  name: step.name,
                  run: async (ctx) => {
                      await change(ctx.tx, PublicationStatusEnum.DRAFT);
                      const answer = (await step.run(ctx)) as 'FRESH';
                      await change(ctx.tx, PublicationStatusEnum.PUBLISHED);
                      return answer;
                  }
              }
            : step
    );
}

/** An error after a step leaves every row of the listings as it was. */
export async function expectNothingChanged(
    merge: Awaited<ReturnType<typeof arrange>>,
    failing: Steps[number]['name']
) {
    const ids = [merge.targetId, ...merge.sourceIds];
    const before = await guestRows(ids);
    const state = await merge.read();
    let changed: Awaited<ReturnType<typeof guestRows>> | undefined;
    await expect(
        merge.apply({
            steps: APPLY_CONVERSION_STEPS.map((step) =>
                step.name === failing
                    ? {
                          name: step.name,
                          run: async (ctx) => {
                              await step.run(ctx);
                              const { rows } = await ctx.tx.execute(sql`
                                  SELECT (SELECT count(*) FROM accommodation_reviews
                                          WHERE accommodation_id = ${merge.targetId})::int AS reviews,
                                         (SELECT count(*) FROM conversations
                                          WHERE accommodation_id = ${merge.targetId})::int AS inquiries`);
                              changed = rows[0] as never;
                              throw new Error(`Injected in ${failing}`);
                          }
                      }
                    : step
            )
        })
    ).rejects.toThrow(`Injected in ${failing}`);
    expect(await guestRows(ids)).toEqual(before);
    expect(await merge.read()).toEqual(state);
    return changed as unknown as { reviews: number; inquiries: number };
}
