import type { Actor, ServiceOutput } from '../../../types';
import type { PendingSource } from '../pending-source';

/** What the reviews source needs from the review reply service. */
export interface UnansweredReviewsPort {
    countUnansweredReceived(input: {
        readonly actor: Actor;
    }): Promise<ServiceOutput<{ count: number }>>;
}

/**
 * Whether the user's effective set grants `respond_reviews`. Injected because
 * the effective set is read at the API layer; a failed read must answer `false`.
 */
export type CanRespondToReviews = (input: { readonly userId: string }) => Promise<boolean>;

/**
 * Received reviews the actor can still answer. Counts only when the actor owns
 * at least one accommodation (the count is scoped to their own listings, so
 * owning none yields 0) AND their effective set grants `respond_reviews`;
 * without the entitlement they cannot reply, so the item would only be noise.
 * The cheap count runs first, so the effective set is read only when there is
 * something to answer.
 *
 * @param input.reviews - Port over `AccommodationReviewReplyService.countUnansweredReceived`.
 * @param input.canRespondToReviews - The `respond_reviews` entitlement gate.
 */
export function createReviewsToAnswerSource(input: {
    readonly reviews: UnansweredReviewsPort;
    readonly canRespondToReviews: CanRespondToReviews;
}): PendingSource {
    return {
        kind: 'reviews_to_answer',
        href: '/mi-cuenta/resenas-recibidas?filtro=sin-responder',
        severity: 'info',
        appliesTo: ({ actor }) => Boolean(actor.id),
        count: async ({ actor }) => {
            const result = await input.reviews.countUnansweredReceived({ actor });
            if (result.error) throw new Error(result.error.message);
            const count = result.data?.count ?? 0;
            if (count === 0) return { count: 0 };
            const canRespond = await input.canRespondToReviews({ userId: actor.id });
            return { count: canRespond ? count : 0 };
        }
    };
}
