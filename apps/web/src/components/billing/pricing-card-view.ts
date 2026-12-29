/**
 * @file pricing-card-view.ts
 * @description Turns the plan payloads into everything the pricing grid renders:
 * one view model per card, plus the single figure the billing-interval toggle
 * advertises.
 *
 * ## Why this is not in the component's frontmatter
 *
 * It used to be, and that is a trap worth documenting rather than rediscovering.
 * `astro check` type-checks `.astro` files by converting them to TSX, and past a
 * certain amount of inference inside one frontmatter it silently gives up on the
 * component's own props: `Astro.props` resolves to `Record<string, any>`, every
 * destructured prop becomes `any`, and the errors it does report are a handful
 * of "Parameter implicitly has an 'any' type" on map callbacks — pointing
 * everywhere except at the cause. It is not a threshold anyone can see: adding
 * five `const` label lookups and a few fields to the object each card returns
 * was enough to cross it, while the same code in a `.ts` module is fine.
 *
 * Bisected on 2026-08-31 against `PricingCardsGrid.astro`. Keeping the build
 * here has two payoffs: the frontmatter stays small enough that props inference
 * holds, and the logic becomes unit-testable (an `.astro` file cannot be
 * rendered under Vitest, so anything left inline can only ever be asserted by
 * reading its source text).
 *
 * It does NOT bring the component under the repo's 500-line ceiling — that file
 * is ~1000 lines and is now almost entirely scoped CSS, which cannot move out
 * of it (Astro scopes styles to the component that declares the markup). That
 * overrun predates this change and is still open.
 *
 * **Do not move this back into the frontmatter.**
 */

import {
    computeAnnualSavingPercent,
    resolveBestAnnualSavingPercent
} from '@/components/billing/annual-saving';
import type { PlanDelta } from '@/components/billing/plan-card-delta';
import { computePlanDelta, computePlanDeltas } from '@/components/billing/plan-card-delta';
import type {
    PricingCardItem,
    PricingCardLimitItem
} from '@/components/billing/pricing-card-items';
import { buildPricingCardItems } from '@/components/billing/pricing-card-items';
import { groupPlansByFamily, type PlanWithFamily } from '@/lib/billing/plan-families';
import type { TouristVipBenefitKeys } from '@/lib/billing/tourist-vip-benefits';
import type { PricingAudience } from '@/lib/billing-i18n';
import {
    formatLimitValue,
    getDisplayFeatures,
    getLimitHelp,
    getLimitName,
    getPlanDescription,
    getPlanName,
    getPlanRecommendedFor,
    getPlanTierName
} from '@/lib/billing-i18n';
import type { TranslationFn } from '@/lib/i18n';

/**
 * Minimal plan shape the grid needs. Decoupled from `PlanDefinition` so it works
 * with the runtime endpoint response (`PublicPlanData` from
 * `@/lib/billing/fetch-plans`).
 *
 * `limits` is REQUIRED (HOS-943). It used to be excluded with the note that the
 * grid "does not render limits — only entitlements", and that omission is
 * exactly what the cumulative delta could not survive: several tiers in this
 * catalogue differ ONLY in their numeric caps, so a card built from entitlements
 * alone renders "everything in Basic, plus:" followed by nothing. The shape is
 * `Record<key, value>` — the legacy QZPay storage format, which is what the public
 * endpoint returns — not `LimitDefinition[]`.
 */
export interface PricingPlan extends PlanWithFamily {
    /** Catalog plan id, matched against a permanent grant (HOS-2665). */
    readonly id?: string;
    readonly planVersionId?: string;
    readonly billingOptions?: { readonly monthly: string; readonly annual: string | null };
    readonly slug: string;
    readonly name: string;
    readonly description: string;
    readonly monthlyPriceArs: number;
    readonly annualPriceArs: number | null;
    readonly hasTrial: boolean;
    readonly trialDays: number;
    readonly sortOrder: number;
    readonly isActive: boolean;
    readonly inheritsTouristVip: boolean;
    /** Entitlement keys (string values matching EntitlementKey). */
    readonly entitlements: readonly string[];
    /** Numeric caps as a key -> value map; unlimited uses the catalog sentinel. */
    readonly limits: Readonly<Record<string, number>>;
}

/** Everything ONE card renders, already localized and formatted. */
export interface PricingCardView {
    readonly plan: PricingPlan;
    /**
     * The raw computed annual saving, kept so the toggle badge can take the best
     * of them without re-deriving the rule.
     */
    readonly savingPercent: number | null;
    /** Name shown on the card: the tier inside the plan's group (`getPlanTierName`). */
    readonly name: string;
    /** Full plan name, for text that stands outside the group (checkout confirmations). */
    readonly fullName: string;
    readonly description: string;
    readonly recommendedFor: string;
    readonly monthlyFormatted: string;
    readonly hasAnnualPrice: boolean;
    readonly annualFormatted: string;
    /**
     * What the price block shows once ANNUAL is selected.
     *
     * Three cases, and the third one is why this is a discriminator rather than
     * the bare `hasAnnualPrice` boolean the template used to branch on:
     *
     * - `'price'` — the tier has a real annual price; show it with `/año`.
     * - `'free'` — the tier costs nothing, so it costs nothing per year either.
     *   A price of zero has no cadence, which is exactly why the MONTHLY branch
     *   has always rendered `freeLabel` here instead of "$0"; the annual branch
     *   only ever asked whether an annual price existed and printed "solo plan
     *   mensual" over the free tier — copy that means nothing about a $0 plan
     *   and, worse, invents a limitation it does not have.
     * - `'monthlyOnly'` — a PAID tier that is not sold by the year. This is the
     *   only case the notice was ever describing.
     */
    readonly annualDisplay: 'price' | 'free' | 'monthlyOnly';
    /** The "ahorrá N%" line, shown only once annual is selected. Empty when none. */
    readonly savingLabel: string;
    /** The "pagando por año ahorrás N%" hint, shown while MONTHLY is selected. */
    readonly annualHintLabel: string;
    /** Id of this card's hidden selection radio. */
    readonly selectId: string;
    /** Accessible name of that radio. */
    readonly selectAriaLabel: string;
    /** The summary the card shows up front. */
    readonly visibleItems: readonly PricingCardItem[];
    /** The remainder, behind the "ver todo" disclosure. Empty means no disclosure. */
    readonly hiddenItems: readonly PricingCardItem[];
    /** "Ver todo lo que incluye (N más)". */
    readonly seeAllLabel: string;
    /** "Todo lo del plan X, más:" or the neutral "Este plan incluye:". */
    readonly deltaHeading: string;
}

/** The whole grid: its cards plus the figure the toggle advertises. */
export interface PricingCardsView {
    readonly cards: readonly PricingCardView[];
    /**
     * The best annual discount among the rendered tiers, or `null` when not one
     * of them has a valid annual price — in which case the toggle shows no badge
     * rather than an invented number.
     */
    readonly maxAnnualSavingPercent: number | null;
}

/** Inputs the build needs; all of them already resolved by the page. */
export interface BuildPricingCardViewsInput {
    /**
     * Tiers to render, ALREADY ordered by `sortOrder` — which is what
     * `filterPlansByCategory` returns. The order is load-bearing, not cosmetic:
     * each card is diffed against the one before it.
     */
    readonly plans: ReadonlyArray<PricingPlan>;
    /** Audience of the page — commercial cards collapse inherited Tourist VIP benefits. */
    readonly audience: PricingAudience;
    /** BCP-47 locale for `Intl` number formatting. */
    readonly intlLocale: string;
    readonly t: TranslationFn;
    readonly touristVipBenefits: TouristVipBenefitKeys | null;
}

/**
 * Format ARS cents as a locale-aware currency string.
 *
 * @param input - Wrapper object.
 * @param input.cents - Amount in ARS cents.
 * @param input.intlLocale - BCP-47 locale.
 * @returns The formatted amount, falling back to a plain `$` string when the
 *   runtime rejects the locale.
 */
function formatPriceArs(input: { readonly cents: number; readonly intlLocale: string }): string {
    const { cents, intlLocale } = input;
    const pesos = cents / 100;
    try {
        return new Intl.NumberFormat(intlLocale, {
            style: 'currency',
            currency: 'ARS',
            maximumFractionDigits: 0,
            minimumFractionDigits: 0
        }).format(pesos);
    } catch {
        return `$${pesos.toLocaleString('es-AR')}`;
    }
}

/**
 * Build the view model for every card in a pricing grid.
 *
 * Nothing here is curated per plan: the bullets come from `computePlanDeltas`
 * (which diffs consecutive tiers), the summary/disclosure split comes from
 * `buildPricingCardItems`, and the annual discount comes from
 * `computeAnnualSavingPercent`. A plan re-priced or re-scoped in admin changes
 * what these cards say with no edit here and none in the locale files.
 *
 * @param input - See {@link BuildPricingCardViewsInput}.
 * @returns One view per plan, positionally aligned with `input.plans`, plus the
 *   best annual saving among them.
 *
 * @example
 * ```ts
 * const { cards, maxAnnualSavingPercent } = buildPricingCardViews({
 *   plans, audience: 'owner', intlLocale: 'es-AR', t
 * });
 * ```
 */
export function buildPricingCardViews(input: BuildPricingCardViewsInput): PricingCardsView {
    const { plans, audience, intlLocale, t, touristVipBenefits } = input;

    const includesEverythingTemplate = t(
        'pricing.includesEverything',
        'Todo lo del plan {plan}, más:'
    );
    const includesAllLabel = t('pricing.includesAll', 'Este plan incluye:');
    const limitLineTemplate = t('pricing.limitLine', '{label}: {value}');
    const annualSavingTemplate = t('pricing.toggle.annualSaving', 'Ahorrá {percent}%');
    const annualHintTemplate = t('pricing.annualHint', 'Pagando por año ahorrás {percent}%');
    const seeAllTemplate = t('pricing.seeAll', 'Ver todo lo que incluye ({count} más)');
    const selectAriaTemplate = t('pricing.select.aria', 'Seleccionar el plan {plan}');
    const freeLabel = t('pricing.noCost');

    const deltas = computePlanDeltas({ plans });

    const cards: PricingCardView[] = [];
    for (let index = 0; index < plans.length; index += 1) {
        const plan = plans[index] as PricingPlan;
        const rawDelta = deltas[index] as PlanDelta;
        const previousPlan = index > 0 ? plans[index - 1] : undefined;

        /**
         * A non-first tier that adds NOTHING on top of the one below it is a
         * catalogue misconfiguration, and "everything in Basic, plus:" over an
         * empty list is the worst possible way to surface it. Fall back to the
         * full offer — literally the first-tier delta, recomputed with no
         * predecessor — so the card keeps selling the plan while the config is
         * wrong.
         */
        const showsDelta = !rawDelta.isFirstTier && !rawDelta.isEmpty && previousPlan !== undefined;
        const delta = showsDelta ? rawDelta : computePlanDelta({ plan });

        const collapseTouristVip: Record<PricingAudience, boolean> = {
            owner: true,
            venue: true,
            experience: true,
            tourist: false,
            partner: false
        };
        /**
         * HOS-2398: the inherited offer is announced from the plan's own flag,
         * even when the tourist catalog read failed (`touristVipBenefits` null).
         * Once the owner plans stop carrying the tourist rows, a card that
         * waited for the key set would say nothing at all about Tourist VIP.
         * Without the key set there is simply nothing to filter.
         */
        const inheritsOffer = collapseTouristVip[audience] && plan.inheritsTouristVip;
        const inheritsBenefits = inheritsOffer && touristVipBenefits != null;
        const touristVipEntitlements = new Set(touristVipBenefits?.entitlements ?? []);
        const touristVipLimits = new Set(touristVipBenefits?.limits ?? []);
        /**
         * The VIP line represents the inherited offer, so its presence follows
         * the inheritance flags rather than matching benefit keys. A full-offer
         * card needs the line; a delta needs it only when the previous tier did
         * not already inherit the VIP offer.
         */
        const hasTouristVipDelta =
            inheritsOffer && (!showsDelta || previousPlan?.inheritsTouristVip !== true);
        /**
         * VIP catalog keys are covered by the group line wherever that line is
         * shown: on a full-offer card, or on a delta against a tier that did not
         * inherit the VIP offer. New VIP-keyed benefits in a delta against an
         * already-inheriting tier are tier-specific additions and stay visible.
         */
        const filtersTouristVipKeys =
            inheritsBenefits && (!showsDelta || previousPlan?.inheritsTouristVip !== true);
        const displayEntitlements = filtersTouristVipKeys
            ? delta.addedEntitlements.filter((key) => !touristVipEntitlements.has(key))
            : delta.addedEntitlements;
        const features = getDisplayFeatures({ keys: displayEntitlements, audience, t });
        const limitLines: PricingCardLimitItem[] = delta.limitChanges
            .filter((change) => !filtersTouristVipKeys || !touristVipLimits.has(change.key))
            // HOS-1799: a cap of 0 means "this tier does not get it", which is not
            // a benefit. Unlimited is excluded from this test on purpose: its
            // sentinel is a huge number, never 0, but stating it keeps the intent.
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

        const leading = hasTouristVipDelta
            ? [
                  {
                      kind: 'feature' as const,
                      id: 'group-tourist-vip',
                      label: touristVipBenefits?.badgeName
                          ? t('pricing.group.touristPlan', undefined, {
                                plan: touristVipBenefits.badgeName
                            })
                          : t('pricing.group.touristVip')
                  }
              ]
            : [];

        const items = buildPricingCardItems({
            features: features.map((feature) => ({
                kind: 'feature',
                id: feature.id,
                label: feature.label
            })),
            limits: limitLines,
            leading
        });

        const hasAnnualPrice = plan.annualPriceArs !== null && plan.annualPriceArs > 0;
        const savingPercent = computeAnnualSavingPercent({ plan });

        /**
         * A tier that costs nothing. Read off the MONTHLY price on purpose: a
         * free tier carries no annual price either (there is nothing to charge
         * for a year), so `annualPriceArs` cannot tell "free" apart from
         * "monthly-only" — which is precisely how the annual branch came to
         * label the free tier "solo plan mensual".
         */
        const isFree = plan.monthlyPriceArs === 0;
        const annualDisplay: PricingCardView['annualDisplay'] = hasAnnualPrice
            ? 'price'
            : isFree
              ? 'free'
              : 'monthlyOnly';

        cards.push({
            plan,
            savingPercent,
            name: getPlanTierName({ plan, t }),
            fullName: getPlanName({ plan, t }),
            description: getPlanDescription({ plan, t }),
            recommendedFor: getPlanRecommendedFor({ plan, audience, t }),
            monthlyFormatted: isFree
                ? freeLabel
                : formatPriceArs({ cents: plan.monthlyPriceArs, intlLocale }),
            hasAnnualPrice,
            annualDisplay,
            /**
             * The free tier reads the SAME label under both cadences, which is
             * the whole point: `monthlyFormatted` and `annualFormatted` agree
             * because a $0 plan does not change with the billing interval.
             */
            annualFormatted: hasAnnualPrice
                ? formatPriceArs({ cents: plan.annualPriceArs as number, intlLocale })
                : isFree
                  ? freeLabel
                  : '',
            savingLabel:
                savingPercent === null
                    ? ''
                    : annualSavingTemplate.replace('{percent}', String(savingPercent)),
            /**
             * The same computed percentage, phrased for the MONTHLY state: the
             * reader has to know an annual discount exists before choosing
             * annual, which `savingLabel` cannot tell them (it only appears once
             * they already switched). A tier with no annual price gets an empty
             * string and renders nothing — never an invented discount.
             */
            annualHintLabel:
                savingPercent === null
                    ? ''
                    : annualHintTemplate.replace('{percent}', String(savingPercent)),
            selectId: `pricing-select-${audience}-${plan.slug}`,
            selectAriaLabel: selectAriaTemplate.replace('{plan}', getPlanName({ plan, t })),
            visibleItems: items.visible,
            hiddenItems: items.hidden,
            seeAllLabel: seeAllTemplate.replace('{count}', String(items.hidden.length)),
            // Only a real previous plan can produce this header; when there is
            // none the card falls back to the neutral "this plan includes:" line
            // (AC-17) — "Todo lo del plan undefined, más:" is unrepresentable.
            deltaHeading: showsDelta
                ? includesEverythingTemplate.replace(
                      '{plan}',
                      getPlanTierName({ plan: previousPlan as PricingPlan, t })
                  )
                : includesAllLabel
        });
    }

    return {
        cards,
        // Taken from the percentages the cards already computed, so "which tiers
        // count" is decided once, by `computeAnnualSavingPercent`, and never
        // restated here.
        maxAnnualSavingPercent: resolveBestAnnualSavingPercent({
            percents: cards.map((card) => card.savingPercent)
        })
    };
}

/** One group of cards: the whole grid, or one family of plans (HOS-55). */
export interface PricingCardGroup {
    /** `PlanFamilyGroup.key`: the group's segment in element ids and in its copy. */
    readonly key: string;
    readonly cards: readonly PricingCardView[];
}

/** Every group of the grid plus the figure the toggle advertises over all of them. */
export interface PricingCardGroupsView {
    readonly groups: readonly PricingCardGroup[];
    readonly maxAnnualSavingPercent: number | null;
}

/**
 * Build the cards of every plan family. Each family is built on its own, so a tier is compared
 * with the one before it IN ITS GROUP and the first complex plan never reads as an extension of
 * the most expensive common one (HOS-55, AC-14.1).
 *
 * @param input - See {@link BuildPricingCardViewsInput}.
 * @returns One group per family present. A catalog of common plans gives a single group.
 */
export function buildPricingCardGroups(input: BuildPricingCardViewsInput): PricingCardGroupsView {
    const views = groupPlansByFamily({ plans: input.plans }).map((group) => ({
        key: group.key,
        ...buildPricingCardViews({ ...input, plans: group.plans })
    }));
    return {
        groups: views.map(({ key, cards }) => ({ key, cards })),
        maxAnnualSavingPercent: resolveBestAnnualSavingPercent({
            percents: views.map((view) => view.maxAnnualSavingPercent)
        })
    };
}
