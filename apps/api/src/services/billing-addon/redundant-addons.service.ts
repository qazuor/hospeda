/**
 * Which live add-on packs no longer help their owner (HOS-3205). Orchestrates the
 * pure decision of `@repo/verticals` over ports, so the reads stay in the ports
 * file and this logic is testable without a database.
 *
 * It only reports. No function here cancels or alters a charge: the owner cancels
 * through the existing withdrawal route.
 */
import type { RedundantAddonReason } from '@repo/schemas';
import { decideRedundantAddons, type RedundantAddonCandidate } from '@repo/verticals';

/** One live recurring pack with what the decision needs. */
export interface LivePack {
    readonly addonInstanceId: string;
    readonly addonVersionId: string;
    readonly slug: string;
    readonly name: string;
    readonly targetName: string | null;
    readonly vertical: string;
    readonly createdAt: Date;
    /** Business lines of the listing the pack serves, or of the owner's listings in the vertical. */
    readonly businessLines: readonly string[];
}

/** The plan the owner is on in one vertical, and the one it replaced. */
export interface PlanContext {
    /** Folded plan-only set (no add-on sources). */
    readonly planOnly: ReadonlyMap<string, number>;
    /** Limits of the plan the owner moved away from, with when that change closed. */
    readonly previous?: {
        readonly limits: ReadonlyMap<string, number>;
        readonly changedAt: Date;
    };
}

/** Reads the service depends on. */
export interface RedundantAddonsPorts {
    readonly readLivePacks: (input: { readonly userId: string }) => Promise<readonly LivePack[]>;
    readonly readPackEffects: (input: { readonly addonVersionId: string }) => Promise<{
        readonly entitlementKeys: readonly string[];
        readonly limits: readonly { readonly key: string; readonly amount: number }[];
    }>;
    /** `null` when the owner has no live principal subscription in the vertical. */
    readonly readPlanContext: (input: {
        readonly userId: string;
        readonly vertical: string;
    }) => Promise<PlanContext | null>;
}

/** A pack that stopped helping its owner, with display data. */
export interface RedundantPack {
    readonly addonInstanceId: string;
    readonly slug: string;
    readonly name: string;
    readonly targetName: string | null;
    readonly vertical: string;
    readonly reason: RedundantAddonReason;
    /** When the plan change that explains a `PLAN_COVERS` verdict took effect; `null` without one. */
    readonly planChangedAt: Date | null;
}

/**
 * Finds the owner's live packs that no longer help them.
 *
 * @param input.userId - The owner.
 * @param input.ports - The reads.
 * @returns The redundant packs in acquisition order; empty when every pack still helps.
 */
export async function findRedundantPacks(input: {
    readonly userId: string;
    readonly ports: RedundantAddonsPorts;
}): Promise<readonly RedundantPack[]> {
    const { userId, ports } = input;
    const live = await ports.readLivePacks({ userId });
    const byVertical = new Map<string, LivePack[]>();
    for (const pack of live)
        byVertical.set(pack.vertical, [...(byVertical.get(pack.vertical) ?? []), pack]);

    const redundant: RedundantPack[] = [];
    for (const [vertical, packs] of byVertical) {
        const plan = await ports.readPlanContext({ userId, vertical });
        if (!plan) continue;
        const candidates: RedundantAddonCandidate[] = [];
        for (const pack of packs) {
            const effects = await ports.readPackEffects({ addonVersionId: pack.addonVersionId });
            candidates.push({
                addonInstanceId: pack.addonInstanceId,
                entitlementKeys: effects.entitlementKeys,
                limits: effects.limits,
                boughtBeforePlanChange:
                    plan.previous !== undefined &&
                    pack.createdAt.getTime() < plan.previous.changedAt.getTime(),
                businessLines: pack.businessLines
            });
        }
        const verdicts = decideRedundantAddons({
            vertical,
            packs: candidates,
            planOnly: plan.planOnly,
            previousPlanLimits: plan.previous?.limits
        });
        for (const verdict of verdicts) {
            const pack = packs.find(
                (candidate) => candidate.addonInstanceId === verdict.addonInstanceId
            );
            if (!pack) continue;
            redundant.push({
                addonInstanceId: pack.addonInstanceId,
                slug: pack.slug,
                name: pack.name,
                targetName: pack.targetName,
                vertical,
                reason: verdict.reason,
                planChangedAt: plan.previous?.changedAt ?? null
            });
        }
    }
    const order = new Map(live.map((pack, index) => [pack.addonInstanceId, index] as const));
    return redundant.sort(
        (a, b) => (order.get(a.addonInstanceId) ?? 0) - (order.get(b.addonInstanceId) ?? 0)
    );
}
