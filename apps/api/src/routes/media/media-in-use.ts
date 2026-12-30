/**
 * The single answer the media delete routes give when the file they were asked to
 * delete is still shown by some row. The file is kept.
 */

import type { Context } from 'hono';
import { createErrorResponse } from '../../utils/response-helpers';

/** The public `error.reason` of the refusal. */
export const MEDIA_IN_USE_REASON = 'MEDIA_IN_USE';

/**
 * Builds the 409 a media delete route answers when the file is still in use.
 *
 * @param params - Parameters object.
 * @param params.ctx - The Hono request context.
 * @returns The JSON 409 response. It never says where the file is used.
 */
export const mediaInUseResponse = ({ ctx }: { readonly ctx: Context }): Response =>
    createErrorResponse(
        {
            code: 'CONFLICT',
            message: 'This file is still in use. Remove the photo that shows it first.',
            reason: MEDIA_IN_USE_REASON
        },
        ctx,
        409
    );
