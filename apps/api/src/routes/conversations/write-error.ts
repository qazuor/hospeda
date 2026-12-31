import { ServiceErrorCode } from '@repo/schemas';
import type { Context } from 'hono';
import { createErrorResponse } from '../../utils/response-helpers';
import { GENERIC_SERVER_ERROR_MESSAGE } from '../../utils/server-error-masking';

/** Formats archive/delete failures without forwarding database diagnostics to clients. */
export function conversationWriteError(
    error: { readonly code: string; readonly message: string },
    context: Context
) {
    switch (error.code) {
        case ServiceErrorCode.NOT_FOUND:
            return createErrorResponse(error, context, 404);
        case ServiceErrorCode.VALIDATION_ERROR:
            return createErrorResponse(error, context, 400);
        case ServiceErrorCode.FORBIDDEN:
            return createErrorResponse(error, context, 403);
        // It got other messages in the meantime: the same request can be sent again.
        case ServiceErrorCode.STALE_VERSION:
            return createErrorResponse(error, context, 409);
        default:
            return createErrorResponse(
                { code: ServiceErrorCode.INTERNAL_ERROR, message: GENERIC_SERVER_ERROR_MESSAGE },
                context,
                500
            );
    }
}
