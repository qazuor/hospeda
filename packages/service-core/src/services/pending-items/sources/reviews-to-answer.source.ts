import type { Actor, ServiceOutput } from '../../../types';
import type { PendingSource } from '../pending-source';

/** The verticals whose owners answer the reviews received on their listings. */
export type ReviewAnswerVertical = 'accommodation' | 'venue' | 'experience';

/** What the reviews source needs from one vertical's review reply service. */
export interface UnansweredReviewsPort {
    countUnansweredReceived(input: {
        readonly actor: Actor;
    }): Promise<ServiceOutput<{ count: number }>>;
}

/**
 * Whether the user's effective set of `vertical` grants `respond_reviews`. Injected
 * because the effective set is read at the API layer; a failed read must answer `false`.
 */
export type CanRespondToReviews = (input: {
    readonly userId: string;
    readonly vertical: ReviewAnswerVertical;
}) => Promise<boolean>;

/**
 * Where the item links to, per vertical: that vertical's received-reviews panel
 * opened on its «Sin responder» filter, which counts exactly what this source counts.
 */
const PANEL_HREF: Readonly<Record<ReviewAnswerVertical, string>> = {
    accommodation: '/mi-cuenta/resenas-recibidas?filtro=sin-responder',
    venue: '/mi-cuenta/comercio/venue/resenas?filtro=sin-responder',
    experience: '/mi-cuenta/comercio/experience/resenas?filtro=sin-responder'
};

/** Tiebreak order of the verticals when two owe the same number of answers. */
const VERTICAL_ORDER: readonly ReviewAnswerVertical[] = ['accommodation', 'venue', 'experience'];

/**
 * Received reviews the actor can still answer, across the three verticals
 * (HOS-3117). Each vertical counts the public reviews (APPROVED, ACTIVE, listing
 * neither deleted nor purged) of the actor's OWN listings with no live reply, the
 * same set its panel shows under «Sin responder». A vertical contributes only when
 * its effective set grants `respond_reviews`: a plan that cannot reply would only
 * see noise. The cheap counts run first, so an effective set is read only for a
 * vertical that has something to answer.
 *
 * The total is the sum of the verticals that can respond. The item links to the
 * panel of the vertical with the most answers owed (ties: accommodation, venue,
 * experience), so the link always lands on a non-empty list and the counter falls
 * as that backlog is cleared. There is no panel that spans verticals.
 *
 * @param input.reviews - One port per vertical over its `countUnansweredReceived`.
 * @param input.canRespondToReviews - The per-vertical `respond_reviews` gate.
 */
export function createReviewsToAnswerSource(input: {
    readonly reviews: Readonly<Record<ReviewAnswerVertical, UnansweredReviewsPort>>;
    readonly canRespondToReviews: CanRespondToReviews;
}): PendingSource {
    return {
        kind: 'reviews_to_answer',
        href: PANEL_HREF.accommodation,
        severity: 'info',
        appliesTo: ({ actor }) => Boolean(actor.id),
        count: async ({ actor }) => {
            const perVertical = await Promise.all(
                VERTICAL_ORDER.map(async (vertical) => {
                    const result = await input.reviews[vertical].countUnansweredReceived({ actor });
                    if (result.error) throw new Error(result.error.message);
                    const count = result.data?.count ?? 0;
                    if (count === 0) return { vertical, count: 0 };
                    const canRespond = await input.canRespondToReviews({
                        userId: actor.id,
                        vertical
                    });
                    return { vertical, count: canRespond ? count : 0 };
                })
            );
            const total = perVertical.reduce((sum, entry) => sum + entry.count, 0);
            if (total === 0) return { count: 0 };
            const busiest = perVertical.reduce((best, entry) =>
                entry.count > best.count ? entry : best
            );
            return { count: total, href: PANEL_HREF[busiest.vertical] };
        }
    };
}
