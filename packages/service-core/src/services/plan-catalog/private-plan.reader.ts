/**
 * Reads of the private plan editor (HOS-2211), administrative action 28: the
 * list of private plans and what a new one can be built from. One query per
 * table.
 */
import {
    addonProducts,
    addons,
    addonVersions,
    agreementModel,
    and,
    asc,
    type DrizzleClient,
    eq,
    getDb,
    inArray,
    isNull,
    plans,
    planVersionEntitlements,
    planVersionLimits,
    planVersions,
    privatePlanComplements
} from '@repo/db';
import type { PrivatePlanListResponse, PrivatePlanOptionsResponse, Vertical } from '@repo/schemas';
import { deriveOwnValues, maxComplementQuantity } from '@repo/verticals';
import type { Actor } from '../../types';
import { assertPrivatePlanActionPermitted } from './private-plan.errors.js';
import {
    complementShelfRefusal,
    needsEvent,
    readComplementCandidates
} from './private-plan-complements.js';

const byKey = (a: { key: string }, b: { key: string }) => (a.key < b.key ? -1 : 1);

/** The entitlements and limits of each given version, sorted by key. */
async function readVersionValues({
    db,
    versionIds
}: {
    readonly db: DrizzleClient;
    readonly versionIds: string[];
}) {
    const entitlements =
        versionIds.length === 0
            ? []
            : await db
                  .select()
                  .from(planVersionEntitlements)
                  .where(inArray(planVersionEntitlements.planVersionId, versionIds));
    const limits =
        versionIds.length === 0
            ? []
            : await db
                  .select()
                  .from(planVersionLimits)
                  .where(inArray(planVersionLimits.planVersionId, versionIds));
    return (versionId: string) => ({
        entitlements: entitlements
            .filter((row) => row.planVersionId === versionId)
            .map(({ key, planQuota }) => ({ key, planQuota }))
            .sort(byKey),
        limits: limits
            .filter((row) => row.planVersionId === versionId)
            .map(({ key, value }) => ({ key, value }))
            .sort(byKey)
    });
}

/**
 * Private plans with their current version: the stored values, the values
 * without complements, and how many live agreements use any of their versions.
 */
export async function readPrivatePlans({
    actor,
    vertical
}: {
    readonly actor: Actor;
    readonly vertical?: Vertical;
}): Promise<PrivatePlanListResponse> {
    assertPrivatePlanActionPermitted({ actor });
    const db = getDb();
    const rows = await db
        .select({ plan: plans, version: planVersions })
        .from(plans)
        .innerJoin(planVersions, and(eq(planVersions.planId, plans.id), planVersions.current))
        .where(
            and(
                eq(plans.visibility, 'PRIVATE'),
                vertical === undefined ? undefined : eq(plans.vertical, vertical)
            )
        )
        .orderBy(asc(plans.name), asc(plans.id));
    if (rows.length === 0) return { plans: [] };
    const planIds = rows.map((row) => row.plan.id);
    const versionIds = rows.map((row) => row.version.id);
    const originIds = rows.map((row) => row.plan.originPlanId as string);
    const origins = await db
        .select({ id: plans.id, name: plans.name })
        .from(plans)
        .where(inArray(plans.id, originIds));
    const valuesOf = await readVersionValues({ db, versionIds });
    const complements = await db
        .select({
            planVersionId: privatePlanComplements.planVersionId,
            addonVersionId: privatePlanComplements.addonVersionId,
            quantity: privatePlanComplements.quantity
        })
        .from(privatePlanComplements)
        .where(inArray(privatePlanComplements.planVersionId, versionIds));
    const candidates = await readComplementCandidates({
        tx: db,
        addonVersionIds: [...new Set(complements.map((row) => row.addonVersionId))]
    });
    const counts = await agreementModel.countLiveAgreementsForPlan({ planIds, tx: db });
    return {
        plans: rows.map(({ plan, version }) => {
            const values = valuesOf(version.id);
            const own = complements
                .filter((row) => row.planVersionId === version.id)
                .map((row) => {
                    // The FK guarantees the add-on version exists.
                    const addon = candidates.get(row.addonVersionId) as NonNullable<
                        ReturnType<typeof candidates.get>
                    >;
                    return { ...addon, quantity: row.quantity };
                })
                .sort((a, b) => (a.slug < b.slug ? -1 : 1));
            return {
                planId: plan.id,
                vertical: plan.vertical as Vertical,
                slug: plan.slug,
                name: plan.name,
                originPlan: {
                    planId: plan.originPlanId as string,
                    name: origins.find((row) => row.id === plan.originPlanId)?.name ?? ''
                },
                currentVersion: {
                    planVersionId: version.id,
                    createdAt: version.createdAt.toISOString(),
                    inheritsTouristVip: version.inheritsTouristVip,
                    ...values,
                    ...deriveOwnValues({ ...values, complements: own }),
                    complements: own.map(({ addonVersionId, addonId, slug, name, quantity }) => ({
                        addonVersionId,
                        addonId,
                        slug,
                        name,
                        quantity
                    }))
                },
                liveAgreementCount: counts.find((row) => row.planId === plan.id)?.count ?? 0
            };
        })
    };
}

/**
 * What a private plan of the vertical can be built from: the current version of
 * every plan without a role, public or private, and the add-on versions on sale
 * that can be a complement.
 */
export async function readPrivatePlanOptions({
    actor,
    vertical
}: {
    readonly actor: Actor;
    readonly vertical: Vertical;
}): Promise<PrivatePlanOptionsResponse> {
    assertPrivatePlanActionPermitted({ actor });
    const db = getDb();
    const bases = await db
        .select({ plan: plans, version: planVersions })
        .from(plans)
        .innerJoin(planVersions, and(eq(planVersions.planId, plans.id), planVersions.current))
        .where(and(eq(plans.vertical, vertical), isNull(plans.role)))
        .orderBy(asc(plans.name), asc(plans.id));
    const valuesOf = await readVersionValues({
        db,
        versionIds: bases.map((row) => row.version.id)
    });
    const sold = await db
        .select({ versionId: addonProducts.versionId })
        .from(addonProducts)
        .innerJoin(addonVersions, eq(addonVersions.id, addonProducts.versionId))
        .innerJoin(addons, eq(addons.id, addonVersions.addonId))
        .where(isNull(addonProducts.retiredAt));
    const candidates = await readComplementCandidates({
        tx: db,
        addonVersionIds: [...new Set(sold.map((row) => row.versionId))]
    });
    return {
        basePlans: bases.map(({ plan, version }) => ({
            planId: plan.id,
            planVersionId: version.id,
            slug: plan.slug,
            name: plan.name,
            visibility: plan.visibility as 'PUBLIC' | 'PRIVATE',
            ...valuesOf(version.id),
            inheritsTouristVip: version.inheritsTouristVip
        })),
        complements: [...candidates.values()]
            .filter(
                (candidate) =>
                    !complementShelfRefusal({ candidate, vertical }) && !needsEvent({ candidate })
            )
            .map((candidate) => ({
                addonVersionId: candidate.addonVersionId,
                slug: candidate.slug,
                name: candidate.name,
                maxQuantity: maxComplementQuantity(candidate),
                grants: {
                    entitlements: [...candidate.entitlements].sort(),
                    limits: [...candidate.limits].sort(byKey)
                }
            }))
            .sort((a, b) => (a.slug < b.slug ? -1 : 1))
    };
}
