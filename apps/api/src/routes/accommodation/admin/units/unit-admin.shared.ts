/**
 * What the unit routes of the team share (HOS-55, U13.1).
 *
 * @module routes/accommodation/admin/units/unit-admin.shared
 */
import { PermissionEnum } from '@repo/schemas';
import type { Context } from 'hono';
import { runListingContentCall } from '../../../../middlewares/listing-access';
import type { RunContentCall } from '../../protected/units/unit-routes.shared';

/**
 * What a write asks for besides the permission of its family. The listing-access chain asks for it
 * too, but after reading the listing: asked here, somebody without it gets the same 403 whether the
 * listing exists or not (AC-19.3).
 */
export const FOREIGN_EDIT = PermissionEnum.LISTING_FOREIGN_CONTENT_EDIT;

/** Edits the groups, the units and the common areas of any listing. */
export const EDIT_UNITS = [PermissionEnum.ACCOMMODATION_UPDATE_ANY, FOREIGN_EDIT];

/**
 * Runs the write of a route under the support authorization, which is what leaves its record with
 * the change. Wrap the call to the service and nothing else.
 *
 * @param ctx - The request, after its listing-access chain
 * @returns The runner of the call
 */
export const asSupport =
    (ctx: Context): RunContentCall =>
    (run) =>
        runListingContentCall({ ctx, run });
