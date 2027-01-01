import { type DrizzleClient, HostTradeReviewModel } from '@repo/db';
import type { EntityRef, HostTradeReview, HostTradeReviewReply } from '@repo/schemas';
import { resolveEntityRefs } from '../entity-ref/resolve-entity-refs';

const personOf = (id: string) => ({ type: 'user' as const, id });
const providerOf = (id: string) => ({ type: 'hostTrade' as const, id });

/** Who a moderated text is about and who wrote it. */
export interface HostTradeModerationNames {
    readonly provider: EntityRef;
    readonly author: EntityRef;
}

/** The review a reply answers, as its moderator reads it. */
export type AnsweredHostTradeReview = Pick<
    HostTradeReview,
    'overallRating' | 'content' | 'createdAt' | 'deletedAt'
> & { readonly author: EntityRef };

/**
 * Names the provider and the author of a page of host-trade reviews (HOS-4586): one query for
 * providers and one for people, whatever the number of rows. A failed query rejects.
 *
 * INTERNAL: it returns names and emails and checks no permission. Call it with the rows of a list
 * that already did.
 *
 * @param input.items - The reviews of the page.
 * @param input.tx - Optional transaction client.
 * @returns The same rows, in order, with `provider` and `author`.
 */
export async function nameHostTradeReviews<
    T extends Pick<HostTradeReview, 'hostTradeId' | 'hostUserId'>
>({
    items,
    tx
}: {
    readonly items: readonly T[];
    readonly tx?: DrizzleClient;
}): Promise<(T & HostTradeModerationNames)[]> {
    const { refFor } = await resolveEntityRefs({
        refs: items.flatMap((row) => [providerOf(row.hostTradeId), personOf(row.hostUserId)]),
        tx
    });
    return items.map((row) => ({
        ...row,
        provider: refFor(providerOf(row.hostTradeId)),
        author: refFor(personOf(row.hostUserId))
    }));
}

/**
 * Names the provider and the author of a page of provider replies and adds the review each one
 * answers (HOS-4586): one query for the reviews, one for providers and one for people, whatever
 * the number of rows. A withdrawn review is included, with its `deletedAt`. A failed query rejects.
 *
 * INTERNAL: it returns names and emails and checks no permission. Call it with the rows of a list
 * that already did.
 *
 * @param input.items - The replies of the page.
 * @param input.tx - Optional transaction client.
 * @returns The same rows, in order, with `provider`, `author` and `review`.
 */
export async function nameHostTradeReplies<
    T extends Pick<HostTradeReviewReply, 'reviewId' | 'authorUserId'>
>({
    items,
    tx
}: {
    readonly items: readonly T[];
    readonly tx?: DrizzleClient;
}): Promise<(T & HostTradeModerationNames & { readonly review: AnsweredHostTradeReview })[]> {
    const reviews = new Map(
        (
            await new HostTradeReviewModel().findByIds(
                items.map((row) => row.reviewId),
                tx
            )
        ).map((review) => [review.id, review])
    );
    const answered = items.map((row) => {
        const review = reviews.get(row.reviewId);
        // The foreign key removes the reply with its review, so only a concurrent purge gets here.
        if (!review) throw new Error('The review of a host-trade reply no longer exists');
        return { row, review };
    });
    const { refFor } = await resolveEntityRefs({
        refs: answered.flatMap(({ row, review }) => [
            providerOf(review.hostTradeId),
            personOf(review.hostUserId),
            personOf(row.authorUserId)
        ]),
        tx
    });
    return answered.map(({ row, review }) => ({
        ...row,
        provider: refFor(providerOf(review.hostTradeId)),
        author: refFor(personOf(row.authorUserId)),
        review: {
            overallRating: review.overallRating,
            content: review.content,
            createdAt: review.createdAt,
            deletedAt: review.deletedAt,
            author: refFor(personOf(review.hostUserId))
        }
    }));
}
