/**
 * @file listing-review-errors.ts
 * @description How the venue and experience review write routes answer a failed
 * service call (HOS-3255).
 */

import { REVIEW_DIMENSION_REASONS, ServiceErrorCode } from '@repo/schemas';
import { ServiceError } from '@repo/service-core';
import type { Context } from 'hono';
import { createErrorResponse } from './response-helpers';

/** The fields of a service error these routes forward. */
interface ReviewWriteError {
    readonly code: ServiceErrorCode;
    readonly message: string;
    readonly details?: unknown;
    readonly reason?: string;
}

const DIMENSION_REASONS: readonly string[] = Object.values(REVIEW_DIMENSION_REASONS);

/**
 * A dimension rejection carries client-facing `details` (`rating.<id>`), so it
 * goes out through the standard envelope with them. Every other error is thrown
 * and keeps the regular status mapping and detail hiding.
 *
 * @param input.ctx - Hono context.
 * @param input.error - The service error.
 * @returns The 400 response of a dimension rejection.
 * @throws {ServiceError} For any other error.
 */
export function respondToReviewWriteError(input: {
    readonly ctx: Context;
    readonly error: ReviewWriteError;
}): Response {
    const { ctx, error } = input;
    if (
        error.code === ServiceErrorCode.VALIDATION_ERROR &&
        error.reason !== undefined &&
        DIMENSION_REASONS.includes(error.reason) &&
        error.details !== undefined
    ) {
        return createErrorResponse(
            {
                code: error.code,
                message: error.message,
                details: error.details,
                reason: error.reason
            },
            ctx,
            400
        );
    }
    throw new ServiceError(error.code, error.message, error.details, error.reason);
}
