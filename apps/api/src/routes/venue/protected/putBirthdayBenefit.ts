/**
 * PUT /api/v1/protected/venues/:id/birthday-benefit (HOS-2278)
 *
 * Creates or replaces the venue's single birthday benefit: a title and a
 * description (each language up to 300 characters), an optional minimum party
 * size (2 to 50), whether the venue asks for ID at the door, the weekdays it is
 * valid and whether it is active.
 *
 * ## Gating
 *
 * `EDIT` with the `write` intent of the `birthday` section: the section's own
 * entitlement key (`venue_group_reservations`) is required, so a plan without it
 * answers 403 `ENTITLEMENT_REQUIRED`. The service asks the same question again
 * through `isOwnerEntitled` (defense in depth). A venue that is not the caller's
 * answers 404.
 *
 * @module routes/venue/protected/putBirthdayBenefit
 */

import {
    VenueBirthdayBenefitBodySchema,
    VenueBirthdayBenefitOwnerOutputSchema,
    VerticalEnum
} from '@repo/schemas';
import type { Context } from 'hono';
import { z } from 'zod';
import { unwrapReservationResult } from '../../../lib/venue-reservation-http';
import { getActorFromContext } from '../../../utils/actor';
import { createProtectedRoute } from '../../../utils/route-factory';
import { isOwnerGroupEntitled } from '../../../utils/venue-group-entitlement';
import { BIRTHDAY_SECTION_ID, birthdayBenefitService } from './getBirthdayBenefit';

/** Writes the benefit. Exported standalone so the route test can call it directly. */
export async function handlePutBirthdayBenefit(
    ctx: Context,
    params: Record<string, unknown>,
    body: Record<string, unknown>
) {
    return unwrapReservationResult({
        result: await birthdayBenefitService().upsert({
            actor: getActorFromContext(ctx),
            venueId: params.id as string,
            input: body,
            isOwnerEntitled: isOwnerGroupEntitled
        })
    });
}

/** PUT /{id}/birthday-benefit */
export const protectedPutVenueBirthdayBenefitRoute = createProtectedRoute({
    method: 'put',
    actAs: 'ALLOW',
    path: '/{id}/birthday-benefit',
    summary: 'Set the birthday benefit of a venue listing',
    description:
        'Creates or replaces the venue’s single birthday benefit. Owner-only. Requires the venue_group_reservations entitlement: a plan without it answers 403 ENTITLEMENT_REQUIRED. Editing it never changes the snapshot of reservations already made.',
    listingAccess: {
        vertical: VerticalEnum.VENUE,
        operation: 'EDIT',
        idParam: 'id',
        listingSection: { id: BIRTHDAY_SECTION_ID, intent: 'write' }
    },
    tags: ['Venue', 'Venue Birthday Benefit'],
    protectedTag: false,
    requestParams: { id: z.string().uuid({ message: 'zodError.common.id.invalidUuid' }) },
    requestBody: VenueBirthdayBenefitBodySchema,
    responseSchema: VenueBirthdayBenefitOwnerOutputSchema,
    handler: async (ctx: Context, params: Record<string, unknown>, body: Record<string, unknown>) =>
        handlePutBirthdayBenefit(ctx, params, body),
    options: { customRateLimit: { requests: 30, windowMs: 60_000 } }
});
