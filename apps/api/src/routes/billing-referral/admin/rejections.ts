import {
    REFERRAL_ADMIN_REJECTIONS,
    type ReferralAdminRejection,
    ServiceErrorCode
} from '@repo/schemas';
import { ServiceError } from '@repo/service-core';
import type { Context } from 'hono';
import { createErrorResponse } from '../../../utils/response-helpers';

type RejectionAnswer = {
    readonly status: 403 | 404 | 409 | 422;
    readonly code: ServiceErrorCode;
};

const CONFLICT: RejectionAnswer = { status: 409, code: ServiceErrorCode.ALREADY_EXISTS };
const NOT_FOUND: RejectionAnswer = { status: 404, code: ServiceErrorCode.NOT_FOUND };

/** Every referral admin service rejection has an explicit HTTP contract. */
export const REFERRAL_ADMIN_REJECTION_ANSWERS: Readonly<
    Record<ReferralAdminRejection, RejectionAnswer>
> = {
    REFERRAL_ADMIN_FORBIDDEN: { status: 403, code: ServiceErrorCode.FORBIDDEN },
    REFERRAL_NOT_FOUND: NOT_FOUND,
    REFERRAL_REWARD_NOT_FOUND: NOT_FOUND,
    REFERRAL_NOT_VOIDABLE: CONFLICT,
    REFERRAL_REWARD_NOT_VOIDABLE: CONFLICT,
    REFERRAL_REWARD_IN_FLIGHT: CONFLICT,
    REFERRAL_PROGRAM_STALE: CONFLICT,
    INVALID_REFERRAL_PROGRAM_INPUT: { status: 422, code: ServiceErrorCode.VALIDATION_ERROR },
    REFERRAL_REWARD_NOT_STUCK: CONFLICT,
    REFERRAL_REWARD_RETRY_UNSAFE: CONFLICT,
    REFERRAL_REWARD_CLAIM_UNREADABLE: CONFLICT
};

/**
 * Translates a typed referral admin rejection into its HTTP answer. Anything else
 * is rethrown so the API error handler answers it.
 * @param input.error - The caught error.
 * @param input.ctx - The Hono context.
 */
export function answerReferralAdminRejection(input: {
    readonly error: unknown;
    readonly ctx: Context;
}) {
    const { error, ctx } = input;
    if (
        !(error instanceof ServiceError) ||
        !(REFERRAL_ADMIN_REJECTIONS as readonly string[]).includes(error.reason as string)
    ) {
        throw error;
    }
    const answer = REFERRAL_ADMIN_REJECTION_ANSWERS[error.reason as ReferralAdminRejection];
    return createErrorResponse(
        { code: answer.code, message: error.message, reason: error.reason },
        ctx,
        answer.status
    );
}
