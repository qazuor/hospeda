/**
 * POST /api/v1/protected/venues/:id/media/featured
 * Register an already-uploaded URL as the venue listing's COVER (HOS-803).
 *
 * ## Why this exists next to `POST /:id/media`
 *
 * Setting a cover used to be two requests against that endpoint: register an
 * ordinary gallery row, then promote it via `PUT /:id/media/:mediaId/featured`.
 * The first runs the gallery cap, and that cap counts the gallery ALONE — a
 * cover is not a gallery item (HOS-791). So a listing whose gallery sat at the
 * cap was refused at step 1 and never reached step 2: the one action exempt
 * from the quota was the only one its owner could not perform.
 *
 * ## Why a separate route rather than a flag on the existing one
 *
 * So the different quota rules are visible in the route list instead of hidden
 * behind a request field — and so they cannot be claimed by the caller. A
 * "treat this upload as the cover" flag on the gallery endpoint would be
 * unverifiable: nothing obliges a client to send the promotion it promises, so
 * a caller setting it on every upload would have no cap at all. Here the
 * service creates the row already featured, in one transaction, and
 * `uq_venue_media_single_featured` permits exactly one per listing.
 *
 * Step 7 still asks for `requested: 1` on the listing's photo key (HOS-2495):
 * a cover never counts toward the cap, but adding one needs a cap of at least 1.
 *
 * No gallery slot is spent: the replaced cover is DELETED
 * (soft-deleted) in the same transaction, so one row enters the featured slot
 * and one leaves the table and the visible gallery never moves.
 *
 * The replaced photo is NOT kept. It does not fall back into the gallery; it
 * disappears from the listing. Its stored file is deliberately left in place, so
 * the deletion is reversible at the row level, but callers must not present the
 * old cover as still available.
 *
 * Gated on VENUE_EDIT_OWN (listing owner) or VENUE_EDIT_ALL (staff) — enforced inside `addVenueFeaturedMedia` via `checkVenueCanEditMedia`.
 */

import {
    type VenueFeaturedMediaAddInput,
    VenueFeaturedMediaAddOutputSchema,
    type VenueMediaAddPayload,
    VenueMediaAddPayloadSchema,
    VerticalEnum
} from '@repo/schemas';
import { addVenueFeaturedMedia, ServiceError, VenueService } from '@repo/service-core';
import type { Context } from 'hono';
import { z } from 'zod';

import { getActorFromContext } from '../../../utils/actor';
import { listingCoverPhotoLimit } from '../../../utils/listing-access/photo-limit';
import { apiLogger } from '../../../utils/logger';
import { resolveOwnedUploadMedia } from '../../../utils/media/owned-upload-media';
import { createProtectedRoute } from '../../../utils/route-factory';

const venueService = new VenueService({ logger: apiLogger });

/**
 * Route handler — registers an uploaded photo as the listing's cover.
 *
 * TYPE-WORKAROUND: accesses the internal `model` field from the service
 * instance to pass to the standalone media helper without requiring a public
 * accessor. Mirrors the sibling media routes.
 */
export const protectedAddVenueFeaturedMediaRoute = createProtectedRoute({
    method: 'post',
    actAs: 'ALLOW',
    path: '/{id}/media/featured',
    summary: 'Upload the venue listing cover image',
    description:
        'Registers an already-uploaded URL as the venue listing cover. The row is created ' +
        'already featured and the photo it replaces is DELETED in the same transaction ' +
        '— soft-deleted, so it disappears from the listing while its stored file ' +
        'is kept. Unlike POST /:id/media this does not ' +
        'consume a gallery slot, because the cover is not a gallery item ' +
        '(HOS-791). Requires VENUE_EDIT_OWN (listing owner) or VENUE_EDIT_ALL (staff).',
    listingAccess: {
        vertical: VerticalEnum.VENUE,
        operation: 'EDIT',
        idParam: 'id',
        limit: listingCoverPhotoLimit({ vertical: VerticalEnum.VENUE })
    },
    tags: ['Venue', 'Venue Media'],
    protectedTag: false,
    requestParams: {
        id: z.string().uuid({ message: 'zodError.common.id.invalidUuid' })
    },
    // The SAME payload the gallery endpoint accepts. A cover differs in what the
    // server does with it, not in what the caller sends — which is why neither
    // `isFeatured` nor the cap is reachable from this body.
    requestBody: VenueMediaAddPayloadSchema,
    responseSchema: VenueFeaturedMediaAddOutputSchema,
    handler: async (
        ctx: Context,
        params: Record<string, unknown>,
        body: Record<string, unknown>
    ) => {
        const actor = getActorFromContext(ctx);

        // ── Owner media guard (HOS-2597) ─────────────────────────────────────
        // Same contract as POST /:id/media: only a URL our own upload endpoint
        // produced is accepted, the caller's `moderationState` is stripped and
        // `publicId` is filled from the URL. A foreign URL is a 400 thrown
        // here, after listing access — a non-owner still gets 404/403 first.
        const media = resolveOwnedUploadMedia({
            entityType: 'venue',
            entityId: params.id as string,
            media: body as VenueMediaAddPayload
        });

        const input: VenueFeaturedMediaAddInput = {
            venueId: params.id as string,
            media
        };

        // TYPE-WORKAROUND: access protected `model` via cast to avoid `any`
        const model = (
            venueService as unknown as {
                model: Parameters<typeof addVenueFeaturedMedia>[0];
            }
        ).model;
        const result = await addVenueFeaturedMedia(model, actor, input);

        if (result.error) {
            throw new ServiceError(result.error.code, result.error.message);
        }

        return result.data;
    }
});
