import { randomUUID } from 'node:crypto';
import {
    and,
    eq,
    getDb,
    plans,
    planVersionEntitlements,
    planVersionLimits,
    planVersions
} from '@repo/db';
import {
    type CreatePlanRequest,
    PermissionEnum,
    PLAN_ROLES,
    type PlanPublicationConfirmation,
    type PlanVersionContentInput,
    ServiceErrorCode,
    TRIAL_PLAN_ROLE
} from '@repo/schemas';
import type { Actor } from '../../types';
import { ServiceError } from '../../types';
import { buildConfirmation } from './plan-publication.confirmation.js';
import {
    assertPriceChangesPermitted,
    comparePrices,
    resolveVersionPrices,
    writeVersionPrices
} from './plan-publication.prices.js';
import { buildPublicationContext, loadEffects } from './plan-publication.reader.js';
import {
    type CountAnchoredCustomersPort,
    type PlanVersionRow,
    type PublicationContext,
    zeroAnchoredCustomers
} from './plan-publication.types.js';
import { validatePublication } from './plan-publication.validation.js';
import { propagateAdditionsToPrivatePlans } from './propagate-additions-to-private-plans.js';
import { resolvePublicPlanChange } from './public-plan-launch-change.js';

/**
 * Action 18 — *publish a plan version* (HOS-1436, piece V2, AC:V2:6 and
 * AC:V2:7). Creates a plan, publishes a version (which is how a plan is
 * retired — publishing a non-sellable version — and how a retire is undone),
 * previews the key-by-key confirmation and applies the G-R3 validation the
 * action used to be a CI guard for.
 *
 * The whole action is `SUPER_ADMIN` only. The permission is
 * `MAINTENANCE_MODE_WRITE` (provisional, Coord-20): no new permission is
 * created. The reads, the validation and the confirmation live in sibling
 * modules; this file is the public surface.
 */

export { countAnchoredCustomersFromSubscriptions } from './plan-publication.anchored-customers.js';
export { CYCLE_MINIMUM_DAYS, PLAN_PUBLICATION_REJECTIONS } from './plan-publication.rejections.js';
export type { CountAnchoredCustomersPort } from './plan-publication.types.js';
export { zeroAnchoredCustomers } from './plan-publication.types.js';

/** Rejects every caller without the super-admin write permission. */
export function requirePlanPublisher(actor: Actor): void {
    if (!actor.permissions.includes(PermissionEnum.MAINTENANCE_MODE_WRITE)) {
        throw new ServiceError(
            ServiceErrorCode.FORBIDDEN,
            'Sólo SUPER_ADMIN puede publicar versiones de plan'
        );
    }
}

/** Creates a plan (action 18). `role` is accepted only here and never updated. */
export async function createPlan(input: {
    actor: Actor;
    data: CreatePlanRequest;
}): Promise<typeof plans.$inferSelect> {
    requirePlanPublisher(input.actor);
    if (input.data.role != null && !PLAN_ROLES.includes(input.data.role)) {
        throw new ServiceError(ServiceErrorCode.VALIDATION_ERROR, 'Rol de plan inválido');
    }
    const [row] = await getDb()
        .insert(plans)
        .values({
            vertical: input.data.vertical,
            slug: input.data.slug,
            name: input.data.name,
            description: input.data.description ?? null,
            pricingOrder: input.data.pricingOrder ?? 0,
            role: input.data.role ?? null
        })
        .returning();
    if (!row) throw new ServiceError(ServiceErrorCode.INTERNAL_ERROR, 'No se creó el plan');
    return row;
}

/** Resolves the version's prices against the current ones and checks who may change them. */
function reviewPrices(input: { actor: Actor; context: PublicationContext }) {
    const { actor, context } = input;
    const comparison = comparePrices({
        previousPrices: context.previousPrices ?? [],
        prices: resolveVersionPrices({ context })
    });
    assertPriceChangesPermitted({ actor, comparison });
    return comparison;
}

/** Builds the confirmation of publishing a version; writes nothing. */
export async function previewPlanVersion(input: {
    actor: Actor;
    planId: string;
    content: PlanVersionContentInput;
    countAnchoredCustomers?: CountAnchoredCustomersPort;
}): Promise<PlanPublicationConfirmation> {
    requirePlanPublisher(input.actor);
    const client = getDb();
    const context = await buildPublicationContext({
        client,
        planId: input.planId,
        content: input.content
    });
    if (context.visibility === 'PRIVATE')
        throw new ServiceError(
            ServiceErrorCode.VALIDATION_ERROR,
            'Private plans cannot be published through the public catalog',
            undefined,
            'PRIVATE_PLAN_VERSION_NOT_ALLOWED'
        );
    validatePublication({ context });
    return buildConfirmation({
        client,
        context,
        prices: reviewPrices({ actor: input.actor, context }),
        countAnchoredCustomers: input.countAnchoredCustomers ?? zeroAnchoredCustomers
    });
}

/**
 * Publishes a version of a plan. Retiring a plan and undoing a retire are both
 * this action: the retire publishes a non-sellable version, the undo publishes
 * a sellable one. Previous current version is flipped off, the new version and
 * its effects are written in the SAME transaction (extras 041 requires it), and
 * so are its prices (HOS-4516).
 *
 * What the version adds or raises also reaches the private plans based on the plan, in that same
 * transaction (HOS-2211, D45): if it cannot, nothing is published.
 *
 * @param input.now - The publication's instant
 * @param input.includePrivatePlans - `false` leaves the private plans as they are; the caller
 *   records the reason
 */
export async function publishPlanVersion(input: {
    actor: Actor;
    planId: string;
    content: PlanVersionContentInput;
    now: Date;
    includePrivatePlans?: boolean;
    countAnchoredCustomers?: CountAnchoredCustomersPort;
    correlationId?: string;
}): Promise<PlanVersionRow> {
    const { includePrivatePlans = true } = input;
    requirePlanPublisher(input.actor);
    return getDb().transaction(async (tx) => {
        // The lock action 19 takes, before reading: a price being set on the current version is
        // either already the inherited one or waits for this publication (HOS-4516).
        await tx
            .select({ id: planVersions.id })
            .from(planVersions)
            .where(and(eq(planVersions.planId, input.planId), eq(planVersions.current, true)))
            .for('update');
        const context = await buildPublicationContext({
            client: tx,
            planId: input.planId,
            content: input.content
        });
        if (context.visibility === 'PRIVATE')
            throw new ServiceError(
                ServiceErrorCode.VALIDATION_ERROR,
                'Private plans cannot be published through the public catalog',
                undefined,
                'PRIVATE_PLAN_VERSION_NOT_ALLOWED'
            );
        validatePublication({ context });
        const comparison = reviewPrices({ actor: input.actor, context });
        await tx
            .update(planVersions)
            .set({ current: false })
            .where(and(eq(planVersions.planId, context.planId), eq(planVersions.current, true)));
        const [published] = await tx
            .insert(planVersions)
            .values({
                planId: context.planId,
                visibility: context.visibility,
                vertical: context.vertical,
                rank: context.content.rank,
                sellable: context.content.sellable,
                current: true,
                graceDays: context.content.graceDays,
                trialDays: context.content.trialDays,
                allowsPause: context.content.allowsPause,
                inheritsTouristVip: context.content.inheritsTouristVip,
                // HOS-2196: omitted keeps what the current version accepts.
                paymentMethods: context.content.paymentMethods ??
                    context.previous?.paymentMethods ?? ['CARD']
            })
            .returning();
        if (!published) {
            throw new ServiceError(ServiceErrorCode.INTERNAL_ERROR, 'No se publicó la versión');
        }
        // A trial plan's entitlements are derived, never stored (V2.md:412-416,
        // 457-462); its limits are validated as overrides and stored.
        const storesEffects = context.role !== TRIAL_PLAN_ROLE;
        if (storesEffects && context.content.entitlements.length > 0) {
            await tx.insert(planVersionEntitlements).values(
                context.content.entitlements.map((item) => {
                    const planQuota = item.planQuota ?? null;
                    const trialQuota = item.trialQuota ?? null;
                    if ((planQuota == null) !== (trialQuota == null)) {
                        throw new ServiceError(
                            ServiceErrorCode.VALIDATION_ERROR,
                            'Un entitlement medido lleva sus dos cuotas o ninguna'
                        );
                    }
                    return {
                        planVersionId: published.id,
                        key: item.key,
                        planQuota,
                        trialQuota
                    };
                })
            );
        }
        if (context.content.limits.length > 0) {
            await tx.insert(planVersionLimits).values(
                context.content.limits.map((item) => ({
                    planVersionId: published.id,
                    key: item.key,
                    value: item.value
                }))
            );
        }
        await writeVersionPrices({
            tx,
            actor: input.actor,
            planVersionId: published.id,
            comparison,
            correlationId: input.correlationId ?? randomUUID()
        });
        if (includePrivatePlans) {
            const change = resolvePublicPlanChange({
                previous: context.previous
                    ? await loadEffects({ client: tx, versionId: context.previous.id })
                    : { entitlements: [], limits: [] },
                content: context.content
            });
            if (change)
                await propagateAdditionsToPrivatePlans({
                    tx,
                    launchKey: `plan-version:${published.id}`,
                    now: input.now,
                    changes: [{ originPlanId: context.planId, ...change }]
                });
        }
        return published;
    });
}
