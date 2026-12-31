/**
 * DELETE /api/v1/protected/venues/:id/menu-file
 *
 * Removes the uploaded photo/PDF of the venue's menu (HOS-895).
 *
 * Deletes the ASSET as well as the columns, which is the point: forgetting the
 * URL and leaving the file in Cloudinary is exactly the orphan HOS-372 built
 * `venue_media` to stop, and `menu_file_public_id` exists so this route
 * has the handle it needs to do it properly.
 *
 * The provider deletion is best-effort and does NOT fail the request. If
 * Cloudinary is unreachable we still clear the columns: the owner asked for the
 * menu to stop being shown, and refusing them that because a third party is
 * down would be the wrong way round. The cost of the two failing together is a
 * single orphaned asset, which is recoverable; leaving a withdrawn menu on the
 * public page is not.
 *
 * Menu file deletion requires manage_venue_menu on the listing owner.
 *
 * @module routes/venue/protected/deleteMenuFile
 */

import { PermissionEnum, SuccessSchema, VerticalEnum } from '@repo/schemas';
import { deleteUnusedMediaFile, VenueService } from '@repo/service-core';
import type { Context } from 'hono';
import { z } from 'zod';

import { getMediaProvider } from '../../../services/media';
import { getActorFromContext } from '../../../utils/actor';
import { apiLogger } from '../../../utils/logger';
import { createErrorResponse } from '../../../utils/response-helpers';
import { createProtectedRoute } from '../../../utils/route-factory';

const venueService = new VenueService({ logger: apiLogger });

export const protectedDeleteVenueMenuFileRoute = createProtectedRoute({
    method: 'delete',
    actAs: 'ALLOW',
    path: '/{id}/menu-file',
    listingAccess: {
        vertical: VerticalEnum.VENUE,
        operation: 'EDIT',
        idParam: 'id',
        listingSection: { id: 'menu', intent: 'delete' }
    },
    summary: 'Remove the uploaded menu photo or PDF',
    description:
        'Clears the listing’s uploaded menu file and deletes the stored asset. Owner-only. The structured menu and the external link are untouched.',
    tags: ['Venue', 'Venue Menu'],
    requestParams: {
        id: z.string().uuid({ message: 'zodError.common.id.invalidUuid' })
    },
    responseSchema: SuccessSchema,
    handler: async (ctx: Context, params: Record<string, unknown>) => {
        const actor = getActorFromContext(ctx);
        const venueId = params.id as string;

        const listing = await venueService.getById(actor, venueId);
        const hasEditAll = actor.permissions?.includes(PermissionEnum.VENUE_EDIT_ALL);

        // 404, not 403 — a 403 would confirm the id exists (error contract).
        if (
            listing.error ||
            !listing.data ||
            (!hasEditAll && listing.data.ownerId !== actor.id) ||
            (!hasEditAll && !actor.permissions?.includes(PermissionEnum.VENUE_EDIT_OWN))
        ) {
            return createErrorResponse(
                { code: 'NOT_FOUND', message: 'Venue listing not found' },
                ctx,
                404
            );
        }

        const publicId = listing.data.menuFilePublicId;

        // TYPE-WORKAROUND: access protected `model` via cast to avoid `any`.
        const model = (
            venueService as unknown as {
                model: {
                    update: (
                        where: Record<string, unknown>,
                        data: Record<string, unknown>
                    ) => Promise<unknown>;
                };
            }
        ).model;

        await model.update(
            { id: venueId },
            {
                menuFileUrl: null,
                menuFilePublicId: null,
                menuFileKind: null,
                updatedById: actor.id
            }
        );

        // Best-effort, AFTER the columns are cleared. Ordered this way on
        // purpose: if the asset deletion throws, the menu is already withdrawn
        // from the listing, which is what the owner asked for. The cleared columns
        // no longer count as a use, so the asset stays only if something else shows it.
        if (publicId) {
            const provider = getMediaProvider();
            try {
                if (provider) await deleteUnusedMediaFile({ provider, publicId });
            } catch (error) {
                apiLogger.warn(
                    {
                        error: error instanceof Error ? error.message : String(error),
                        venueId,
                        publicId
                    },
                    'Menu file cleared from listing but the stored asset could not be deleted'
                );
            }
        }

        return { success: true } as const;
    }
});
