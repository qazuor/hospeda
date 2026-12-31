import type { AccommodationFamily, BillingCycle } from '@repo/schemas';
import { UnitFitLabel } from '@/components/billing/UnitFitLabel';
import { cyclesOfPlans, type PlanChangePlan } from '@/lib/billing/plan-change-cards';
import type { PlanChangeChoice } from '@/lib/billing/plan-change-offer';
import { groupPlansByFamily } from '@/lib/billing/plan-families';
import { SIGNUP_CYCLE_LABEL_KEY } from '@/lib/billing/signup-checkout';
import { buildUnitFitCopy } from '@/lib/billing/unit-fit';
import type { UnitUsage } from '@/lib/billing/unit-usage';
import { createTranslations, type SupportedLocale } from '@/lib/i18n';
import styles from './PlanChangeOffer.module.css';
import { Button, Disclosure, StatusPill, Tabs } from './ui';

/** Props of {@link PlanChangeCards}. */
export interface PlanChangeCardsProps {
    readonly plans: readonly PlanChangePlan[];
    /** The family of plans on screen; only matters when there is more than one. */
    readonly family: AccommodationFamily;
    readonly onFamilyChange: (family: AccommodationFamily) => void;
    readonly cycle: BillingCycle;
    readonly onCycleChange: (cycle: BillingCycle) => void;
    /** What the owner loaded in complexes and hotels; `null` when it is not known. */
    readonly usage: UnitUsage | null;
    readonly locale: SupportedLocale;
    readonly onChoose: (choice: PlanChangeChoice) => void;
}

/**
 * The plans of the «Cambiar de plan» offer: a tab per family when the catalog sells more than one
 * (HOS-55), a period selector and one card per plan.
 */
export function PlanChangeCards({ plans, family, onFamilyChange, ...rest }: PlanChangeCardsProps) {
    const { t } = createTranslations(rest.locale);
    const groups = groupPlansByFamily({ plans });
    const shown = groups.find((group) => group.family === family) ?? groups[0];
    if (!shown) return null;
    if (groups.length === 1)
        return (
            <PeriodCards
                plans={shown.plans}
                {...rest}
            />
        );
    return (
        <Tabs
            ariaLabel={t('pricing.families.tabsLabel')}
            value={shown.family}
            onValueChange={(next) => onFamilyChange(next as AccommodationFamily)}
            items={groups.map((group) => ({
                id: group.family,
                label: t(`pricing.families.${group.key}.title`),
                panel: (
                    <PeriodCards
                        plans={group.plans}
                        {...rest}
                    />
                )
            }))}
        />
    );
}

/** The period selector over the cards of some plans. */
function PeriodCards({
    plans,
    cycle: chosenCycle,
    onCycleChange,
    usage,
    locale,
    onChoose
}: Omit<PlanChangeCardsProps, 'family' | 'onFamilyChange'>) {
    const { t } = createTranslations(locale);
    const cycles = cyclesOfPlans({ plans });
    // Another family may not be sold in the period picked in this one.
    const cycle = cycles.includes(chosenCycle) ? chosenCycle : (cycles[0] ?? chosenCycle);
    return (
        <Tabs
            variant="segmented"
            ariaLabel={t('account.subscription.mine.planChange.periodAriaLabel')}
            value={cycle}
            onValueChange={(next) => onCycleChange(next as BillingCycle)}
            items={cycles.map((entry) => ({
                id: entry,
                label: t(`account.subscription.mine.planChange.period.${entry}`),
                panel: (
                    <div
                        data-testid="plan-change-options"
                        className={styles.cards}
                    >
                        {plans.map((plan) => (
                            <PlanCard
                                key={plan.slug}
                                plan={plan}
                                cycle={cycle}
                                usage={usage}
                                locale={locale}
                                onChoose={onChoose}
                            />
                        ))}
                    </div>
                )
            }))}
        />
    );
}

/** One plan: name, price for the selected period, what it includes, and the choose action. */
function PlanCard({
    plan,
    cycle,
    usage,
    locale,
    onChoose
}: {
    readonly plan: PlanChangePlan;
    readonly cycle: BillingCycle;
    readonly usage: UnitUsage | null;
    readonly locale: SupportedLocale;
    readonly onChoose: (choice: PlanChangeChoice) => void;
}) {
    const { t } = createTranslations(locale);
    const option = plan.options[cycle];
    // A plan not sold in this period has no price to show: it does not get a card here.
    if (!option) return null;
    const cycleLabel = t(SIGNUP_CYCLE_LABEL_KEY[cycle]);
    const seeAll = t('pricing.seeAll').replace('{count}', String(plan.hidden.length));
    return (
        <article
            className={styles.card}
            data-testid="plan-change-card"
            data-plan-slug={plan.slug}
            data-current={option.isCurrent ? 'true' : undefined}
        >
            <header className={styles.cardHeader}>
                <h5 className={styles.cardName}>{plan.name}</h5>
                {option.isCurrent && (
                    <StatusPill tone="plan">
                        {t('account.subscription.mine.planChange.currentPlan')}
                    </StatusPill>
                )}
            </header>
            <p className={styles.cardPrice}>
                <strong data-testid="plan-change-price">{option.priceText}</strong>{' '}
                <span>{cycleLabel}</span>
            </p>
            <UnitFitLabel copy={buildUnitFitCopy({ usage, limits: plan.limits, locale })} />
            <p className={styles.cardIncludes}>{t('pricing.includesAll')}</p>
            <PlanItems items={plan.visible} />
            {plan.hidden.length > 0 && (
                <Disclosure summary={seeAll}>
                    <PlanItems items={plan.hidden} />
                </Disclosure>
            )}
            {option.action === 'changePeriod' && plan.currentCycle && (
                <p
                    className={styles.cardIncludes}
                    data-testid="plan-change-current-note"
                >
                    {t('account.subscription.mine.planChange.currentPlanBilled', undefined, {
                        period: t(
                            `account.subscription.mine.planChange.periodAdverb.${plan.currentCycle}`
                        )
                    })}
                </p>
            )}
            {option.action !== 'current' && (
                <Button
                    variant="secondary"
                    size="md"
                    data-billing-option-id={option.id}
                    aria-label={
                        option.action === 'changePeriod'
                            ? t(
                                  'account.subscription.mine.planChange.changePeriodLabel',
                                  undefined,
                                  {
                                      plan: plan.name,
                                      period: t(
                                          `account.subscription.mine.planChange.periodAdverb.${cycle}`
                                      )
                                  }
                              )
                            : t('account.subscription.mine.planChange.chooseLabel', undefined, {
                                  plan: plan.name,
                                  cycle: cycleLabel
                              })
                    }
                    onClick={() => onChoose(option)}
                >
                    {t(
                        option.action === 'changePeriod'
                            ? 'account.subscription.mine.planChange.changePeriod'
                            : 'account.subscription.mine.planChange.choose'
                    )}
                </Button>
            )}
        </article>
    );
}

/** The inclusion list of a card: a bullet per entitlement, a «name: value» line per limit. */
function PlanItems({ items }: { readonly items: PlanChangePlan['visible'] }) {
    return (
        <ul className={styles.items}>
            {items.map((item) => (
                <li key={`${item.kind}-${item.id}`}>
                    {item.kind === 'feature' ? item.label : item.text}
                </li>
            ))}
        </ul>
    );
}
