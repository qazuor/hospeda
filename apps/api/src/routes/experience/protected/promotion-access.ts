/**
 * Listing-access declarations shared by the experience promotion routes (HOS-2705).
 *
 * Same contract as the venue ones (see `routes/venue/protected/promotion-access`): the
 * pipeline gates writes with the `promotions` catalog section (entitlement
 * `create_promotions`) and with the `max_active_promotions` limit, both read in the
 * `experience` vertical. What an owner already loaded is never taken away, so the gate
 * distinguishes three kinds of call:
 *
 * - **read** (`GET .../promotions`): `read` intent, no entitlement, no limit.
 * - **pause or delete**: `delete` intent, no limit. An owner who downgraded to a covered
 *   plan without the key can still put their promotions away.
 * - **create, edit, re-activate**: `write` intent. Needs the key, and the limit when
 *   the promotion ends up active.
 *
 * The intent helpers and the two ids are the venue's, re-exported so a rule change lands in
 * one place; only the counting and the lookup are the experience's own.
 *
 * @module routes/experience/protected/promotion-access
 */

import { ownerPromotionModel } from '@repo/db';
import { LifecycleStatusEnum, OwnerPromotionEntityTypeEnum, ServiceErrorCode } from '@repo/schemas';
import { entityNotFoundError, ServiceError } from '@repo/service-core';
import {
    isPauseBody,
    MAX_ACTIVE_PROMOTIONS_KEY,
    PROMOTIONS_SECTION_ID,
    promotionEditIntent
} from '../../venue/protected/promotion-access';

export { isPauseBody, MAX_ACTIVE_PROMOTIONS_KEY, PROMOTIONS_SECTION_ID, promotionEditIntent };

/**
 * The limit a create requests: one more than the experience promotions the owner holds.
 * The count is the OWNER's experience promotions only, so it never spends the
 * accommodation or venue quota.
 */
export async function promotionCreateLimit({
    subjectId
}: {
    readonly subjectId: string;
}): Promise<{ readonly key: string; readonly requested: number }> {
    const held = await ownerPromotionModel.countActiveForExperienceOwner({ ownerId: subjectId });
    return { key: MAX_ACTIVE_PROMOTIONS_KEY, requested: held + 1 };
}

/**
 * The limit an edit requests, or `undefined` when it requests none.
 *
 * An edit asks for a slot only if the promotion ends up active: a pause or a draft edit
 * asks for nothing. When it does, the request is what the owner holds now, plus one if
 * this promotion is not already holding a slot (re-activating, or reviving an expired
 * one). A promotion that is not the experience's (or does not exist) requests nothing:
 * the handler answers its 404.
 */
export async function promotionEditLimit({
    promotionId,
    experienceId,
    subjectId,
    body
}: {
    readonly promotionId: string | undefined;
    readonly experienceId: string;
    readonly subjectId: string;
    readonly body: Record<string, unknown> | undefined;
}): Promise<{ readonly key: string; readonly requested: number } | undefined> {
    if (!promotionId) return undefined;
    const existing = await ownerPromotionModel.findOneOfExperience({ promotionId, experienceId });
    // Error contract order: a promotion that is not this experience's answers 404 BEFORE any
    // entitlement or limit decision, so a downgraded owner never learns (403) about a
    // promotion that does not exist.
    if (!existing) {
        throw new ServiceError(
            ServiceErrorCode.NOT_FOUND,
            entityNotFoundError({ entityName: 'ownerPromotion' }).message
        );
    }
    if (existing.entityType !== OwnerPromotionEntityTypeEnum.EXPERIENCE) return undefined;
    const resultingState = (body?.lifecycleState as string | undefined) ?? existing.lifecycleState;
    if (resultingState !== LifecycleStatusEnum.ACTIVE) return undefined;
    const held = await ownerPromotionModel.countActiveForExperienceOwner({ ownerId: subjectId });
    const holdsSlot =
        existing.lifecycleState === LifecycleStatusEnum.ACTIVE &&
        (!existing.validUntil || new Date(existing.validUntil).getTime() >= Date.now());
    return { key: MAX_ACTIVE_PROMOTIONS_KEY, requested: holdsSlot ? held : held + 1 };
}
