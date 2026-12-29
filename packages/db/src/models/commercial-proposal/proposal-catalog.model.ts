/**
 * @module models/commercial-proposal/proposal-catalog.model
 *
 * Read-only view of the plan and add-on catalog a commercial proposal is built
 * from (HOS-3282). Every query names its columns and NONE of them is a price or
 * a currency: a proposal quotes only the total staff types (decision P5), so the
 * prices never reach the builder, its types or its logs.
 */

import { and, asc, eq, inArray, isNull } from 'drizzle-orm';
import {
    addons,
    addonVersionEntitlements,
    addonVersionLimits,
    addonVersions
} from '../../schemas/vertical/addon-catalog.dbschema.ts';
import { addonProducts } from '../../schemas/vertical/addon-product.dbschema.ts';
import {
    plans,
    planVersionEntitlements,
    planVersionLimits,
    planVersions
} from '../../schemas/vertical/plan-catalog.dbschema.ts';
import type { DrizzleClient } from '../../types.ts';
import { runSafely } from './commercial-proposal-model-support.ts';

const ENTITY_NAME = 'commercialProposalCatalog';

/** A feature a version grants. `quota: null` means no quota. */
export interface ProposalCatalogEntitlementRow {
    readonly key: string;
    readonly quota: number | null;
}

/** A limit a version grants. */
export interface ProposalCatalogLimitRow {
    readonly key: string;
    readonly value: number;
}

/** One plan version with what it grants. */
export interface ProposalPlanVersionRow {
    readonly planId: string;
    readonly planVersionId: string;
    readonly vertical: string;
    readonly slug: string;
    readonly name: string;
    /** `null` for a plan of the catalog; set for trial, floor and similar plans. */
    readonly role: string | null;
    readonly rank: number;
    readonly sellable: boolean;
    readonly current: boolean;
    readonly inheritsTouristVip: boolean;
    readonly entitlements: readonly ProposalCatalogEntitlementRow[];
    readonly limits: readonly ProposalCatalogLimitRow[];
}

/** One add-on version sold by at least one product that is not retired. */
export interface ProposalAddonVersionRow {
    readonly addonId: string;
    readonly addonVersionId: string;
    readonly slug: string;
    readonly name: string;
    readonly scope: string;
    /** Union of the verticals of its non-retired products. */
    readonly compatibleVerticals: readonly string[];
    readonly entitlements: readonly ProposalCatalogEntitlementRow[];
    readonly limits: readonly ProposalCatalogLimitRow[];
}

/** The plan and version columns a proposal reads. */
const PLAN_COLUMNS = {
    planId: plans.id,
    planVersionId: planVersions.id,
    vertical: planVersions.vertical,
    slug: plans.slug,
    name: plans.name,
    role: plans.role,
    rank: planVersions.rank,
    sellable: planVersions.sellable,
    current: planVersions.current,
    inheritsTouristVip: planVersions.inheritsTouristVip
} as const;

/** Groups child rows by the version they belong to, keeping their order. */
function groupByVersion<T extends { readonly versionId: string }, TValue>(
    rows: readonly T[],
    toValue: (row: T) => TValue
): ReadonlyMap<string, readonly TValue[]> {
    const groups = new Map<string, TValue[]>();
    for (const row of rows) {
        const group = groups.get(row.versionId) ?? [];
        group.push(toValue(row));
        groups.set(row.versionId, group);
    }
    return groups;
}

/** Reads the catalog a proposal quotes, without any price column. */
export class ProposalCatalogModel {
    /**
     * Current and sellable versions of the public plans without a role, by
     * vertical and ascending rank. A private plan is current and sellable too, so
     * only its visibility keeps it out of a proposal (HOS-2211).
     *
     * @param input - An optional transaction
     * @returns The versions with their features and limits
     * @throws DbError if a query fails
     */
    async findQuotablePlanVersions({
        tx
    }: {
        readonly tx?: DrizzleClient;
    } = {}): Promise<readonly ProposalPlanVersionRow[]> {
        return runSafely({
            entity: ENTITY_NAME,
            method: 'findQuotablePlanVersions',
            ids: {},
            tx,
            query: async (client) => {
                const versions = await client
                    .select(PLAN_COLUMNS)
                    .from(planVersions)
                    .innerJoin(plans, eq(plans.id, planVersions.planId))
                    .where(
                        and(
                            eq(planVersions.current, true),
                            eq(planVersions.sellable, true),
                            eq(plans.visibility, 'PUBLIC'),
                            isNull(plans.role)
                        )
                    )
                    .orderBy(asc(planVersions.vertical), asc(planVersions.rank));
                return this.withPlanGrants(client, versions);
            }
        });
    }

    /**
     * One plan version by id, whether it is current, sellable or retired: an old
     * draft must still be compared with the version it was built on.
     *
     * @param input - The version id and an optional transaction
     * @returns The version, or `null`
     * @throws DbError if a query fails
     */
    async findPlanVersion({
        planVersionId,
        tx
    }: {
        readonly planVersionId: string;
        readonly tx?: DrizzleClient;
    }): Promise<ProposalPlanVersionRow | null> {
        return runSafely({
            entity: ENTITY_NAME,
            method: 'findPlanVersion',
            ids: { planVersionId },
            tx,
            query: async (client) => {
                const versions = await client
                    .select(PLAN_COLUMNS)
                    .from(planVersions)
                    .innerJoin(plans, eq(plans.id, planVersions.planId))
                    .where(eq(planVersions.id, planVersionId))
                    .limit(1);
                const [version] = await this.withPlanGrants(client, versions);
                return version ?? null;
            }
        });
    }

    /** Reads historical versions and their grants in a fixed number of queries. */
    async findPlanVersions({
        planVersionIds,
        tx
    }: {
        readonly planVersionIds: readonly string[];
        readonly tx?: DrizzleClient;
    }): Promise<readonly ProposalPlanVersionRow[]> {
        if (planVersionIds.length === 0) return [];
        return runSafely({
            entity: ENTITY_NAME,
            method: 'findPlanVersions',
            ids: {},
            tx,
            query: async (client) => {
                const versions = await client
                    .select(PLAN_COLUMNS)
                    .from(planVersions)
                    .innerJoin(plans, eq(plans.id, planVersions.planId))
                    .where(inArray(planVersions.id, [...new Set(planVersionIds)]));
                return this.withPlanGrants(client, versions);
            }
        });
    }

    /**
     * Add-on versions sold by a product that is not retired. A version shared by
     * several products (monthly and annual) is listed once.
     *
     * @param input - An optional transaction
     * @returns The versions by add-on slug, with their features and limits
     * @throws DbError if a query fails
     */
    async findSellableAddonVersions({
        tx
    }: {
        readonly tx?: DrizzleClient;
    } = {}): Promise<readonly ProposalAddonVersionRow[]> {
        return runSafely({
            entity: ENTITY_NAME,
            method: 'findSellableAddonVersions',
            ids: {},
            tx,
            query: async (client) => {
                const products = await client
                    .select({
                        addonId: addons.id,
                        addonVersionId: addonVersions.id,
                        slug: addons.slug,
                        name: addons.name,
                        scope: addonVersions.scopeType,
                        compatibleVerticals: addonProducts.compatibleVerticals
                    })
                    .from(addonProducts)
                    .innerJoin(addonVersions, eq(addonVersions.id, addonProducts.versionId))
                    .innerJoin(addons, eq(addons.id, addonVersions.addonId))
                    .where(isNull(addonProducts.retiredAt))
                    .orderBy(asc(addons.slug), asc(addonVersions.id));

                const byVersion = new Map<string, (typeof products)[number]>();
                for (const product of products) {
                    const seen = byVersion.get(product.addonVersionId);
                    byVersion.set(product.addonVersionId, {
                        ...product,
                        compatibleVerticals: [
                            ...new Set([
                                ...(seen?.compatibleVerticals ?? []),
                                ...product.compatibleVerticals
                            ])
                        ]
                    });
                }
                const ids = [...byVersion.keys()];
                if (ids.length === 0) return [];

                const entitlements = await client
                    .select({
                        versionId: addonVersionEntitlements.addonVersionId,
                        key: addonVersionEntitlements.key
                    })
                    .from(addonVersionEntitlements)
                    .where(inArray(addonVersionEntitlements.addonVersionId, ids))
                    .orderBy(asc(addonVersionEntitlements.key));
                const limits = await client
                    .select({
                        versionId: addonVersionLimits.addonVersionId,
                        key: addonVersionLimits.key,
                        value: addonVersionLimits.value
                    })
                    .from(addonVersionLimits)
                    .where(inArray(addonVersionLimits.addonVersionId, ids))
                    .orderBy(asc(addonVersionLimits.key));
                const entitlementsBy = groupByVersion(entitlements, ({ key }) => ({
                    key,
                    quota: null
                }));
                const limitsBy = groupByVersion(limits, ({ key, value }) => ({ key, value }));

                return [...byVersion.values()].map((version) => ({
                    ...version,
                    entitlements: entitlementsBy.get(version.addonVersionId) ?? [],
                    limits: limitsBy.get(version.addonVersionId) ?? []
                }));
            }
        });
    }

    /** Adds the features and limits of each plan version. */
    private async withPlanGrants(
        client: DrizzleClient,
        versions: readonly Omit<ProposalPlanVersionRow, 'entitlements' | 'limits'>[]
    ): Promise<readonly ProposalPlanVersionRow[]> {
        const ids = versions.map((version) => version.planVersionId);
        if (ids.length === 0) return [];

        const entitlements = await client
            .select({
                versionId: planVersionEntitlements.planVersionId,
                key: planVersionEntitlements.key,
                quota: planVersionEntitlements.planQuota
            })
            .from(planVersionEntitlements)
            .where(inArray(planVersionEntitlements.planVersionId, ids))
            .orderBy(asc(planVersionEntitlements.key));
        const limits = await client
            .select({
                versionId: planVersionLimits.planVersionId,
                key: planVersionLimits.key,
                value: planVersionLimits.value
            })
            .from(planVersionLimits)
            .where(inArray(planVersionLimits.planVersionId, ids))
            .orderBy(asc(planVersionLimits.key));
        const entitlementsBy = groupByVersion(entitlements, ({ key, quota }) => ({ key, quota }));
        const limitsBy = groupByVersion(limits, ({ key, value }) => ({ key, value }));

        return versions.map((version) => ({
            ...version,
            entitlements: entitlementsBy.get(version.planVersionId) ?? [],
            limits: limitsBy.get(version.planVersionId) ?? []
        }));
    }
}
