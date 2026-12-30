/**
 * The reviews of the origins of a merge (HOS-55, U13.10). A person has one review per listing, so
 * when two of their listings become one the most recent stays and the others go with an origin.
 *
 * @module services/accommodation-conversion/steps/move-reviews
 */
import { accommodationReviews, type DrizzleClient, desc, eq, inArray, sql } from '@repo/db';
import { AccommodationReviewService } from '../../accommodationReview/accommodationReview.service';
import { type ApplyConversionContext, checkedConversion } from '../apply-conversion-types';
import type { ConversionSource } from '../conversion-source-reader';

/** One review and the listing it goes to. */
export interface MovedReview {
    readonly id: string;
    readonly listingId: string;
    readonly into: string;
}

/** The review a person keeps, and the one that leaves its place to it. */
interface ReviewMove {
    readonly winner: MovedReview;
    /** The one the listing that stays had, deleted or not. It goes where the winner was. */
    readonly displaced: (MovedReview & { readonly isDeleted: boolean }) | null;
}

interface ReviewPlan {
    readonly moves: readonly ReviewMove[];
    /** How many are one more of the same person: what the preview tells. */
    readonly repeated: number;
}

/**
 * Decides which review each person keeps: the most recent that was not deleted and, for two of the
 * same instant, the one with the greater id. It only reads.
 */
async function planReviews({
    tx,
    source: { targetId, listings }
}: {
    readonly tx: DrizzleClient;
    readonly source: ConversionSource;
}): Promise<ReviewPlan> {
    const rows = await tx
        .select({
            id: accommodationReviews.id,
            listingId: accommodationReviews.accommodationId,
            userId: accommodationReviews.userId,
            deletedAt: accommodationReviews.deletedAt
        })
        .from(accommodationReviews)
        .where(
            inArray(
                accommodationReviews.accommodationId,
                listings.map(({ id }) => id)
            )
        )
        // PostgreSQL compares the microseconds a `Date` loses.
        .orderBy(desc(accommodationReviews.createdAt), desc(accommodationReviews.id));
    const live = rows.filter(({ deletedAt }) => deletedAt === null);
    const authors = new Set<string>();
    const winners = live.filter(({ userId }) => !authors.has(userId) && authors.add(userId));
    return {
        repeated: live.length - winners.length,
        moves: winners
            .filter(({ listingId }) => listingId !== targetId)
            .map(({ id, listingId, userId }) => {
                const own = rows.find((row) => row.userId === userId && row.listingId === targetId);
                return {
                    winner: { id, listingId, into: targetId },
                    displaced: own
                        ? {
                              id: own.id,
                              listingId: targetId,
                              into: listingId,
                              isDeleted: own.deletedAt !== null
                          }
                        : null
                };
            })
    };
}

/**
 * Which reviews a merge moves, and where. For the copy that is stored before anything changes.
 *
 * @param input.tx - The transaction, with the reviews locked
 * @param input.source - The listings
 */
export async function readMovedReviews(input: {
    readonly tx: DrizzleClient;
    readonly source: ConversionSource;
}): Promise<readonly MovedReview[]> {
    return (await planReviews(input)).moves.flatMap(({ winner, displaced }) =>
        displaced
            ? [winner, { id: displaced.id, listingId: displaced.listingId, into: displaced.into }]
            : [winner]
    );
}

const place = (tx: DrizzleClient, { id, into }: MovedReview) =>
    tx
        .update(accommodationReviews)
        .set({ accommodationId: into })
        .where(eq(accommodationReviews.id, id));

/**
 * Exchanges two reviews of one person. The index that allows one per listing also counts the
 * deleted ones and is checked row by row, so one of the two has to leave the table for a moment.
 *
 * It comes back with its replies exactly as it was. The rows travel as JSON written by PostgreSQL,
 * so every column is kept, also one added later, and the instants keep their microseconds.
 */
async function exchange(
    tx: DrizzleClient,
    { winner, displaced }: { readonly winner: MovedReview; readonly displaced: MovedReview }
): Promise<void> {
    const { rows } = await tx.execute(sql`
        SELECT to_jsonb(review)::text AS review,
               (SELECT coalesce(jsonb_agg(to_jsonb(reply)), '[]'::jsonb)::text
                FROM accommodation_review_replies reply
                WHERE reply.review_id = review.id) AS replies
        FROM accommodation_reviews review
        WHERE review.id = ${displaced.id}`);
    const copy = rows[0] as { review: string; replies: string } | undefined;
    if (!copy) throw new Error('A review changed while its row was locked');
    // Its replies go with it.
    await tx.delete(accommodationReviews).where(eq(accommodationReviews.id, displaced.id));
    await place(tx, winner);
    await tx.execute(sql`
        INSERT INTO accommodation_reviews
        SELECT * FROM jsonb_populate_record(
            NULL::accommodation_reviews,
            ${copy.review}::jsonb || jsonb_build_object('accommodation_id', ${displaced.into}::text)
        )`);
    await tx.execute(sql`
        INSERT INTO accommodation_review_replies
        SELECT * FROM jsonb_populate_recordset(
            NULL::accommodation_review_replies,
            ${copy.replies}::jsonb
        )`);
}

/**
 * Passes the reviews of the origins to the listing that stays, one per person, and works out the
 * averages again. The moderation of a review does not change.
 *
 * @param ctx - The context of the application
 */
export async function moveReviews(ctx: ApplyConversionContext): Promise<void> {
    const { tx, conversion, counts } = ctx;
    if (conversion.kind !== 'MERGE') return;
    const { source } = checkedConversion(ctx);
    const { moves, repeated } = await planReviews({ tx, source });
    for (const { winner, displaced } of moves) {
        if (displaced) await exchange(tx, { winner, displaced });
        else await place(tx, winner);
    }
    counts.reviews = moves.length;
    counts.repeatedReviews = repeated;
    counts.returnedReviews = moves.filter(
        ({ displaced }) => displaced && !displaced.isDeleted
    ).length;
    if (moves.length === 0) return;
    const reviews = new AccommodationReviewService({});
    const changed = new Set([source.targetId, ...moves.map(({ winner }) => winner.listingId)]);
    for (const listingId of [...changed].sort()) {
        await reviews.recalculateStats(listingId, { tx, hookState: {} });
    }
}
