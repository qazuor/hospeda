/**
 * Protected owner-operational PATCH endpoint for experience listings (T-020)
 * Applies a partial operational update (schedule, contact, media, etc.) to a listing.
 *
 * ## Enforcement contract
 *
 * - Validates the payload through ExperienceOwnerUpdateInputSchema. Since
 *   HOS-166 D-1, `name`, `description`, and `destinationId` are
 *   owner-editable identity fields (SPEC-239 decision #5 reversed — see the
 *   schema's docstring). Only `slug` (never owner-editable directly; it now
 *   auto-follows draft renames server-side, HOS-784 stage 1)
 *   plus the control fields (`lifecycleState`, `visibility`,
 *   `moderationState`, `isFeatured`, `ownerId`) are ABSENT from the schema,
 *   so any forged keys for those are silently stripped by Zod.
 * - ExperienceService.updateOwn() enforces ownership (non-owner → NOT_FOUND) and
 *   per-section VENUE_/EXPERIENCE_EDIT_OWN permission checks.
 * Owner updates use the effective edit_experience_info capability.
 */

import { experienceModel } from '@repo/db';
import {
    EntitlementKeyEnum,
    type ExperienceOwnerUpdateInput,
    ExperienceOwnerUpdateInputSchema,
    ExperienceProtectedSchema,
    VerticalEnum
} from '@repo/schemas';
import { ExperienceService } from '@repo/service-core';
// Same module instance `utils/response-helpers` compares against. The root
// import resolves to a SECOND copy under this workspace's resolver and
// `instanceof` then fails, so every ServiceError thrown here would be answered
// as a 500 — see `brochure.ts`. HOS-1049 hit exactly that on the new field
// gate; the pre-existing NOT_FOUND re-throw below was silently affected too.
import { ServiceError } from '@repo/service-core/types';
import type { Context } from 'hono';
import { z } from 'zod';
import { notifyRedundantAddons } from '../../../services/billing-addon/redundant-addons-notice';
import { getActorFromContext } from '../../../utils/actor';
import {
    experienceOwnerEditSections,
    experienceOwnerEditSectionTraits
} from '../../../utils/listing-access/owner-edit-listing-access';
import { enforceUserGate } from '../../../utils/listing-access/user-gate';
import { apiLogger } from '../../../utils/logger';
import { createProtectedRoute } from '../../../utils/route-factory';

const experienceService = new ExperienceService({ logger: apiLogger });

/**
 * PATCH /api/v1/protected/experiences/:id
 * Owner operational update — Protected endpoint.
 *
 * Only operational sections are accepted (openingHours, contactInfo,
 * socialNetworks, media, isPriceOnRequest, richDescription,
 * amenityIds, featureIds, the meetingPoint trio, and the practical ficha
 * fields durationMinutes / whatToBring / requirements, plus `policies`, which
 * holds cancellation and private groups since HOS-2060). The service enforces
 * ownership and per-section
 * permission gates internally.
 *
 * The accepted set is `ExperienceOwnerUpdateInputSchema` itself, so a new
 * ficha field reaches this route with no edit here — and a field MISSING from
 * that schema is stripped in silence while the PATCH still answers 200. None
 * of the ficha fields needs a separate capability; section traits are resolved
 * through the listing access catalog.
 */
export const protectedPatchExperienceRoute = createProtectedRoute({
    method: 'patch',
    actAs: 'ALLOW',
    path: '/{id}',
    listingAccess: {
        vertical: VerticalEnum.EXPERIENCE,
        operation: 'EDIT',
        idParam: 'id',
        // Shared with the `update_listing_basic` MCP tool (HOS-2184).
        listingSection: experienceOwnerEditSections,
        sectionTraits: experienceOwnerEditSectionTraits
    },
    summary: 'Update experience listing (owner)',
    description:
        'Partially updates operational fields of an experience listing. Requires ownership.',
    tags: ['Experience'],
    requestParams: {
        id: z.string().uuid({ message: 'zodError.common.id.invalidUuid' })
    },
    requestBody: ExperienceOwnerUpdateInputSchema,
    responseSchema: ExperienceProtectedSchema,
    handler: async (
        ctx: Context,
        params: Record<string, unknown>,
        body: Record<string, unknown>
    ) => {
        const actor = getActorFromContext(ctx);
        // HOS-1040: turning reservations ON needs the departures capability; an
        // already-on flag resent after a downgrade, and turning it off, do not.
        if (body.acceptsReservations === true) {
            const listing = await experienceModel.findOne({
                id: params.id as string,
                ownerId: actor.id,
                deletedAt: null
            });
            if (listing && !listing.acceptsReservations) {
                await enforceUserGate({
                    userId: actor.id,
                    vertical: VerticalEnum.EXPERIENCE,
                    keys: [EntitlementKeyEnum.MANAGE_EXPERIENCE_DEPARTURES]
                });
            }
        }
        const result = await experienceService.updateOwn(
            params.id as string,
            body as ExperienceOwnerUpdateInput,
            actor
        );

        if (result.error) {
            throw new ServiceError(result.error.code, result.error.message, result.error.details);
        }

        if (Object.hasOwn(body, 'businessLines'))
            notifyRedundantAddons({ userId: actor.id, trigger: 'RUBRO_CHANGE' });

        return result.data;
    }
});
