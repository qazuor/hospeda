/**
 * Writers of private plans (HOS-2211), administrative action 28. They never
 * write a public plan and never go through action 18.
 */
import { and, eq, getDb, plans, planVersions } from '@repo/db';
import type {
    CreatePrivatePlanRequest,
    PrivatePlanWriteResponse,
    PublishPrivatePlanVersionRequest,
    Vertical
} from '@repo/schemas';
import type { Actor } from '../../types';
import { extractPostgresErrorCause } from '../../utils/postgres-error-cause.js';
import { assertPrivatePlanActionPermitted, privatePlanRejection } from './private-plan.errors.js';
import { insertPrivatePlanVersion } from './private-plan.writer.js';
import { foldDeclaredValues } from './private-plan-values.js';

export { PRIVATE_PLAN_ACTION } from './private-plan.errors.js';

/**
 * Creates a private plan from a base version, with its first version and
 * complements, in one transaction.
 *
 * The plan of origin is locked `FOR SHARE` BEFORE the base version is read, so a
 * public launch (which locks it `FOR UPDATE`) either is already in the values
 * copied here or finds this plan.
 *
 * @throws ServiceError with a `PRIVATE_PLAN_REJECTIONS` reason
 */
export async function createPrivatePlan({
    actor,
    input
}: {
    readonly actor: Actor;
    readonly input: CreatePrivatePlanRequest;
}): Promise<PrivatePlanWriteResponse> {
    assertPrivatePlanActionPermitted({ actor });
    const baseNotFound = () =>
        privatePlanRejection({
            reason: 'PRIVATE_PLAN_BASE_NOT_FOUND',
            message: 'Base plan version not found'
        });
    try {
        return await getDb().transaction(async (tx) => {
            // Only the plan id and its origin, both immutable: nothing is copied yet.
            const [base] = await tx
                .select({
                    planId: plans.id,
                    visibility: plans.visibility,
                    originPlanId: plans.originPlanId
                })
                .from(planVersions)
                .innerJoin(plans, eq(plans.id, planVersions.planId))
                .where(eq(planVersions.id, input.basePlanVersionId));
            if (!base) throw baseNotFound();
            const originPlanId =
                base.visibility === 'PRIVATE' ? (base.originPlanId as string) : base.planId;
            await tx
                .select({ id: plans.id })
                .from(plans)
                .where(eq(plans.id, originPlanId))
                .for('share');

            const [version] = await tx
                .select()
                .from(planVersions)
                .where(eq(planVersions.id, input.basePlanVersionId));
            const [basePlan] = await tx.select().from(plans).where(eq(plans.id, base.planId));
            if (!version || !basePlan) throw baseNotFound();
            if (version.vertical !== input.vertical) {
                throw privatePlanRejection({
                    reason: 'PRIVATE_PLAN_BASE_VERTICAL_MISMATCH',
                    message: 'The base version belongs to another vertical'
                });
            }
            if (basePlan.role !== null) {
                throw privatePlanRejection({
                    reason: 'PRIVATE_PLAN_BASE_HAS_ROLE',
                    message: 'A trial, pre-trial or floor plan cannot be a base'
                });
            }
            const values = await foldDeclaredValues({
                tx,
                vertical: input.vertical,
                values: input
            });
            const [plan] = await tx
                .insert(plans)
                .values({
                    vertical: input.vertical,
                    slug: input.slug,
                    name: input.name,
                    description:
                        input.description === undefined ? basePlan.description : input.description,
                    pricingOrder: 0,
                    role: null,
                    visibility: 'PRIVATE',
                    originPlanId
                })
                .returning({ id: plans.id });
            const planId = (plan as { id: string }).id;
            const planVersionId = await insertPrivatePlanVersion({
                tx,
                planId,
                vertical: input.vertical,
                graceDays: version.graceDays,
                inheritsTouristVip: input.inheritsTouristVip,
                values
            });
            return { planId, planVersionId };
        });
    } catch (error) {
        // Drizzle wraps the driver error: the SQLSTATE travels in `cause`.
        const cause = extractPostgresErrorCause(error);
        if (cause?.code === '23505' && cause.constraint === 'uq_plan_vertical_slug') {
            throw privatePlanRejection({
                reason: 'PRIVATE_PLAN_SLUG_TAKEN',
                message: 'The slug is already used in this vertical'
            });
        }
        throw error;
    }
}

/**
 * Publishes a new current version of a private plan. Versions already named by
 * children or agreement lines are left as they are (only `current` moves).
 *
 * The plan row is locked `FOR UPDATE`, so two publications, or a publication and
 * a public launch, serialize on it. `slug`, `name`, `description` and the origin
 * belong to the plan and are never touched.
 *
 * @throws ServiceError with a `PRIVATE_PLAN_REJECTIONS` reason
 */
export async function publishPrivatePlanVersion({
    actor,
    planId,
    input
}: {
    readonly actor: Actor;
    readonly planId: string;
    readonly input: PublishPrivatePlanVersionRequest;
}): Promise<PrivatePlanWriteResponse> {
    assertPrivatePlanActionPermitted({ actor });
    try {
        return await getDb().transaction(async (tx) => {
            const [plan] = await tx.select().from(plans).where(eq(plans.id, planId)).for('update');
            // Action 28 never writes a public plan: to it, one does not exist.
            if (plan?.visibility !== 'PRIVATE') {
                throw privatePlanRejection({
                    reason: 'PRIVATE_PLAN_NOT_FOUND',
                    message: 'Private plan not found'
                });
            }
            const [base] = await tx
                .select({
                    vertical: planVersions.vertical,
                    graceDays: planVersions.graceDays,
                    role: plans.role
                })
                .from(planVersions)
                .innerJoin(plans, eq(plans.id, planVersions.planId))
                .where(
                    input.basePlanVersionId
                        ? eq(planVersions.id, input.basePlanVersionId)
                        : and(eq(planVersions.planId, planId), eq(planVersions.current, true))
                );
            if (!base) {
                throw privatePlanRejection({
                    reason: 'PRIVATE_PLAN_BASE_NOT_FOUND',
                    message: 'Base plan version not found'
                });
            }
            if (base.vertical !== plan.vertical) {
                throw privatePlanRejection({
                    reason: 'PRIVATE_PLAN_BASE_VERTICAL_MISMATCH',
                    message: 'The base version belongs to another vertical'
                });
            }
            if (base.role !== null) {
                throw privatePlanRejection({
                    reason: 'PRIVATE_PLAN_BASE_HAS_ROLE',
                    message: 'A trial, pre-trial or floor plan cannot be a base'
                });
            }
            const values = await foldDeclaredValues({
                tx,
                vertical: plan.vertical as Vertical,
                values: input
            });
            // Before the insert: one current version per plan.
            await tx
                .update(planVersions)
                .set({ current: false })
                .where(and(eq(planVersions.planId, planId), eq(planVersions.current, true)));
            const planVersionId = await insertPrivatePlanVersion({
                tx,
                planId,
                vertical: plan.vertical,
                graceDays: base.graceDays,
                inheritsTouristVip: input.inheritsTouristVip,
                values
            });
            return { planId, planVersionId };
        });
    } catch (error) {
        const cause = extractPostgresErrorCause(error);
        if (
            cause?.code === '23505' &&
            cause.constraint === 'uq_plan_version_one_current_per_plan'
        ) {
            throw privatePlanRejection({
                reason: 'PRIVATE_PLAN_CONCURRENT_PUBLISH',
                message: 'The plan was published at the same time'
            });
        }
        throw error;
    }
}
