import {
    NewsletterScheduleOptOutBodySchema,
    NewsletterScheduleOptOutResponseSchema,
    ServiceErrorCode
} from '@repo/schemas';
import { NewsletterScheduleOptOutService } from '@repo/service-core';
import type { Context } from 'hono';
import { env } from '../../../utils/env';
import { createErrorResponse, createResponse } from '../../../utils/response-helpers';

/** Confirm a template opt-out from a JSON body, never from a query parameter. */
export async function scheduleOptOutPostHandler(ctx: Context): Promise<Response> {
    const mediaType = ctx.req.header('content-type')?.split(';', 1)[0]?.trim().toLowerCase();
    const body = NewsletterScheduleOptOutBodySchema.safeParse(
        mediaType === 'application/json' ? await ctx.req.json().catch(() => undefined) : undefined
    );
    if (!body.success) {
        return createErrorResponse(
            {
                code: ServiceErrorCode.VALIDATION_ERROR,
                reason: 'NEWSLETTER_TOKEN_INVALID',
                message: 'A valid opt-out token is required'
            },
            ctx,
            400
        );
    }
    const result = await new NewsletterScheduleOptOutService({
        secret: env.HOSPEDA_NEWSLETTER_HMAC_SECRET,
        secretPrev: env.HOSPEDA_NEWSLETTER_HMAC_SECRET_PREV
    }).optOutByToken(body.data);
    if (result.error) {
        const statuses: Partial<Record<ServiceErrorCode, 400 | 401 | 404 | 503>> = {
            [ServiceErrorCode.VALIDATION_ERROR]: 400,
            [ServiceErrorCode.UNAUTHORIZED]: 401,
            [ServiceErrorCode.NOT_FOUND]: 404,
            [ServiceErrorCode.SERVICE_UNAVAILABLE]: 503
        };
        return createErrorResponse(result.error, ctx, statuses[result.error.code] ?? 500);
    }
    return createResponse(result.data, ctx, 200, NewsletterScheduleOptOutResponseSchema);
}
