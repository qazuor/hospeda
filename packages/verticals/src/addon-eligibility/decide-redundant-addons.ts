/**
 * The pure redundancy decision for live add-on packs (HOS-3205): which packs
 * no longer help their owner after a plan upgrade or a rubro (business line)
 * change. No I/O and no constants: every value arrives from catalog rows
 * (plan limits, pack effects) and from the owner's listings.
 *
 * A pack is redundant when:
 * - `RUBRO_UNUSED`: the rubro of its listing lacks the capability it extends
 *   (the same rule `decideAddonEligibility` applies at purchase, so a pack the
 *   owner could no longer buy is a pack the owner can no longer use); or
 * - `PLAN_COVERS`: the plan alone already gives what the owner had paid for.
 *   For every limit the pack adds, the plan limit is unlimited, or (for a pack
 *   bought before the plan change) `planLimit >= previousPlanLimit + packAmount`.
 *   Every entitlement the pack grants must be granted by the plan too.
 *
 * It only reports. Nothing here, nor in its callers, cancels or alters a charge.
 */
import { isUnlimitedLimit, type RedundantAddonReason } from '@repo/schemas';
import { decideAddonEligibility } from './decide-addon-eligibility';

/** One live pack to evaluate. */
export interface RedundantAddonCandidate {
    readonly addonInstanceId: string;
    /** Entitlement keys the pack's version grants. */
    readonly entitlementKeys: readonly string[];
    /** Limits the pack's version adds on top of the plan. */
    readonly limits: readonly { readonly key: string; readonly amount: number }[];
    /**
     * True when the pack was acquired before the plan change that `previousPlanLimits`
     * describes. A pack bought on the current plan was bought on purpose and is never
     * compared against a plan the owner no longer has.
     */
    readonly boughtBeforePlanChange: boolean;
    /** Business lines of the listing the pack serves (the owner's lines for a pack with no listing). */
    readonly businessLines: readonly string[];
}

/** The input of {@link decideRedundantAddons}. */
export interface DecideRedundantAddonsArgs {
    readonly vertical: string;
    readonly packs: readonly RedundantAddonCandidate[];
    /** The folded plan-only set of the owner in the vertical (no ADDON sources). */
    readonly planOnly: ReadonlyMap<string, number>;
    /** Limits of the plan the owner moved away from, or `undefined` when there was no plan change. */
    readonly previousPlanLimits?: ReadonlyMap<string, number>;
}

/** A pack that stopped helping its owner. */
export interface RedundantAddon {
    readonly addonInstanceId: string;
    readonly reason: RedundantAddonReason;
}

function planCovers(
    pack: RedundantAddonCandidate,
    planOnly: ReadonlyMap<string, number>,
    previousPlanLimits: ReadonlyMap<string, number> | undefined
): boolean {
    if (pack.entitlementKeys.length === 0 && pack.limits.length === 0) return false;
    const entitlementsCovered = pack.entitlementKeys.every((key) => (planOnly.get(key) ?? 0) > 0);
    if (!entitlementsCovered) return false;
    return pack.limits.every(({ key, amount }) => {
        const planLimit = planOnly.get(key);
        if (planLimit === undefined) return false;
        if (isUnlimitedLimit({ value: planLimit })) return true;
        if (!pack.boughtBeforePlanChange || previousPlanLimits === undefined) return false;
        return planLimit >= (previousPlanLimits.get(key) ?? 0) + amount;
    });
}

/**
 * Picks the packs that no longer help their owner.
 *
 * @param args - The vertical, the packs, the plan-only set and the previous plan limits.
 * @returns The redundant packs with their reason, in input order. A pack that still helps is absent.
 */
export function decideRedundantAddons(args: DecideRedundantAddonsArgs): readonly RedundantAddon[] {
    const { vertical, packs, planOnly, previousPlanLimits } = args;
    const redundant: RedundantAddon[] = [];
    for (const pack of packs) {
        // A pack with no known business lines cannot be judged against the rubro: an empty list
        // would read as "the rubro lacks every capability" and flag it falsely.
        const verdict =
            pack.businessLines.length === 0
                ? { eligible: true as const }
                : decideAddonEligibility({
                      vertical,
                      entitlementKeys: pack.entitlementKeys,
                      limitKeys: pack.limits.map(({ key }) => key),
                      planOnly: new Map(),
                      effective: new Map(),
                      ownerBusinessLines: pack.businessLines
                  });
        if (!verdict.eligible && verdict.reason === 'RUBRO_MISMATCH') {
            redundant.push({ addonInstanceId: pack.addonInstanceId, reason: 'RUBRO_UNUSED' });
        } else if (planCovers(pack, planOnly, previousPlanLimits)) {
            redundant.push({ addonInstanceId: pack.addonInstanceId, reason: 'PLAN_COVERS' });
        }
    }
    return redundant;
}
