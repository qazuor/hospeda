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

/**
 * Reads the confirmation out of a successful create response.
 *
 * @param input.response - The `fetch` response of the create call (already `ok`).
 * @returns The confirmation; a body that is not JSON reads as the cautious `pending`.
 */
export async function readReviewConfirmation({
    response
}: {
    readonly response: Response;
}): Promise<ReviewConfirmation> {
    try {
        const body = (await response.json()) as { data?: unknown };
        return resolveReviewConfirmation({ data: body?.data });
    } catch {
        return 'pending';
    }
}

/** The three texts a venue review form shows after a successful submit. */
export interface ReviewConfirmationText {
    readonly title: string;
    readonly banner: string;
    readonly notice: string;
}

/**
 * The venue form texts for a confirmation, with their Spanish fallbacks.
 *
 * @param input.confirmation - `published` or `pending`.
 * @param input.t - The translate function (key, fallback).
 */
export function getReviewConfirmationText({
    confirmation,
    t
}: {
    readonly confirmation: ReviewConfirmation;
    readonly t: (key: string, fallback?: string) => string;
}): ReviewConfirmationText {
    return confirmation === 'published'
        ? {
              title: t('review.venueSidebar.publishedTitle', 'Reseña publicada'),
              banner: t(
                  'review.venueSidebar.publishedBanner',
                  'Tu reseña ya está publicada. ¡Gracias por tu opinión!'
              ),
              notice: t(
                  'review.form.venue.publishedNotice',
                  'Tu reseña ya está publicada y visible en la ficha.'
              )
          }
        : {
              title: t('review.venueSidebar.pendingTitle', 'Reseña en revisión'),
              banner: t(
                  'review.venueSidebar.pendingBanner',
                  'Tu reseña fue enviada y se publicará cuando nuestro equipo la apruebe.'
              ),
              notice: t(
                  'review.form.venue.pendingNotice',
                  'Tu reseña está pendiente de aprobación y será visible cuando sea revisada.'
              )
          };
}
