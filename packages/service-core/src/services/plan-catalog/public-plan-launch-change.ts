/**
 * What publishing a version of a PUBLIC plan adds to it or raises in it (HOS-2211, D45, AC-17.2).
 * Pure: it is the admin's own way to say what `propagateAdditionsToPrivatePlans` receives.
 */
import type { PlanVersionContentInput } from '@repo/schemas';
import type { VersionEffects } from './plan-publication.types.js';
import type { PublicPlanChange } from './private-plan-additions.js';

const quotaToNumber = (quota: number | null): number => quota ?? Number.POSITIVE_INFINITY;

/**
 * Compares the content being published with the version it replaces. A key that is new, a limit
 * that is higher and a quota that is higher (or no longer capped) are listed; whatever the version
 * removes or lowers is not, because a private plan never loses anything by it.
 *
 * @param input.previous - The effects of the version being replaced; empty for a first version
 * @param input.content - The content being published
 * @returns The change, or `null` when the publication adds and raises nothing
 */
export function resolvePublicPlanChange(input: {
    readonly previous: VersionEffects;
    readonly content: Pick<PlanVersionContentInput, 'entitlements' | 'limits'>;
}): PublicPlanChange | null {
    const { previous, content } = input;
    const quotas = new Map(previous.entitlements.map((row) => [row.key, row.planQuota]));
    const values = new Map(previous.limits.map((row) => [row.key, row.value]));
    const entitlements = content.entitlements.flatMap((row) => {
        const planQuota = row.planQuota ?? null;
        const previousQuota = quotas.get(row.key);
        if (previousQuota === undefined) return [{ key: row.key, planQuota }];
        // An entitlement without a cap has nothing left to raise.
        if (previousQuota === null || quotaToNumber(planQuota) <= previousQuota) return [];
        return [{ key: row.key, planQuota, previousQuota }];
    });
    const limits = content.limits.flatMap(({ key, value }) => {
        const previousValue = values.get(key);
        if (previousValue === undefined) return [{ key, value }];
        return value > previousValue ? [{ key, value, previousValue }] : [];
    });
    return entitlements.length + limits.length > 0 ? { entitlements, limits } : null;
}

/**
 * Whether the content being published takes something away from the version it replaces: a key
 * that is gone, or a limit or quota that is lower. Private plans keep their own values then.
 *
 * @param input.previous - The effects of the version being replaced; empty for a first version
 * @param input.content - The content being published
 */
export function publicationRemovesOrLowers(input: {
    readonly previous: VersionEffects;
    readonly content: Pick<PlanVersionContentInput, 'entitlements' | 'limits'>;
}): boolean {
    const { previous, content } = input;
    const quotas = new Map(
        content.entitlements.map((row) => [row.key, quotaToNumber(row.planQuota ?? null)])
    );
    const values = new Map(content.limits.map(({ key, value }) => [key, value]));
    return (
        previous.entitlements.some((row) => {
            const next = quotas.get(row.key);
            return next === undefined || next < quotaToNumber(row.planQuota);
        }) || previous.limits.some((row) => (values.get(row.key) ?? -1) < row.value)
    );
}
