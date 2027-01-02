/**
 * @module services/commercial-proposal/proposal-catalog
 *
 * Pure assembly of the quotable catalog of a commercial proposal (HOS-3282, spec
 * section 10.6): which plans, complements and keys a line of each vertical can
 * carry. No input or output holds a price.
 */

import type { ProposalAddonVersionRow, ProposalPlanVersionRow } from '@repo/db';
import { EntitlementKeyEnum, getCatalogKey, VerticalEnum, VerticalEnumSchema } from '@repo/schemas';
import type {
    ProposalCatalog,
    ProposalCatalogComplement,
    ProposalCatalogPlan,
    ProposalCatalogVertical,
    ProposalPlanVersion
} from './commercial-proposal.ports.js';

/** Add-on scopes a proposal can quote. `USER` add-ons are bought by a person. */
const QUOTABLE_SCOPES: ReadonlySet<string> = new Set(['LISTING', 'VERTICAL_SUBSCRIPTION']);

/** Whether a key is sellable: `BASE` keys are neither shown nor accepted. */
function isCommercial({ key }: { readonly key: string }): boolean {
    return getCatalogKey({ key })?.keyClass === 'COMMERCIAL';
}

/** A plan version as the builder sees it, with only commercial keys. */
function toPlan(row: ProposalPlanVersionRow): ProposalCatalogPlan {
    return {
        planId: row.planId,
        planVersionId: row.planVersionId,
        slug: row.slug,
        name: row.name,
        rank: row.rank,
        inheritsTouristVip: row.inheritsTouristVip,
        entitlements: row.entitlements.filter(isCommercial),
        limits: row.limits.filter(isCommercial)
    };
}

/**
 * Whether more than one unit of an add-on can be quoted: only when it grants no
 * feature and every limit it raises adds up.
 */
function allowsQuantity(row: ProposalAddonVersionRow): boolean {
    return (
        row.entitlements.length === 0 &&
        row.limits.every(({ key }) => getCatalogKey({ key })?.aggregationStrategy === 'SUM')
    );
}

/** Whether a vertical can quote an add-on version beside a plan. */
function isEligibleComplement(row: ProposalAddonVersionRow, vertical: VerticalEnum): boolean {
    return (
        row.compatibleVerticals.includes(vertical) &&
        QUOTABLE_SCOPES.has(row.scope) &&
        !row.entitlements.some(({ key }) => key === EntitlementKeyEnum.FEATURED_EVENT)
    );
}

/** An add-on version as the builder sees it, with only commercial keys. */
function toComplement(row: ProposalAddonVersionRow): ProposalCatalogComplement {
    return {
        addonId: row.addonId,
        addonVersionId: row.addonVersionId,
        slug: row.slug,
        name: row.name,
        scope: row.scope,
        entitlements: row.entitlements.filter(isCommercial),
        limits: row.limits.filter(isCommercial),
        allowsQuantity: allowsQuantity(row)
    };
}

/** The distinct keys of a list, sorted. */
function keysOf(entries: readonly { readonly key: string }[]): readonly string[] {
    return [...new Set(entries.map((entry) => entry.key))].sort();
}

/**
 * Assembles the quotable catalog of every vertical.
 *
 * @param input.planVersions - Current, sellable versions of public plans, in rank order
 * @param input.addonVersions - Add-on versions with a product that is not retired
 * @returns The catalog by vertical
 */
export function buildProposalCatalog({
    planVersions,
    addonVersions
}: {
    readonly planVersions: readonly ProposalPlanVersionRow[];
    readonly addonVersions: readonly ProposalAddonVersionRow[];
}): ProposalCatalog {
    const vertical = (name: VerticalEnum): ProposalCatalogVertical => {
        const plans = planVersions.filter((row) => row.vertical === name).map(toPlan);
        const complements = addonVersions
            .filter((row) => isEligibleComplement(row, name))
            .map(toComplement);
        const granting = [...plans, ...complements];
        return {
            plans,
            complements,
            allowedEntitlementKeys: keysOf(granting.flatMap((source) => source.entitlements)),
            allowedLimitKeys: keysOf(granting.flatMap((source) => source.limits)),
            meteredEntitlementKeys: keysOf(
                plans.flatMap((plan) => plan.entitlements).filter(({ quota }) => quota !== null)
            )
        };
    };

    return {
        [VerticalEnum.ACCOMMODATION]: vertical(VerticalEnum.ACCOMMODATION),
        [VerticalEnum.VENUE]: vertical(VerticalEnum.VENUE),
        [VerticalEnum.EXPERIENCE]: vertical(VerticalEnum.EXPERIENCE),
        [VerticalEnum.TOURIST]: vertical(VerticalEnum.TOURIST),
        [VerticalEnum.PARTNER]: vertical(VerticalEnum.PARTNER)
    };
}

/**
 * One plan version read by id, retired or not.
 *
 * @param input.row - The stored version
 * @returns The version as the draft rules read it
 */
export function toProposalPlanVersion({
    row
}: {
    readonly row: ProposalPlanVersionRow;
}): ProposalPlanVersion {
    return {
        ...toPlan(row),
        vertical: VerticalEnumSchema.parse(row.vertical),
        current: row.current,
        sellable: row.sellable,
        baseEntitlements: row.entitlements.filter((entry) => !isCommercial(entry)),
        baseLimits: row.limits.filter((entry) => !isCommercial(entry))
    };
}
