import { Link } from '@tanstack/react-router';
import type { ReactNode } from 'react';
import { QueryState } from '@/components/screen-shell/QueryState';
import { useTranslations } from '@/hooks/use-translations';
import { resolveMonthMoneySearch, useMonthMoney } from '../hooks/useMonthMoney';
import { useInsightFormatting } from './insight-format';

function MoneyCard({
    label,
    amount,
    children
}: {
    readonly label: ReactNode;
    readonly amount: number | null;
    readonly children?: ReactNode;
}) {
    const { money } = useInsightFormatting();
    return (
        <div className="rounded-lg border p-4">
            <dt>{label}</dt>
            <dd className="font-semibold text-xl">{money(amount)}</dd>
            {children}
        </div>
    );
}

/** Shows collected cash and independently loaded current-month expectations. */
export function MonthMoneySection({
    month: selectedMonth,
    onMonth
}: {
    readonly month: string;
    readonly onMonth: (month: string) => void;
}) {
    const { month, current } = resolveMonthMoneySearch({ month: selectedMonth });
    const { t, tPlural } = useTranslations();
    const { money, noData } = useInsightFormatting();
    const { collected, expected } = useMonthMoney({ month, current });
    const actual = collected.data;
    const forecast = expected.data?.month === month ? expected.data : undefined;
    const overdue = (
        <Link
            to="/clientes/pagos-manuales"
            search={{ tab: 'unpaid', state: 'overdue' }}
            className="underline"
        >
            {t('admin-billing.insights.monthMoney.overdue')}
        </Link>
    );
    const unpriced = (count: number | undefined) =>
        count ? (
            <dd className="text-muted-foreground text-sm">
                {t('admin-billing.insights.monthMoney.unpriced', { count })}
            </dd>
        ) : null;
    return (
        <section className="space-y-4">
            <h2 className="font-semibold">{t('admin-billing.insights.monthMoney.title')}</h2>
            <label className="flex items-center gap-2">
                {t('admin-billing.insights.monthMoney.month')}
                <input
                    type="month"
                    className="rounded border bg-background px-3 py-2"
                    value={month}
                    max={current}
                    onChange={(event) =>
                        onMonth(resolveMonthMoneySearch({ month: event.target.value }).month)
                    }
                />
            </label>
            {month === current && (
                <>
                    {!expected.isPending && (
                        <dl className="grid gap-3 sm:grid-cols-2 xl:grid-cols-4">
                            <MoneyCard
                                label={t('admin-billing.insights.monthMoney.expected')}
                                amount={forecast?.expectedMinor ?? null}
                            />
                            <MoneyCard
                                label={t('admin-billing.insights.monthMoney.expectedCollected')}
                                amount={forecast?.collectedSubscriptionsMinor ?? null}
                            />
                            <MoneyCard
                                label={t('admin-billing.insights.monthMoney.upcoming')}
                                amount={forecast?.upcoming.amountMinor ?? null}
                            >
                                {unpriced(forecast?.upcoming.unpricedCount)}
                            </MoneyCard>
                            <MoneyCard
                                label={overdue}
                                amount={forecast?.overdue.amountMinor ?? null}
                            >
                                {unpriced(forecast?.overdue.unpricedCount)}
                            </MoneyCard>
                        </dl>
                    )}
                    <QueryState
                        query={expected}
                        isEmpty={!forecast}
                        emptyTitle={noData}
                    >
                        {null}
                    </QueryState>
                </>
            )}
            {!collected.isPending && (
                <dl className="grid gap-3 sm:grid-cols-2 xl:grid-cols-4">
                    <MoneyCard
                        label={t('admin-billing.insights.monthMoney.collected')}
                        amount={actual?.grossMinor ?? null}
                    >
                        {actual && (
                            <dd className="text-muted-foreground text-sm">
                                {tPlural(
                                    'admin-billing.insights.monthMoney.payments',
                                    actual.payments
                                )}
                            </dd>
                        )}
                    </MoneyCard>
                    <MoneyCard
                        label={t('admin-billing.insights.monthMoney.refunded')}
                        amount={actual?.refundsMinor ?? null}
                    />
                    <MoneyCard
                        label={t('admin-billing.insights.monthMoney.chargebacks')}
                        amount={actual?.chargebacksLostMinor ?? null}
                    />
                    <MoneyCard
                        label={t('admin-billing.insights.monthMoney.net')}
                        amount={actual?.netMinor ?? null}
                    />
                </dl>
            )}
            <QueryState
                query={collected}
                isEmpty={!actual}
                emptyTitle={noData}
            >
                {actual && (
                    <>
                        <dl className="grid gap-3 sm:grid-cols-2 xl:grid-cols-4">
                            <MoneyCard
                                label={t('admin-billing.insights.monthMoney.subscriptions')}
                                amount={actual.bySource.subscriptions}
                            />
                            <MoneyCard
                                label={t('admin-billing.insights.monthMoney.manual')}
                                amount={actual.bySource.manual}
                            />
                            <MoneyCard
                                label={t('admin-billing.insights.monthMoney.addons')}
                                amount={actual.bySource.oneTimeAddons}
                            />
                            <MoneyCard
                                label={t('admin-billing.insights.agreement')}
                                amount={actual.bySource.agreements}
                            />
                        </dl>
                        <ul className="space-y-1 text-sm">
                            {(actual.inReview.count > 0 ||
                                actual.inReview.knownMinor !== 0 ||
                                actual.inReview.withoutAmountCount > 0) && (
                                <li>
                                    <Link
                                        to="/clientes/cobros"
                                        search={{ inReview: true }}
                                        className="underline"
                                    >
                                        {t('admin-billing.insights.monthMoney.review', {
                                            amount: money(actual.inReview.knownMinor)
                                        })}
                                        {actual.inReview.withoutAmountCount > 0 &&
                                            ` · ${tPlural('admin-billing.insights.monthMoney.reviewWithoutAmount', actual.inReview.withoutAmountCount)}`}
                                    </Link>
                                </li>
                            )}
                            {actual.undated.count > 0 && (
                                <li>
                                    {t('admin-billing.insights.monthMoney.undated', {
                                        amount: money(actual.undated.amountMinor)
                                    })}
                                </li>
                            )}
                            {actual.withoutAmountCount > 0 && (
                                <li>
                                    {tPlural(
                                        'admin-billing.insights.monthMoney.withoutAmount',
                                        actual.withoutAmountCount
                                    )}
                                </li>
                            )}
                            {actual.disputedMinor !== 0 && (
                                <li>
                                    {t('admin-billing.insights.monthMoney.disputed', {
                                        amount: money(actual.disputedMinor)
                                    })}
                                </li>
                            )}
                        </ul>
                    </>
                )}
            </QueryState>
        </section>
    );
}
