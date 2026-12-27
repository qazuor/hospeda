import {
    FLOOR_PLAN_ROLE,
    getCatalogKey,
    NON_SELLABLE_PLAN_ROLES,
    PRE_TRIAL_PLAN_ROLE,
    ServiceErrorCode,
    TRIAL_PLAN_ROLE,
    VERTICAL_ACTIVATION_KEY,
    VerticalEnum
} from '@repo/schemas';
import { isMeteredEntitlement } from '@repo/verticals';
import { ServiceError } from '../../types';
import {
    CYCLE_MINIMUM_DAYS,
    FLOOR_REQUIRED_KEYS,
    PLAN_PUBLICATION_REJECTIONS,
    TOURIST_FLOOR_EXCEPTION,
    TRIAL_OVERRIDE_LIMIT_KEYS_BY_VERTICAL
} from './plan-publication.rejections.js';
import type { PublicationContext } from './plan-publication.types.js';

/**
 * The G-R3 validation plus the sellable-role and trial-effects invariants of
 * action 18 (HOS-1436, piece V2, AC:V2:7). Each cause throws its OWN message;
 * the route maps `VALIDATION_ERROR` to HTTP 400.
 */

/**
 * The highest-rank accommodation plan that would be on sale after this publication, with the
 * entitlement keys the other plans on sale grant and it does not (HOS-55, AC-19.5).
 *
 * It looks at the catalog as it would be LEFT, so it also catches a lower plan that gains a key
 * the top one lacks, and the retirement of the top plan. A version that is not sellable never
 * counts. Only accommodation has several families under one trial; the other verticals keep
 * publishing as before.
 */
function findTopRankGap(input: {
    readonly context: PublicationContext;
}): { readonly plan: string; readonly keys: readonly string[] } | null {
    const { catalog, content, planId, role, vertical } = input.context;
    if (vertical !== VerticalEnum.ACCOMMODATION || role !== null) return null;
    const onSale = catalog
        .filter((plan) => plan.role === null)
        .flatMap((plan) => {
            if (plan.id === planId) {
                return content.sellable
                    ? [
                          {
                              name: plan.name,
                              rank: content.rank,
                              keys: content.entitlements.map((item) => item.key)
                          }
                      ]
                    : [];
            }
            return plan.currentVersion?.sellable
                ? [{ name: plan.name, rank: plan.currentVersion.rank, keys: plan.entitlementKeys }]
                : [];
        })
        .sort((left, right) => right.rank - left.rank);
    const [top, ...others] = onSale;
    if (!top) return null;
    const granted = new Set(top.keys);
    const missing = new Set(others.flatMap(({ keys }) => keys.filter((key) => !granted.has(key))));
    return missing.size === 0 ? null : { plan: top.name, keys: [...missing].sort() };
}

/** Whether a key's class marks it commercial. */
function isCommercialKey(input: { key: string; keyClasses: ReadonlyMap<string, string> }): boolean {
    return input.keyClasses.get(input.key) === 'COMMERCIAL';
}

/**
 * Validates a publication. Throws a `VALIDATION_ERROR` on the FIRST cause it
 * finds, in the order the AC lists them.
 *
 * Cause (a) covers only `pre_trial` and `floor` — the two non-sellable plans
 * that are not the trial plan (the trial plan's entitlements are derived, never
 * stored), per `G-R3` (04-catalogos.md:7813-7821, V2.md:507-520).
 */
export function validatePublication(input: { context: PublicationContext }): void {
    const {
        content,
        role,
        activationEvent,
        catalog,
        planId,
        keyClasses,
        previousCycles,
        vertical
    } = input.context;
    const entitlementKeys = content.entitlements.map((item) => item.key);
    const reject = (message: string): never => {
        throw new ServiceError(ServiceErrorCode.VALIDATION_ERROR, message);
    };

    // A plan of a non-sellable role publishes only non-sellable versions.
    if (role !== null && content.sellable) {
        reject(PLAN_PUBLICATION_REJECTIONS.sellableNonSellableRole);
    }

    // A trial plan derives its entitlements: it never stores them
    // (V2.md:412-416,457-462). Its own message, NOT G-R3(a).
    if (role === TRIAL_PLAN_ROLE && content.entitlements.length > 0) {
        reject(PLAN_PUBLICATION_REJECTIONS.trialStoresEffects);
    }

    // HOS-2783: a key counted over the trial window (`trial_period`) is only
    // accepted on a version of the trial plan. Any other plan is rejected with
    // its own message.
    if (
        role !== TRIAL_PLAN_ROLE &&
        content.limits.some(
            (item) => getCatalogKey({ key: item.key })?.countingWindow === 'trial_period'
        )
    ) {
        reject(PLAN_PUBLICATION_REJECTIONS.trialWindowOutsideTrialPlan);
    }

    // A trial plan accepts limits only from the closed override list
    // (Coord-22, DEC-TRIAL-001, HOS-2783). If the vertical has no override
    // list, any limit is rejected.
    if (role === TRIAL_PLAN_ROLE && content.limits.length > 0) {
        const allowedKeys: readonly string[] =
            TRIAL_OVERRIDE_LIMIT_KEYS_BY_VERTICAL[
                vertical as keyof typeof TRIAL_OVERRIDE_LIMIT_KEYS_BY_VERTICAL
            ] ?? [];
        const outside = content.limits.some((item) => !allowedKeys.includes(item.key));
        if (outside) {
            reject(PLAN_PUBLICATION_REJECTIONS.trialLimitOutsideOverrides);
        }
    }

    // (a) the two non-sellable plans that are not the trial plan grant no
    // commercial key and no metered entitlement. "Metered" is decided by
    // `@repo/verticals` (`isMeteredEntitlement`), the single definition of the
    // program, not by a rule of this module (HOS-1654).
    //
    // Exception: DO for the Tourist floor replaces the (a) rule. When
    // `role === 'floor'` and `vertical === 'tourist'`, each entitlement must
    // match TOURIST_FLOOR_EXCEPTION exactly, and each COMMERCIAL limit must be
    // in the exception with the matching value; anything else falls through to
    // the always-rule below.
    if (role !== null && NON_SELLABLE_PLAN_ROLES.includes(role)) {
        const isTouristFloor = role === FLOOR_PLAN_ROLE && vertical === VerticalEnum.TOURIST;

        if (isTouristFloor) {
            // Validate entitlements against the exception for COMMERCIAL/measured
            // keys. BASE keys (subscribe_to_plan, recover_own_listing) are not in
            // the exception but are neither COMMERCIAL nor measured, so they pass
            // the always-rule below.
            const expectedEntitlements = TOURIST_FLOOR_EXCEPTION.entitlements;
            for (const item of content.entitlements) {
                const isCommercial = isCommercialKey({ key: item.key, keyClasses });
                const isMeasured = isMeteredEntitlement({
                    planQuota: item.planQuota,
                    trialQuota: item.trialQuota
                });
                if (isCommercial || isMeasured) {
                    // Must be in the exception with exact match.
                    const match = expectedEntitlements.find((e) => {
                        if (e.key !== item.key) return false;
                        // Non-measured exception entries (save_favorites,
                        // write_reviews) reject any quota on the request.
                        if (!('planQuota' in e)) {
                            return item.planQuota == null && item.trialQuota == null;
                        }
                        // Measured exception entries: both quotas must match.
                        if (e.planQuota !== item.planQuota) return false;
                        if (e.trialQuota !== item.trialQuota) return false;
                        return true;
                    });
                    if (!match) {
                        reject(PLAN_PUBLICATION_REJECTIONS.extraKey);
                    }
                }
            }
            // Validate limits: COMMERCIAL keys must be in the exception with
            // the exact value.
            const expectedLimits = TOURIST_FLOOR_EXCEPTION.limits;
            for (const item of content.limits) {
                if (isCommercialKey({ key: item.key, keyClasses })) {
                    const match = expectedLimits.find(
                        (e) => e.key === item.key && e.value === item.value
                    );
                    if (!match) {
                        reject(PLAN_PUBLICATION_REJECTIONS.extraKey);
                    }
                }
            }
            // The Tourist floor MUST include the complete DO list — not a
            // subset. The missing-key text has a single source, the
            // `touristFloorMissingExceptionKey` constant.
            const requestEntitlementKeys = new Set(content.entitlements.map((e) => e.key));
            const requestLimitKeys = new Map(content.limits.map((e) => [e.key, e.value]));
            const missingExceptionKey = (key: string): string =>
                PLAN_PUBLICATION_REJECTIONS.touristFloorMissingExceptionKey.replace('[clave]', key);
            for (const exp of expectedEntitlements) {
                if (!requestEntitlementKeys.has(exp.key)) {
                    reject(missingExceptionKey(exp.key));
                }
            }
            for (const exp of expectedLimits) {
                if (!requestLimitKeys.has(exp.key)) {
                    reject(missingExceptionKey(exp.key));
                }
            }
        } else {
            // Always rule: no commercial key, no metered entitlement.
            const commercialEntitlement = content.entitlements.some(
                (item) =>
                    isCommercialKey({ key: item.key, keyClasses }) ||
                    isMeteredEntitlement({ planQuota: item.planQuota, trialQuota: item.trialQuota })
            );
            const commercialLimit = content.limits.some((item) =>
                isCommercialKey({ key: item.key, keyClasses })
            );
            if (commercialEntitlement || commercialLimit) {
                reject(PLAN_PUBLICATION_REJECTIONS.extraKey);
            }
        }
    }

    // (b) the floor version grants "subscribe_to_plan" and "recover_own_listing".
    if (role === FLOOR_PLAN_ROLE) {
        const missing = FLOOR_REQUIRED_KEYS.some((key) => !entitlementKeys.includes(key));
        if (missing) reject(PLAN_PUBLICATION_REJECTIONS.floorKeyMissing);
    }

    // (c) the activation capability holds "if and only if".
    if (role === PRE_TRIAL_PLAN_ROLE) {
        const grantsActivation = entitlementKeys.includes(VERTICAL_ACTIVATION_KEY);
        const trialPlan = catalog.find((plan) => plan.role === TRIAL_PLAN_ROLE);
        const trialDaysPositive = (trialPlan?.currentVersion?.trialDays ?? 0) > 0;
        const expected = activationEvent != null && trialDaysPositive;
        if (grantsActivation !== expected) {
            reject(PLAN_PUBLICATION_REJECTIONS.activationIff);
        }
    }

    // (d) no trial or non-sellable version inherits Turista VIP.
    if (role !== null && content.inheritsTouristVip) {
        reject(PLAN_PUBLICATION_REJECTIONS.vipInheritance);
    }

    // (e) a sellable, current version repeats no rank in the vertical.
    if (role === null && content.sellable) {
        const repeated = catalog.some(
            (plan) =>
                plan.id !== planId &&
                plan.currentVersion != null &&
                plan.currentVersion.sellable &&
                plan.currentVersion.rank === content.rank
        );
        if (repeated) reject(PLAN_PUBLICATION_REJECTIONS.duplicateRank);
    }

    // (e') the highest-rank plan left on sale grants every entitlement of the others.
    const topRankGap = findTopRankGap({ context: input.context });
    if (topRankGap) {
        reject(
            PLAN_PUBLICATION_REJECTIONS.topRankMissingEntitlements
                .replace('[plan]', () => topRankGap.plan)
                .replace('[claves]', () => topRankGap.keys.join(', '))
        );
    }

    // (f) every plan of the vertical keeps exactly one current version. The
    // target plan is about to receive the version being published.
    const planWithoutCurrent = catalog.some(
        (plan) => plan.id !== planId && plan.currentVersion == null
    );
    if (planWithoutCurrent) reject(PLAN_PUBLICATION_REJECTIONS.planWithoutCurrent);

    // (g) a trial plan never crosses zero trial days in either direction.
    if (role === TRIAL_PLAN_ROLE && input.context.previous != null) {
        const wasPositive = input.context.previous.trialDays > 0;
        const isPositive = content.trialDays > 0;
        if (wasPositive !== isPositive) reject(PLAN_PUBLICATION_REJECTIONS.trialDaysFlip);
    }

    // (h) the grace is strictly shorter than the shortest cycle the version offers.
    // The cycles come from the request, else from the current version's billing
    // options; with neither, (h) does not apply.
    const cycles = content.cycles ?? previousCycles;
    if (cycles != null && cycles.length > 0) {
        const shortest = Math.min(...cycles.map((cycle) => CYCLE_MINIMUM_DAYS[cycle]));
        if (content.graceDays >= shortest) {
            reject(PLAN_PUBLICATION_REJECTIONS.graceNotShorter);
        }
    }
}
