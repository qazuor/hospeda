/**
 * The refusals of the hosted video moderation routes, shared by the three verticals (HOS-4143).
 *
 * @module utils/video-moderation-refusal
 */
import { MODERATION_ALREADY_RESOLVED_REASON, ServiceErrorCode } from '@repo/schemas';
import type { Context } from 'hono';
import { createErrorResponse } from './response-helpers';

/** A decision that was not applied, as the video asset models report it. */
export type VideoModerationRefusal =
    | { readonly kind: 'conflict'; readonly currentState: string }
    | { readonly kind: 'missing' };

/**
 * Answers a decision that was not applied: 409 `MODERATION_ALREADY_RESOLVED` with the state the
 * video is in now, or 404 when there is no live, processed video with that id on that listing.
 *
 * @param input.ctx - Request context.
 * @param input.refusal - Why the decision was not applied.
 * @returns The error response.
 */
export function videoModerationRefusalResponse({
    ctx,
    refusal
}: {
    readonly ctx: Context;
    readonly refusal: VideoModerationRefusal;
}): Response {
    return refusal.kind === 'missing'
        ? createErrorResponse(
              { code: ServiceErrorCode.NOT_FOUND, message: 'Video not found' },
              ctx,
              404
          )
        : createErrorResponse(
              {
                  code: ServiceErrorCode.ALREADY_EXISTS,
                  message: 'Moderation already resolved',
                  reason: MODERATION_ALREADY_RESOLVED_REASON,
                  details: { currentState: refusal.currentState }
              },
              ctx,
              409
          );
}
