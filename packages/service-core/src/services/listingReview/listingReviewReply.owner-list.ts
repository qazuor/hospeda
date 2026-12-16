import type { ListingOwnerReceivedReviewRow } from '@repo/db';
import type { Actor, ServiceContext, ServiceOutput } from '../../types';
import { ListingReviewReplyService } from './listingReviewReply.service';
import { receivedByOwnerInputSchema } from './listingReviewReply.shared';

/**
 * A {@link ListingReviewReplyService} that also lists the reviews received across ALL
 * of an owner's listings of the vertical (HOS-3050). Kept in its own module so the base
 * service stays under the file-size limit; the two verticals extend this class.
 */
export abstract class ListingReviewReplyOwnerListService extends ListingReviewReplyService {
    /**
     * Reviews received on ALL of the actor's own listings of this vertical, each
     * with the listing it is on and its live reply. Ownership is part of the query
     * (`owner_id = actor.id`), so an owner with no listing gets an empty page and a
     * foreign review can never appear.
     *
     * @param input.actor - The listings owner.
     * @param input.page - 1-based page.
     * @param input.pageSize - Page size.
     * @param input.unanswered - Keep only reviews with no live reply.
     * @param ctx - Optional service context for transaction propagation.
     */
    public async listReceivedByOwner(
        input: {
            readonly actor: Actor;
            readonly page?: number;
            readonly pageSize?: number;
            readonly unanswered?: boolean;
        },
        ctx?: ServiceContext
    ): Promise<ServiceOutput<{ items: ListingOwnerReceivedReviewRow[]; total: number }>> {
        return this.runWithLoggingAndValidation({
            methodName: 'listReceivedByOwner',
            input,
            schema: receivedByOwnerInputSchema,
            ctx,
            execute: async (validated, actor) =>
                this.model.findReceivedByOwner(
                    {
                        ownerId: actor.id,
                        unanswered: validated.unanswered,
                        page: validated.page,
                        pageSize: validated.pageSize
                    },
                    ctx?.tx
                )
        });
    }

    /**
     * Counts the reviews received on ALL of the actor's listings of this vertical that
     * have no live reply yet (HOS-3117). It reads the same query as
     * `listReceivedByOwner({ unanswered: true })` (one row, the total), so the number
     * can never drift from the panel's «Sin responder» filter.
     *
     * @param input.actor - The listings owner. Ownership is enforced in the SQL.
     * @param ctx - Optional service context for transaction propagation.
     * @returns The number of unanswered received reviews (0 when the actor owns none).
     */
    public async countUnansweredReceived(
        input: { readonly actor: Actor },
        ctx?: ServiceContext
    ): Promise<ServiceOutput<{ count: number }>> {
        const result = await this.listReceivedByOwner(
            { actor: input.actor, page: 1, pageSize: 1, unanswered: true },
            ctx
        );
        if (result.error) return { error: result.error };
        return { data: { count: result.data.total } };
    }
}
