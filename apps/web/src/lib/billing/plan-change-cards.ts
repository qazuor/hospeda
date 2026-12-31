/**
 * @file plan-change-cards.ts
 * @description View model of the account «Cambiar de plan» offer (HOS-2713): one card per plan,
 * with the price of the selected billing period and what the plan includes.
 *
 * Everything comes from the public plan catalog the offer already reads
 * (`PublicPlanCatalogResponse`): prices from `billingOptions`, inclusions from `entitlements`
 * and `limits`. Nothing about a plan is written here, so a plan re-priced or re-scoped in admin
 * changes the cards with no edit in the code or the locale files. Labels reuse the pricing page
 * vocabulary (`billing-i18n`, `pricing.*`) and its ordering (`plan-card-delta`), and the
 * summary/disclosure split is the pricing card's (`pricing-card-items`), so the two surfaces
 * describe a plan with the same words.
 */

import type { AccommodationFamily, BillingCycle, PublicPlanCatalogResponse } from '@repo/schemas';
import { computePlanDelta } from '@/components/billing/plan-card-delta';
import {
    buildPricingCardItems,
    type PricingCardItem,
    type PricingCardLimitItem
} from '@/components/billing/pricing-card-items';
import { buildPlanReductions } from '@/lib/billing/plan-change-reductions';
import { resolvePlanFamily } from '@/lib/billing/plan-families';
import { getPlanName } from '@/lib/billing/plan-name';
import { SIGNUP_CYCLE_LABEL_KEY } from '@/lib/billing/signup-checkout';
import {
    formatLimitValue,
    getDisplayFeatures,
    getLimitHelp,
    getLimitName,
    type PricingAudience
} from '@/lib/billing-i18n';
import { formatPrice } from '@/lib/format-utils';
import type { SupportedLocale, TranslationFn } from '@/lib/i18n';

/** Billing periods in the order the selector lists them. */
const CYCLE_ORDER: readonly BillingCycle[] = ['monthly', 'quarterly', 'semiannual', 'annual'];

/** Pricing audience (the vocabulary of the pricing cards) of each catalog vertical. */
const AUDIENCE_BY_VERTICAL: Record<PublicPlanCatalogResponse['vertical'], PricingAudience> = {
    accommodation: 'owner',
    venue: 'venue',
    experience: 'experience',
    tourist: 'tourist'
};

/**
 * What a card offers for one option of a plan (HOS-2727):
 * - `current`: the option the subscription is on; nothing to do.
 * - `changePeriod`: the subscription's own plan, in another billing period.
 * - `changePlan`: any option of another plan.
 */
export type PlanChangeActionKind = 'current' | 'changePeriod' | 'changePlan';

/**
 * Classifies an option against the subscription. "Same plan" is plan identity, whatever the
 * billing option: only the option the subscription is anchored to is `current`.
 *
 * @param input.isCurrentPlan - Whether the option belongs to the subscription's own plan.
 * @param input.isCurrentOption - Whether the option is the one the subscription is on.
 * @returns The action the card offers.
 */
export function resolvePlanChangeAction({
    isCurrentPlan,
    isCurrentOption
}: {
    readonly isCurrentPlan: boolean;
    readonly isCurrentOption: boolean;
}): PlanChangeActionKind {
    if (isCurrentOption) return 'current';
    return isCurrentPlan ? 'changePeriod' : 'changePlan';
}

/** One purchasable price of a plan: the plan at one billing period. */
export interface PlanChangeOption {
    /** Billing option id, the value the API receives. */
    readonly id: string;
    readonly cycle: BillingCycle;
    /** Plan, period and price in one line; the confirmation step repeats it. */
    readonly label: string;
    /** The price alone, formatted for the locale. */
    readonly priceText: string;
    /** Whether this is the option the subscription is on right now. */
    readonly isCurrent: boolean;
    /** What choosing this option means for the subscription (HOS-2727). */
    readonly action: PlanChangeActionKind;
    /** Plan name, for the confirmation of a billing-period change. */
    readonly planName: string;
}

/** One card: a plan, what it includes, and its price for each period it is sold in. */
export interface PlanChangePlan {
    readonly slug: string;
    readonly name: string;
    /** What the plan is for (HOS-55); a plan with no family is for common listings. */
    readonly family: AccommodationFamily;
    /** The catalog limits, to compare with what the owner loaded. */
    readonly limits: Readonly<Record<string, number>>;
    /** The summary shown up front. */
    readonly visible: readonly PricingCardItem[];
    /** The remainder, behind a disclosure; empty when the plan fits the summary. */
    readonly hidden: readonly PricingCardItem[];
    /** The plan's prices by period. */
    readonly options: Readonly<Partial<Record<BillingCycle, PlanChangeOption>>>;
    /** Whether the subscription is on this plan, in whatever billing period (HOS-2727). */
    readonly isCurrentPlan: boolean;
    /** The period the subscription pays this plan in; `null` unless this is its plan. */
    readonly currentCycle: BillingCycle | null;
    /** What the owner stops having by moving to this plan; empty for the current one. */
    readonly reductions: readonly string[];
}

/** Everything the offer renders. */
export interface PlanChangeOfferView {
    readonly plans: readonly PlanChangePlan[];
    /** Periods at least one plan is sold in, in selector order. */
    readonly cycles: readonly BillingCycle[];
    /** The period the selector starts on: the subscription's own, else monthly. */
    readonly defaultCycle: BillingCycle;
}

/**
 * The periods at least one of the plans is sold in, in selector order.
 *
 * @param input.plans - The plans shown together
 */
export function cyclesOfPlans({
    plans
}: {
    readonly plans: readonly Pick<PlanChangePlan, 'options'>[];
}): readonly BillingCycle[] {
    return CYCLE_ORDER.filter((cycle) => plans.some((plan) => plan.options[cycle]));
}

/**
 * Builds the offer view from the plan catalog.
 *
 * A plan without a monthly price is left out, as the offer always did, unless the subscription is
 * on it (an annual-only current plan still gets its card, in the period where it exists). The
 * subscription's own option stays in the view, flagged `isCurrent`, so the card of the current plan can say so.
 *
 * @param input.catalog - The parsed public plan catalog of the subscription's vertical.
 * @param input.currentBillingOptionId - The option the subscription is anchored to.
 * @param input.locale - Page locale.
 * @param input.intlLocale - BCP-47 tag for number formatting.
 * @param input.t - Translation function.
 * @returns The plans, the periods to offer and the period to start on.
 */
export function buildPlanChangeOfferView({
    catalog,
    currentBillingOptionId,
    locale,
    intlLocale,
    t
}: {
    readonly catalog: PublicPlanCatalogResponse;
    readonly currentBillingOptionId: string | null;
    readonly locale: SupportedLocale;
    readonly intlLocale: string;
    readonly t: TranslationFn;
}): PlanChangeOfferView {
    const audience = AUDIENCE_BY_VERTICAL[catalog.vertical];
    const limitLineTemplate = t('pricing.limitLine', '{label}: {value}');
    const sold = [...catalog.plans]
        .filter((plan) =>
            plan.billingOptions.some(
                (option) => option.cycle === 'monthly' || option.id === currentBillingOptionId
            )
        )
        .sort((a, b) => a.pricingOrder - b.pricingOrder);

    const subscribedPlan = catalog.plans.find((plan) =>
        plan.billingOptions.some((option) => option.id === currentBillingOptionId)
    );
    const plans = sold.map((plan): PlanChangePlan => {
        const name = getPlanName({
            plan: { slug: plan.slug, name: plan.name, description: plan.description ?? '' },
            t
        });
        // The plan's full offer (no predecessor): a card says what the plan includes, not what it adds.
        const delta = computePlanDelta({ plan });
        const features = getDisplayFeatures({ keys: delta.addedEntitlements, audience, t });
        const limits: PricingCardLimitItem[] = delta.limitChanges
            // A cap of 0 means "this plan does not get it": not a benefit (HOS-1799).
            .filter((change) => change.isUnlimited || change.value !== 0)
            .map((change) => ({
                kind: 'limit',
                id: change.key,
                text: limitLineTemplate
                    .replace('{label}', getLimitName({ key: change.key, t }))
                    .replace(
                        '{value}',
                        formatLimitValue({
                            limitKey: change.key,
                            value: change.value,
                            isUnlimited: change.isUnlimited,
                            intlLocale,
                            t
                        })
                    ),
                help: getLimitHelp({ key: change.key, t })
            }));
        const inheritsTouristVip = plan.inheritsTouristVip && audience !== 'tourist';
        const { visible, hidden } = buildPricingCardItems({
            features: features.map((feature) => ({
                kind: 'feature',
                id: feature.id,
                label: feature.label
            })),
            limits,
            leading: inheritsTouristVip
                ? [
                      {
                          kind: 'feature',
                          id: 'group-tourist-vip',
                          label: t('pricing.group.touristVip')
                      }
                  ]
                : []
        });

        const currentOption = plan.billingOptions.find(
            (option) => option.id === currentBillingOptionId
        );
        const isCurrentPlan = currentOption !== undefined;
        const options: Partial<Record<BillingCycle, PlanChangeOption>> = {};
        for (const option of plan.billingOptions) {
            const priceText = formatPrice({
                amount: option.amount / 100,
                locale,
                showDecimals: option.amount % 100 !== 0
            });
            options[option.cycle] = {
                id: option.id,
                cycle: option.cycle,
                priceText,
                isCurrent: option.id === currentBillingOptionId,
                action: resolvePlanChangeAction({
                    isCurrentPlan,
                    isCurrentOption: option.id === currentBillingOptionId
                }),
                planName: name,
                label: t('account.subscription.mine.planChange.choice', undefined, {
                    plan: name,
                    cycle: t(SIGNUP_CYCLE_LABEL_KEY[option.cycle]),
                    price: priceText
                })
            };
        }
        return {
            slug: plan.slug,
            name,
            family: resolvePlanFamily({ plan }),
            limits: plan.limits,
            visible,
            hidden,
            options,
            isCurrentPlan,
            currentCycle: currentOption?.cycle ?? null,
            reductions:
                subscribedPlan && !isCurrentPlan
                    ? buildPlanReductions({
                          current: subscribedPlan,
                          target: plan,
                          audience,
                          intlLocale,
                          t
                      })
                    : []
        };
    });

    const cycles = cyclesOfPlans({ plans });
    const currentCycle = plans
        .flatMap((plan) => Object.values(plan.options))
        .find((option) => option?.isCurrent)?.cycle;
    const defaultCycle =
        currentCycle && cycles.includes(currentCycle) ? currentCycle : (cycles[0] ?? 'monthly');
    return { plans, cycles, defaultCycle };
}
