/**
 * GET /api/v1/protected/venues/:id/birthday-benefit (HOS-2278)
 *
 * The venue's single birthday benefit ("Festejá tu cumple acá"), as its owner
 * reads it. `benefit` is `null` while the venue never configured one.
 *
 * ## Gating
 *
 * `READ_OWN` with the `read` intent of the `birthday` section: NO entitlement key.
 * An owner whose plan lapsed still sees what they configured (the position
 * `getReservationSettings.ts` takes); only writing it is a paid capability. A
 * venue that is not the caller's answers 404. There is no standalone PUBLIC read:
 * the public venue payload carries `birthdayBenefit`.
 *
 * @module routes/venue/protected/getBirthdayBenefit
 */

import { VenueBirthdayBenefitOwnerOutputSchema, VerticalEnum } from '@repo/schemas';
import { VenueBirthdayBenefitService } from '@repo/service-core';
import type { Context } from 'hono';
import { z } from 'zod';
import { unwrapReservationResult } from '../../../lib/venue-reservation-http';
import { getActorFromContext } from '../../../utils/actor';
import { createProtectedRoute } from '../../../utils/route-factory';

let serviceInstance: VenueBirthdayBenefitService | undefined;

/**
 * The benefit service, built on first use. Not at import time: this module is
 * reached through the venue route aggregator by every venue test, and building the
 * service constructs its models.
 */
export function birthdayBenefitService(): VenueBirthdayBenefitService {
    serviceInstance ??= new VenueBirthdayBenefitService();
    return serviceInstance;
}

/** The catalog section every birthday benefit route declares. */
export const BIRTHDAY_SECTION_ID = 'birthday';

/** Reads the benefit. Exported standalone so the route test can call it directly. */
export async function handleGetBirthdayBenefit(ctx: Context, params: Record<string, unknown>) {
    return unwrapReservationResult({
        result: await birthdayBenefitService().getForOwner({
            actor: getActorFromContext(ctx),
            venueId: params.id as string
        })
    });
}

/** GET /{id}/birthday-benefit */
export const protectedGetVenueBirthdayBenefitRoute = createProtectedRoute({
    method: 'get',
    emailUnverifiedOperation: 'READ_OWN',
    path: '/{id}/birthday-benefit',
    summary: 'Read the birthday benefit of a venue listing',
    description:
        'Returns the venue’s single birthday benefit, or null while it never configured one. Owner-only. Not gated on venue_group_reservations: an owner whose plan lapsed still sees what they configured.',
    listingAccess: {
        vertical: VerticalEnum.VENUE,
        operation: 'READ_OWN',
        idParam: 'id',
        listingSection: { id: BIRTHDAY_SECTION_ID, intent: 'read' }
    },
    tags: ['Venue', 'Venue Birthday Benefit'],
    protectedTag: false,
    requestParams: { id: z.string().uuid({ message: 'zodError.common.id.invalidUuid' }) },
    responseSchema: VenueBirthdayBenefitOwnerOutputSchema,
    handler: async (ctx: Context, params: Record<string, unknown>) =>
        handleGetBirthdayBenefit(ctx, params),
    options: { customRateLimit: { requests: 60, windowMs: 60_000 } }
});
