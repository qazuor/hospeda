/**
 * The answer of the admin user routes to a refusal that depends on WHO the target
 * is (HOS-2766 D-10, HOS-4437, HOS-4498, HOS-4501): one place, so the routes cannot drift.
 *
 * @module routes/user/admin/target-rule-response
 */

import { ServiceErrorCode } from '@repo/schemas';
import {
    ACCOUNT_CLOSED,
    CANNOT_BAN_LAST_SUPER_ADMIN,
    CANNOT_BAN_SELF,
    CANNOT_DELETE_LAST_SUPER_ADMIN,
    CANNOT_DELETE_SELF,
    SUBJECT_OUTRANKS_ACTOR,
    TARGET_REQUIRES_USER_BLOCK_PRIVILEGED
} from '@repo/service-core';
import type { Context } from 'hono';
import { createErrorResponse } from '../../../utils/response-helpers';

/** The business rules of step 6 of the error contract: 422 with their reason. */
const BUSINESS_RULE_REASONS: ReadonlySet<string> = new Set([
    CANNOT_BAN_SELF,
    CANNOT_BAN_LAST_SUPER_ADMIN,
    CANNOT_DELETE_SELF,
    CANNOT_DELETE_LAST_SUPER_ADMIN
]);

/**
 * Builds the response of a target rule, or `null` when the error is another one and
 * the caller has to throw it for the shared handler.
 *
 * @param input - `{ ctx, error }`, the service error of the outcome.
 * @returns 422 `VALIDATION_ERROR` for the business rules, 403 `FORBIDDEN` for the
 *   two halves of the privileged-target rule, 409 `ALREADY_EXISTS` for a closed account; all with
 *   `error.reason` and `error.details.reason`.
 */
export const createTargetRuleResponse = ({
    ctx,
    error
}: {
    readonly ctx: Context;
    readonly error: { readonly message: string; readonly reason?: string };
}) => {
    const { message, reason } = error;
    if (reason === TARGET_REQUIRES_USER_BLOCK_PRIVILEGED || reason === SUBJECT_OUTRANKS_ACTOR) {
        return createErrorResponse(
            { code: ServiceErrorCode.FORBIDDEN, message, details: { reason }, reason },
            ctx,
            403
        );
    }
    if (reason === ACCOUNT_CLOSED) {
        return createErrorResponse(
            { code: ServiceErrorCode.ALREADY_EXISTS, message, details: { reason }, reason },
            ctx,
            409
        );
    }
    if (reason !== undefined && BUSINESS_RULE_REASONS.has(reason)) {
        return createErrorResponse(
            { code: ServiceErrorCode.VALIDATION_ERROR, message, details: { reason }, reason },
            ctx,
            422
        );
    }
    return null;
};
