/**
 * @file reply-review-refusals.ts
 * @description What `reply_review` (HOS-2926, spec §5.1) answers when it does
 * not publish, and where each refusal points the owner.
 *
 * - A missing, hidden (`PENDING`, `REJECTED`, archived, deleted) or foreign
 *   review, and a foreign or missing accommodation, are ONE uniform not-found
 *   (AC-3): same code, same message, and a link to the owner's list that names
 *   no id.
 * - `REVIEW_ALREADY_REPLIED` points to "Reseñas recibidas", where a reply is
 *   edited or deleted (D-1).
 * - `REPLY_NOT_SUPPORTED_FOR_VERTICAL` has no page: there is none (D-3).
 * - A missing `respond_reviews` or a lapsed coverage goes through the shared
 *   listing refusal link (plans, subscription).
 */

import { ServiceErrorCode, VerticalEnum } from '@repo/schemas';
import { entityNotFoundError } from '@repo/service-core';
import { listingRefusalLink } from '../listing/listing-refusal-actions';
import type { ToolErrorPayload, ToolHandlerResult, ToolRefusalLink } from '../tool-definition';

/** The review already carries a live reply. */
export const REVIEW_ALREADY_REPLIED_REASON = 'REVIEW_ALREADY_REPLIED';
/** The review's vertical has no owner reply. */
export const REPLY_NOT_SUPPORTED_FOR_VERTICAL_REASON = 'REPLY_NOT_SUPPORTED_FOR_VERTICAL';
/** The token is missing, expired, used or bound to something else. */
export const REPLY_REVIEW_CONFIRMATION_INVALID_REASON = 'CONFIRMATION_INVALID';
/** The token store is down: nothing is previewed nor published (fail closed). */
export const REPLY_REVIEW_CONFIRMATION_UNAVAILABLE_REASON = 'CONFIRMATION_UNAVAILABLE';

/** Spanish messages for the reasons `reply_review` can answer with. */
export const REPLY_REVIEW_REASON_MESSAGES: Readonly<Record<string, string>> = {
    [REVIEW_ALREADY_REPLIED_REASON]:
        'Esa reseña ya tiene respuesta. Para cambiarla o borrarla, usá el panel. No se publicó nada.',
    [REPLY_NOT_SUPPORTED_FOR_VERTICAL_REASON]:
        'Todavía no se pueden responder reseñas de locales ni de experiencias. Sólo se responden reseñas de alojamientos.',
    [REPLY_REVIEW_CONFIRMATION_INVALID_REASON]:
        'La confirmación no es válida: venció, ya se usó o el texto cambió. No se publicó nada. Volvé a llamar a reply_review SIN confirmationToken para generar una nueva vista previa y pedile al usuario que la confirme.',
    [REPLY_REVIEW_CONFIRMATION_UNAVAILABLE_REASON]:
        'El servicio no está disponible en este momento, probá más tarde. No se publicó nada.'
};

/**
 * The uniform not-found: a missing, hidden or foreign review and a foreign or
 * missing accommodation all look the same.
 *
 * @returns The error to answer with
 */
export function reviewNotFound(): ToolHandlerResult<never> {
    const error = entityNotFoundError({ entityName: 'review' });
    return { error: { code: error.code, message: error.message } };
}

/** @returns The refusal for a review that already has a live reply. */
export function reviewAlreadyReplied(): ToolHandlerResult<never> {
    return {
        error: {
            code: ServiceErrorCode.ALREADY_EXISTS,
            message: 'This review already has a reply',
            reason: REVIEW_ALREADY_REPLIED_REASON
        }
    };
}

/** @returns The refusal for a vertical whose reviews cannot be replied to. */
export function replyNotSupportedForVertical(): ToolHandlerResult<never> {
    return {
        error: {
            code: ServiceErrorCode.NOT_IMPLEMENTED,
            message: 'Reviews of this vertical cannot be replied to',
            reason: REPLY_NOT_SUPPORTED_FOR_VERTICAL_REASON
        }
    };
}

/** @returns The refusal for a token that cannot be used. Nothing was published. */
export function confirmationInvalid(): ToolHandlerResult<never> {
    return {
        error: {
            code: ServiceErrorCode.VALIDATION_ERROR,
            message: 'Confirmation token missing, expired, used or mismatched',
            reason: REPLY_REVIEW_CONFIRMATION_INVALID_REASON
        }
    };
}

/** @returns The refusal when the token store is down. Nothing was published. */
export function confirmationUnavailable(): ToolHandlerResult<never> {
    return {
        error: {
            code: ServiceErrorCode.SERVICE_UNAVAILABLE,
            message: 'Confirmation token store unavailable',
            reason: REPLY_REVIEW_CONFIRMATION_UNAVAILABLE_REASON
        }
    };
}

/**
 * Maps an error of the reply service to what the tool answers: NOT_FOUND to
 * the uniform not-found, ALREADY_EXISTS to `REVIEW_ALREADY_REPLIED`, anything
 * else unchanged.
 *
 * @param input.error - The service error
 * @returns The error to answer with
 */
export function fromReplyServiceError({
    error
}: {
    readonly error: ToolErrorPayload;
}): ToolHandlerResult<never> {
    if (error.code === ServiceErrorCode.NOT_FOUND || error.code === ServiceErrorCode.FORBIDDEN) {
        return reviewNotFound();
    }
    if (error.code === ServiceErrorCode.ALREADY_EXISTS) {
        return reviewAlreadyReplied();
    }
    return { error };
}

/**
 * Where a `reply_review` refusal points the owner.
 *
 * @param input.error - The refusal
 * @param input.vertical - The vertical of the review the call targeted
 * @returns The link, or `undefined` when no page helps
 */
export function replyReviewRefusalLink({
    error,
    vertical = VerticalEnum.ACCOMMODATION
}: {
    readonly error: ToolErrorPayload;
    readonly vertical?: VerticalEnum;
}): ToolRefusalLink | undefined {
    if (error.reason === REVIEW_ALREADY_REPLIED_REASON) {
        // The «Reseñas recibidas» page lists accommodation reviews only (HOS-3050
        // will generalise it), so it helps no venue or experience owner today.
        return vertical === VerticalEnum.ACCOMMODATION
            ? { destination: { kind: 'page', page: 'receivedReviews' } }
            : undefined;
    }
    if (
        error.reason === REPLY_NOT_SUPPORTED_FOR_VERTICAL_REASON ||
        error.reason === REPLY_REVIEW_CONFIRMATION_INVALID_REASON ||
        error.reason === REPLY_REVIEW_CONFIRMATION_UNAVAILABLE_REASON
    ) {
        return undefined;
    }
    return listingRefusalLink({
        error,
        ref: {
            vertical:
                vertical === VerticalEnum.VENUE || vertical === VerticalEnum.EXPERIENCE
                    ? vertical
                    : VerticalEnum.ACCOMMODATION
        }
    });
}
