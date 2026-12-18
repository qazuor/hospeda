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
            {
                key: 'regularCharge',
                label: t('billing.checkout.signup.summary.regularFrom', undefined, {
                    next: promo.chargesLeft + 1
                }),
                value: (
                    <span data-testid="signup-checkout-regular-charge">
                        {t('billing.checkout.signup.summary.amountPerCycle', undefined, {
                            amount: listAmount,
                            cycle
                        })}
                    </span>
                )
            }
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
