/**
 * Production reads behind {@link findRedundantPacks} (HOS-3205): the owner's live
 * recurring packs, what each pack grants, and the plan the owner is on (and the one
 * it replaced). Every number comes from catalog rows; nothing is a constant.
 */
import {
    accommodations,
    addonInstances,
    addonProducts,
    addons,
    addonVersions,
    and,
    asc,
    desc,
    eq,
    experiences,
    getDb,
    inArray,
    isNull,
    LIVE_SUBSCRIPTION_STATUSES,
    planCatalogModel,
    subscriptions,
    venues
} from '@repo/db';
import { VerticalEnumSchema } from '@repo/schemas';
import { resolveDurablePlanSet } from '@repo/verticals';
import { ownerBusinessLines } from '../../utils/addon-eligibility';
import { getListingAccessPorts } from '../../utils/listing-access/ports';
import { resolveRowVerticals } from './owner-recurring-addons.service';
import type { LivePack, PlanContext, RedundantAddonsPorts } from './redundant-addons.service';

async function readLivePacks({
    userId
}: {
    readonly userId: string;
}): Promise<readonly LivePack[]> {
    const db = getDb();
    const rows = await db
        .select({
            addonInstanceId: addonInstances.id,
            addonVersionId: addonInstances.addonVersionId,
            slug: addons.slug,
            name: addons.name,
            createdAt: addonInstances.createdAt,
            scopeType: addonVersions.scopeType,
            compatibleVerticals: addonProducts.compatibleVerticals,
            accommodationId: accommodations.id,
            accommodationName: accommodations.name,
            accommodationLines: accommodations.businessLines,
            venueId: venues.id,
            venueName: venues.name,
            venueLines: venues.businessLines,
            experienceId: experiences.id,
            experienceName: experiences.name,
            experienceLines: experiences.businessLines
        })
        .from(addonInstances)
        .innerJoin(addonProducts, eq(addonProducts.id, addonInstances.productId))
        .innerJoin(addonVersions, eq(addonVersions.id, addonInstances.addonVersionId))
        .innerJoin(addons, eq(addons.id, addonVersions.addonId))
        .leftJoin(
            accommodations,
            and(
                eq(accommodations.id, addonInstances.targetId),
                eq(accommodations.ownerId, userId),
                isNull(accommodations.deletedAt)
            )
        )
        .leftJoin(
            venues,
            and(
                eq(venues.id, addonInstances.targetId),
                eq(venues.ownerId, userId),
                isNull(venues.deletedAt)
            )
        )
        .leftJoin(
            experiences,
            and(
                eq(experiences.id, addonInstances.targetId),
                eq(experiences.ownerId, userId),
                isNull(experiences.deletedAt)
            )
        )
        .where(
            and(
                eq(addonInstances.ownerId, userId),
                eq(addonProducts.chargeKind, 'PERIODICO'),
                inArray(addonInstances.status, ['ACTIVE'])
            )
        )
        .orderBy(asc(addonInstances.createdAt), asc(addonInstances.id));

    const live: LivePack[] = [];
    for (const row of rows) {
        const { verticals } = resolveRowVerticals(row);
        const [vertical] = verticals;
        // A pack with no single vertical (an orphan that fits several) has no plan to compare to.
        if (verticals.length !== 1 || vertical === undefined) continue;
        const lines = row.accommodationId
            ? row.accommodationLines
            : row.venueId
              ? row.venueLines
              : row.experienceId
                ? row.experienceLines
                : null;
        live.push({
            addonInstanceId: row.addonInstanceId,
            addonVersionId: row.addonVersionId,
            slug: row.slug,
            name: row.name,
            targetName: row.accommodationName ?? row.venueName ?? row.experienceName ?? null,
            vertical,
            createdAt: row.createdAt,
            // A pack with no listing is judged against the owner's lines in its vertical.
            businessLines: lines ?? (await ownerBusinessLines(userId, vertical))
        });
    }
    return live;
}

async function readPackEffects({ addonVersionId }: { readonly addonVersionId: string }) {
    const effects = await planCatalogModel.findAddonVersionEffects({ id: addonVersionId });
    return {
        entitlementKeys: effects.entitlements.map(({ key }) => key),
        limits: effects.limits.map(({ key, value }) => ({ key, amount: value }))
    };
}

export async function readPlanContext({
    userId,
    vertical
}: {
    readonly userId: string;
    readonly vertical: string;
}): Promise<PlanContext | null> {
    const db = getDb();
    const [current] = await db
        .select({
            id: subscriptions.id,
            succeedsId: subscriptions.succeedsId,
            planVersionId: subscriptions.planVersionId,
            createdAt: subscriptions.createdAt
        })
        .from(subscriptions)
        .where(
            and(
                eq(subscriptions.userId, userId),
                eq(subscriptions.vertical, vertical),
                eq(subscriptions.class, 'PRINCIPAL'),
                isNull(subscriptions.succeededById),
                inArray(subscriptions.status, [...LIVE_SUBSCRIPTION_STATUSES])
            )
        )
        .orderBy(desc(subscriptions.createdAt))
        .limit(1);
    if (!current) return null;
    const { billing, trials } = getListingAccessPorts();
    const planOnly = await resolveDurablePlanSet({
        reader: planCatalogModel,
        billing,
        trials,
        userId,
        vertical: VerticalEnumSchema.parse(vertical)
    });
    if (!current.succeedsId) return { planOnly };
    // The predecessor is read through `succeeds_id`, which the successor carries from its creation:
    // the close (`succeeded_at`) lands later, and waiting for it would miss the upgrade at the very
    // event that announces it. A successor still awaiting authorization changes nothing here,
    // because `planOnly` is the durable set and is still the predecessor's.
    const [predecessor] = await db
        .select({ planVersionId: subscriptions.planVersionId })
        .from(subscriptions)
        .where(eq(subscriptions.id, current.succeedsId))
        .limit(1);
    // The same plan version means a cycle change, not a plan change.
    if (!predecessor?.planVersionId || predecessor.planVersionId === current.planVersionId)
        return { planOnly };
    const effects = await planCatalogModel.findPlanVersionEffects({
        id: predecessor.planVersionId
    });
    return {
        planOnly,
        previous: {
            limits: new Map(effects.limits.map(({ key, value }) => [key, value] as const)),
            changedAt: current.createdAt
        }
    };
}

/** The production ports of the redundant-pack read. */
export const redundantAddonsPorts: RedundantAddonsPorts = {
    readLivePacks,
    readPackEffects,
    readPlanContext
};
