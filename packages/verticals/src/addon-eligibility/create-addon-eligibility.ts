/**
 * The factory of `addonEligibility` (HOS-2292): the inverse-contract entry that
 * reads the addon version's keys and the owner's plan-only and full effective
 * sets, and answers the eligibility verdict through the pure decision of
 * {@link decideAddonEligibility}.
 *
 * `@repo/verticals` never imports `@repo/db`: the catalog row reader and the
 * owner's business lines arrive as ports, and `billing` + `trials` are the same
 * ports the effective set resolves with.
 */
import {
    type AddonEligibilityArgs,
    AddonEligibilityArgsSchema,
    type AddonEligibilityResponse,
    AddonEligibilityResponseSchema,
    type BillingForVerticals,
    type VerticalsForBilling
} from '@repo/billing-verticals-contract';
import type { BootstrapCoverageReader } from '../coverage/trial-and-base-sources';
import { resolvePlanOnlySet } from '../effective-set/plan-only-set';
import { resolveEffectiveSet } from '../effective-set/resolve-effective-set';
import type { PlanCatalogReader } from '../plan-catalog/catalog-reader';
import { AddonEffectsUnavailableError, CatalogVersionNotFoundError } from '../plan-catalog/errors';
import { decideAddonEligibility } from './decide-addon-eligibility';

/** Reads the business lines of the owner's live listings of one vertical. */
export interface AddonEligibilityBusinessLinesPort {
    /** The business lines of every live (non-deleted) listing the owner has in the vertical. */
    findOwnerBusinessLines(args: {
        readonly userId: string;
        readonly vertical: string;
        /** HOS-2669: only this listing's business lines (a per-listing add-on). */
        readonly listingId?: string;
    }): Promise<readonly string[]>;
}

/** Sorted, de-duplicated key names of an effect list. */
function sortedKeys(keys: readonly string[]): string[] {
    return [...new Set(keys)].sort();
}

/**
 * Builds `addonEligibility` over a catalog reader, the billing coverage and
 * trial ports, and a business-lines port.
 *
 * @param args - The ports the decision reads through.
 * @returns `{ addonEligibility }`, the plan catalog part of {@link VerticalsForBilling}.
 */
export function createAddonEligibility(args: {
    readonly reader: PlanCatalogReader;
    readonly billing: Pick<BillingForVerticals, 'coverage'>;
    readonly trials: Pick<BootstrapCoverageReader, 'findTrial'>;
    readonly businessLines: AddonEligibilityBusinessLinesPort;
}): Pick<VerticalsForBilling, 'addonEligibility'> {
    const { reader, billing, trials, businessLines } = args;

    return {
        async addonEligibility(input: AddonEligibilityArgs): Promise<AddonEligibilityResponse> {
            const { userId, addonVersionId, vertical, listingId } =
                AddonEligibilityArgsSchema.parse(input);
            const version = await reader.findAddonVersion({ id: addonVersionId });
            if (!version) {
                throw new CatalogVersionNotFoundError({
                    kind: 'addon_version',
                    id: addonVersionId
                });
            }
            if (!reader.findAddonVersionEffects) throw new AddonEffectsUnavailableError();
            const effects = await reader.findAddonVersionEffects({ id: addonVersionId });
            const entitlementKeys = sortedKeys(effects.entitlements.map((effect) => effect.key));
            const limitKeys = sortedKeys(effects.limits.map((effect) => effect.key));
            if (entitlementKeys.length === 0 && limitKeys.length === 0) {
                return AddonEligibilityResponseSchema.parse({ eligible: true });
            }
            const [planOnly, effectiveSet] = await Promise.all([
                resolvePlanOnlySet({ reader, billing, trials, userId, vertical }),
                resolveEffectiveSet({ reader, billing, trials, userId, vertical })
            ]);
            const effective = new Map(
                effectiveSet.entries.map(({ key, value }) => [key, value] as const)
            );
            const ownerBusinessLines = await businessLines.findOwnerBusinessLines({
                userId,
                vertical,
                ...(listingId === undefined ? {} : { listingId })
            });
            return AddonEligibilityResponseSchema.parse(
                decideAddonEligibility({
                    vertical,
                    entitlementKeys,
                    limitKeys,
                    planOnly,
                    effective,
                    ownerBusinessLines
                })
            );
        }
    };
}
