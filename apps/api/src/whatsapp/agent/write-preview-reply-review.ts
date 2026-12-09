/**
 * WhatsApp preview of `reply_review` (HOS-2926, spec §6.4, AC-17..AC-20).
 *
 * Three messages, like `reply_inquiry`: a frame that names the listing, the
 * reviewer's first name, the rating, the review date and a capped excerpt of
 * the review; then the owner's EXACT reply alone in its own message; then the
 * closing question that says the reply is public. Every third-party value in
 * the frame (listing name, reviewer, excerpt) goes through
 * `sanitizeDisplayText`, so a review cannot imitate the frame or the buttons.
 *
 * FAIL CLOSED: a step-1 answer without the listing name or the review date
 * cannot name its target, and the preview is refused (no pending action, no
 * buttons).
 *
 * @module whatsapp/agent/write-preview-reply-review
 */

import { z } from 'zod';
import { unexpectedToolFailure } from '../../mcp/tools/tool-errors';
import { apiLogger } from '../../utils/logger';
import { buildExactTextPreviewParts, WHATSAPP_COPY } from '../copy';
import {
    DISPLAY_NAME_MAX_LENGTH,
    DISPLAY_NOTE_MAX_LENGTH,
    firstNameOf,
    formatDisplayDateTime,
    sanitizeDisplayText
} from './display-text';
import type { PreviewBuilder, PreviewBuilderResult } from './write-preview-types';

/** What the builder reads from the step-1 answer of `reply_review`. */
const ReplyReviewStep1Schema = z.looseObject({
    accommodationName: z.string().nullish(),
    reviewerName: z.string().nullish(),
    reviewExcerpt: z.string().nullish(),
    rating: z.number().nullish(),
    reviewCreatedAt: z.string().nullish()
});

/** A preview that cannot name its target: logged, nothing is stored or sent. */
function refuse(input: {
    readonly toolName: string;
    readonly reason: string;
}): PreviewBuilderResult {
    apiLogger.error(
        { tool: input.toolName, reason: input.reason },
        'WhatsApp write preview cannot name its target; refusing it'
    );
    return { ok: false, failure: unexpectedToolFailure() };
}

/** `5` → `5 estrellas`, `4.5` → `4,5 estrellas`, `1` → `1 estrella`. */
function formatStars(rating: number): string {
    const value = Number.isInteger(rating) ? String(rating) : rating.toFixed(1).replace('.', ',');
    return `${value} ${rating === 1 ? 'estrella' : 'estrellas'}`;
}

/**
 * Builds the frame lines of a review reply preview (spec §6.4). Every value must
 * already be sanitized.
 *
 * @param input - Listing name, reviewer first name (`''` when unknown), rating
 *   (`null` when the review has none), review date and excerpt (`''` when the
 *   review has no text).
 * @returns The frame lines, in order.
 */
export function buildReplyReviewFrame(input: {
    readonly listingName: string;
    readonly reviewerFirstName: string;
    readonly rating: number | null;
    readonly reviewedAt: string;
    readonly excerpt: string;
}): readonly string[] {
    const who = input.reviewerFirstName
        ? `de ${input.reviewerFirstName}`
        : 'de un huésped sin nombre';
    const stars = input.rating === null ? '' : `, ${formatStars(input.rating)}`;
    const says = input.excerpt ? `: "${input.excerpt}"` : '';
    return [
        `Respuesta pública a una reseña de "${input.listingName}".`,
        `Reseña ${who}${stars}, del ${input.reviewedAt}${says}.`,
        'Se va a publicar en la página del alojamiento, donde la ve cualquiera.',
        'El mensaje que sigue es el texto exacto que se va a publicar:'
    ];
}

/** `reply_review`: frame, the exact reply alone, the public-reply question. */
export const buildReplyReview: PreviewBuilder = async (input) => {
    const parsed = ReplyReviewStep1Schema.safeParse(input.step1);
    const text = input.args.text;
    if (!parsed.success || typeof text !== 'string') {
        return refuse({ toolName: input.toolName, reason: 'no step-1 review data' });
    }
    const listingName = sanitizeDisplayText({
        text: parsed.data.accommodationName,
        maxLength: DISPLAY_NAME_MAX_LENGTH
    });
    if (listingName.length === 0) {
        return refuse({ toolName: input.toolName, reason: 'listing has no name' });
    }
    const reviewedAt = formatDisplayDateTime({ iso: parsed.data.reviewCreatedAt });
    if (reviewedAt === null) {
        return refuse({ toolName: input.toolName, reason: 'no review date' });
    }
    const rating = parsed.data.rating;
    return {
        ok: true,
        parts: buildExactTextPreviewParts({
            frameLines: buildReplyReviewFrame({
                listingName,
                reviewerFirstName: firstNameOf({ text: parsed.data.reviewerName }),
                rating: typeof rating === 'number' && Number.isFinite(rating) ? rating : null,
                reviewedAt,
                excerpt: sanitizeDisplayText({
                    text: parsed.data.reviewExcerpt,
                    maxLength: DISPLAY_NOTE_MAX_LENGTH
                })
            }),
            exactText: text,
            question: WHATSAPP_COPY.confirmReviewReplyQuestion
        })
    };
};
