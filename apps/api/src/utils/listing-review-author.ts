import { userModel } from '@repo/db';

/** Populates the existing admin response name without exposing the related user row. */
export async function withListingReviewAuthors<
    T extends { readonly userId: string | null; readonly reviewerName?: string | null }
>(reviews: readonly T[]) {
    const ids = [...new Set(reviews.flatMap(({ userId }) => (userId ? [userId] : [])))];
    const users = ids.length > 0 ? await userModel.findByIds(ids) : [];
    const names = new Map(users.map(({ id, displayName }) => [id, displayName]));
    return reviews.map((review) => ({
        ...review,
        reviewerName: (review.userId ? names.get(review.userId) : undefined) ?? review.reviewerName
    }));
}
