/**
 * @file plan-change-reductions.ts
 * @description What the owner stops having with another plan, for the plan-change confirmation:
 * the caps that go down and the features that leave. Everything comes from the public plan
 * catalog, so a plan re-scoped in admin changes the list with no edit here.
 */
import type { PublicPlanCatalogResponse } from '@repo/schemas';
import { computePlanDelta } from '@/components/billing/plan-card-delta';
import {
    formatLimitValue,
    getDisplayFeatures,
    getLimitName,
    type PricingAudience
} from '@/lib/billing-i18n';
import type { TranslationFn } from '@/lib/i18n';

type CatalogPlan = PublicPlanCatalogResponse['plans'][number];

/**
 * Lists what the target plan has less of than the current one.
 *
 * It is the upgrade delta read backwards: whatever the current plan adds on top of the target
 * is what the change takes away.
 *
 * @param input.current - The plan the subscription is on.
 * @param input.target - The chosen plan.
 * @param input.audience - Pricing audience of the vertical, for the feature names.
 * @param input.intlLocale - BCP-47 tag for number formatting.
 * @param input.t - Translator.
 * @returns One line per reduction, caps first; empty when nothing is reduced.
 */
export function buildPlanReductions({
    current,
    target,
    audience,
    intlLocale,
    t
}: {
    readonly current: CatalogPlan;
    readonly target: CatalogPlan;
    readonly audience: PricingAudience;
    readonly intlLocale: string;
    readonly t: TranslationFn;
}): readonly string[] {
    const delta = computePlanDelta({ plan: current, previous: target });
    const caps = delta.limitChanges
        .filter((change) => change.isUnlimited || change.value > 0)
        .map((change) => {
            const format = (value: number, isUnlimited: boolean) =>
                formatLimitValue({ limitKey: change.key, value, isUnlimited, intlLocale, t });
            return t('account.subscription.mine.planChange.preview.reducedLimit', undefined, {
                name: getLimitName({ key: change.key, t }),
                from: format(change.value, change.isUnlimited),
                to: format(change.previousValue ?? 0, false)
            });
        });
    const lost = getDisplayFeatures({ keys: delta.addedEntitlements, audience, t }).map(
        (feature) => feature.label
    );
    const lostVip =
        current.inheritsTouristVip && !target.inheritsTouristVip && audience !== 'tourist'
            ? [t('pricing.group.touristVip')]
            : [];
    return [
        ...caps,
        ...[...lost, ...lostVip].map((name) =>
            t('account.subscription.mine.planChange.preview.lostFeature', undefined, { name })
        )
    ];
}
