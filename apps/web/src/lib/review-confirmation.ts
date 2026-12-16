/**
 * @file review-confirmation.ts
 * @description What a venue or experience review form tells the author after a successful
 * submit (HOS-3116). Since the reviews follow the accommodation rule, the API publishes a
 * review at creation (`APPROVED`) and only holds it (`PENDING`) when the content filter
 * flags it, so the confirmation must follow the state the API PERSISTED, never assume one.
 *
 * Pure: no React, no fetch.
 */

/** The two confirmations a submitted review can show. */
export type ReviewConfirmation = 'published' | 'pending';

/**
 * Derives the confirmation from the create response body.
 *
 * @param input.data - The `data` of the API response (the persisted review), or anything
 *   else when the shape is unknown.
 * @returns `published` only when the API says `APPROVED`. Anything else (`PENDING`, a
 *   missing or unknown state) reads as `pending`: never promise visibility the API did
 *   not confirm.
 */
export function resolveReviewConfirmation({
    data
}: {
    readonly data: unknown;
}): ReviewConfirmation {
    const state =
        typeof data === 'object' && data !== null
            ? (data as { moderationState?: unknown }).moderationState
            : undefined;
    return state === 'APPROVED' ? 'published' : 'pending';
}
