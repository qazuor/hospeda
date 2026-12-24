/**
 * DELETE /api/v1/protected/venues/:id/birthday-benefit (HOS-2278)
 *
 * Switches the venue's birthday benefit off (`isActive: false`); the row is kept
 * so the owner can switch it on again. Reservations already made keep their
 * snapshot. A venue with no benefit answers 404.
 *
 * ## Gating
 *
 * `EDIT` with the `write` intent of the `birthday` section: a plan without
 * `venue_group_reservations` answers 403 `ENTITLEMENT_REQUIRED` (the public stops
 * advertising the benefit on its own when the plan lapses). A venue that is not
 * the caller's answers 404.
 *
 * @module routes/venue/protected/deleteBirthdayBenefit
 */

import { VenueBirthdayBenefitOwnerOutputSchema, VerticalEnum } from '@repo/schemas';
import type { Context } from 'hono';
import { z } from 'zod';
import { unwrapReservationResult } from '../../../lib/venue-reservation-http';
import { getActorFromContext } from '../../../utils/actor';
import { createProtectedRoute } from '../../../utils/route-factory';
import { isOwnerGroupEntitled } from '../../../utils/venue-group-entitlement';
import { BIRTHDAY_SECTION_ID, birthdayBenefitService } from './getBirthdayBenefit';

/** Deactivates the benefit. Exported standalone so the route test can call it directly. */
export async function handleDeleteBirthdayBenefit(ctx: Context, params: Record<string, unknown>) {
    return unwrapReservationResult({
        result: await birthdayBenefitService().deactivate({
            actor: getActorFromContext(ctx),
            venueId: params.id as string,
            isOwnerEntitled: isOwnerGroupEntitled
        })
    });
}

/** DELETE /{id}/birthday-benefit */
export const protectedDeleteVenueBirthdayBenefitRoute = createProtectedRoute({
    method: 'delete',
    actAs: 'ALLOW',
    path: '/{id}/birthday-benefit',
    summary: 'Switch off the birthday benefit of a venue listing',
    description:
        'Marks the venue’s birthday benefit inactive; it can be switched on again with PUT. Owner-only. Requires the venue_group_reservations entitlement (403 ENTITLEMENT_REQUIRED). A venue with no benefit answers 404.',
    listingAccess: {
        vertical: VerticalEnum.VENUE,
        operation: 'EDIT',
        idParam: 'id',
        listingSection: { id: BIRTHDAY_SECTION_ID, intent: 'write' }
    },
    tags: ['Venue', 'Venue Birthday Benefit'],
    protectedTag: false,
    requestParams: { id: z.string().uuid({ message: 'zodError.common.id.invalidUuid' }) },
    responseSchema: VenueBirthdayBenefitOwnerOutputSchema,
    handler: async (ctx: Context, params: Record<string, unknown>) =>
        handleDeleteBirthdayBenefit(ctx, params),
    options: { customRateLimit: { requests: 30, windowMs: 60_000 } }
});
