import { KeyValueList } from '@/components/account/ui/KeyValueList';
import { Section } from '@/components/account/ui/Section';
import { capitalizeLabel } from '@/lib/billing/plan-name';
import {
    resolveSignupPlanName,
    SIGNUP_CYCLE_LABEL_KEY,
    SIGNUP_VERTICAL_LABEL_KEY,
    type SignupPlanSummary
} from '@/lib/billing/signup-checkout';
import { createTranslations, type SupportedLocale } from '@/lib/i18n';
import styles from './SignupCheckout.module.css';
import { formatSignupAmount, SignupPromoLine } from './SignupPromoLine';

type Translate = ReturnType<typeof createTranslations>;

/** A badge that says where the discount comes from: the referral program, or the code. */
function PromoBadge({
    promo,
    t
}: {
    readonly promo: NonNullable<SignupPlanSummary['promo']>;
    readonly t: Translate['t'];
}) {
    return (
        <span
            className={styles.promoBadge}
            data-testid="signup-checkout-promo-badge"
        >
            {promo.referral
                ? t('billing.checkout.signup.summary.referralBadge')
                : t('billing.checkout.signup.summary.codeBadge', undefined, {
                      code: promo.codes.join(', ')
                  })}
        </span>
    );
}

/**
 * The amount rows of the summary (HOS-3143). With a promo that covers a limited number of charges,
 * the first charge(s) and the regular charge are two rows, so the person reads exactly what Mercado
 * Pago charges first and what it charges after. Otherwise one "total per period" row. Every amount
 * comes from the API (`plan.amount`, `plan.promo.amount`); nothing is computed here.
 */
/**
 * One row per later step of the promo schedule (HOS-3143). Every amount comes from the
 * API, which composes the promos still live at that charge: a stackable promo that lasts
 * longer, or a FOREVER one, keeps its discount after the first charges end.
 */
function laterRows({
    later,
    plan,
    locale,
    cycle,
    t
}: {
    readonly later: NonNullable<NonNullable<SignupPlanSummary['promo']>['later']>;
    readonly plan: SignupPlanSummary;
    readonly locale: SupportedLocale;
    readonly cycle: string;
    readonly t: Translate['t'];
}): Parameters<typeof KeyValueList>[0]['items'] {
    return later.map((step, index) => {
        const next = later[index + 1];
        const to = next ? next.fromCharge - 1 : null;
        const label =
            to === null
                ? t('billing.checkout.signup.summary.regularFrom', undefined, {
                      next: step.fromCharge
                  })
                : to === step.fromCharge
                  ? t('billing.checkout.signup.summary.laterOne', undefined, {
                        charge: step.fromCharge
                    })
                  : t('billing.checkout.signup.summary.laterRange', undefined, {
                        from: step.fromCharge,
                        to
                    });
        return {
            key: `later-${step.fromCharge}`,
            label,
            value: (
                <span
                    data-testid={
                        to === null
                            ? 'signup-checkout-regular-charge'
                            : `signup-checkout-later-charge-${step.fromCharge}`
                    }
                >
                    {t('billing.checkout.signup.summary.amountPerCycle', undefined, {
                        amount: formatSignupAmount({
                            amount: step.amount,
                            currency: plan.currency,
                            locale
                        }),
                        cycle
                    })}
                </span>
            )
        };
    });
}

function chargeRows({
    plan,
    locale,
    t,
    tPlural
}: {
    readonly plan: SignupPlanSummary;
    readonly locale: SupportedLocale;
    readonly t: Translate['t'];
    readonly tPlural: Translate['tPlural'];
}): Parameters<typeof KeyValueList>[0]['items'] {
    const listAmount = formatSignupAmount({ amount: plan.amount, currency: plan.currency, locale });
    const cycle = t(SIGNUP_CYCLE_LABEL_KEY[plan.cycle]);
    const { promo } = plan;
    if (promo && promo.chargesLeft !== null) {
        return [
            {
                key: 'firstCharge',
                label: tPlural('billing.checkout.signup.summary.firstCharge', promo.chargesLeft, {
                    count: promo.chargesLeft
                }),
                value: (
                    <span
                        className={styles.firstCharge}
                        data-testid="signup-checkout-first-charge"
                    >
                        <strong className={styles.chargedAmount}>
                            {formatSignupAmount({
                                amount: promo.amount,
                                currency: plan.currency,
                                locale
                            })}
                        </strong>
                        <del
                            className={styles.listPrice}
                            data-testid="signup-checkout-list-price"
                        >
                            {listAmount}
                        </del>
                        <PromoBadge
                            promo={promo}
                            t={t}
                        />
                    </span>
                )
            },
            ...laterRows({ later: promo.later ?? [], plan, locale, cycle, t })
        ];
    }
    return [
        {
            key: 'total',
            label: t('billing.checkout.signup.summary.total'),
            value: (
                <>
                    {formatSignupAmount({
                        amount: promo?.amount ?? plan.amount,
                        currency: plan.currency,
                        locale
                    })}
                    {promo && (
                        <>
                            <del
                                className={styles.listPrice}
                                data-testid="signup-checkout-list-price"
                            >
                                {listAmount}
                            </del>
                            <PromoBadge
                                promo={promo}
                                t={t}
                            />
                        </>
                    )}
                </>
            )
        }
    ];
}

/** Checkout facts and the API's promotional amounts, without synthesizing any amounts. */
export function SignupCheckoutSummary({
    plan,
    locale,
    vertical
}: {
    readonly plan: SignupPlanSummary;
    readonly locale: SupportedLocale;
    readonly vertical: keyof typeof SIGNUP_VERTICAL_LABEL_KEY | null;
}) {
    const { t, tPlural } = createTranslations(locale);
    return (
        <div
            className={styles.planSummary}
            data-testid="signup-checkout-plan-summary"
        >
            <Section
                title={t('billing.checkout.signup.summary.title')}
                helpId="section:suscripcion.plan"
            >
                <KeyValueList
                    items={[
                        {
                            key: 'plan',
                            label: t('billing.checkout.signup.summary.plan'),
                            value: resolveSignupPlanName({ plan, vertical, t })
                        },
                        {
                            key: 'vertical',
                            label: t('billing.checkout.signup.summary.vertical'),
                            value: capitalizeLabel({
                                label: t(
                                    vertical === 'tourist'
                                        ? 'billing.checkout.signup.summary.touristCategory'
                                        : vertical
                                          ? SIGNUP_VERTICAL_LABEL_KEY[vertical]
                                          : 'billing.checkout.signup.vertical.unknown'
                                ),
                                locale
                            })
                        },
                        {
                            key: 'cycle',
                            label: t('billing.checkout.signup.summary.period'),
                            value: t(SIGNUP_CYCLE_LABEL_KEY[plan.cycle])
                        },
                        ...chargeRows({ plan, locale, t, tPlural })
                    ]}
                />
                <SignupPromoLine
                    plan={plan}
                    locale={locale}
                />
            </Section>
        </div>
    );
}
