import { Link } from '@tanstack/react-router';
import { EntityRef } from '@/components/entity-ref/EntityRef';
import { useTranslations } from '@/hooks/use-translations';
import { ADMIN_ROUTES } from '@/lib/nav/entity-paths';
import type { SubscriberRow } from '../hooks/useSubscribers';
import { useInsightFormatting, useInsightVerticalLabel } from './insight-format';

/**
 * The situations in which the plan is being charged. `PRICE_UNKNOWN` is one: it is an active
 * title whose price could not be resolved, so saying that it is not charged would be false.
 */
const CHARGED_SITUATIONS: readonly SubscriberRow['situation'][] = [
    'PAYING',
    'GRACE',
    'PRICE_UNKNOWN'
];

/** Renders the eight cells of a subscriber, using the API's resolved financial values. */
export function SubscriberCells({ row }: { readonly row: SubscriberRow }) {
    const { t } = useTranslations();
    const verticalLabel = useInsightVerticalLabel();
    const { noData, money, date } = useInsightFormatting();
    const customer = row.customer;
    const canCharge = CHARGED_SITUATIONS.includes(row.situation);
    // Only its add-ons are charged, and the API does not say when.
    const addonOnly = row.situation === 'ADDON_ONLY';
    const noCharge = t('admin-billing.insights.noCharge');
    // The agreement's payer carries the price of this title, and its date.
    const viaAgreement = row.situation === 'VIA_AGREEMENT';
    const cycle = row.price?.cycle;
    const planAmount =
        row.nextAmountMinor !== null && cycle
            ? t(`admin-billing.insights.cycles.${cycle}`, { amount: money(row.nextAmountMinor) })
            : money(row.nextAmountMinor);
    return (
        <>
            <td className="p-3">
                {customer ? (
                    <EntityRef
                        entity={{
                            type: row.subscriptionId ? 'subscription' : 'user',
                            id: row.subscriptionId ?? customer.id,
                            status: customer.deleted ? 'deleted' : 'ok',
                            name: customer.displayName || customer.email || null,
                            context: []
                        }}
                    />
                ) : (
                    noData
                )}
                {row.internal && (
                    <span className="rounded bg-muted px-2 text-sm">
                        {t('admin-billing.insights.internal')}
                    </span>
                )}
            </td>
            <td className="p-3">
                {row.vertical === null && row.agreementId
                    ? verticalLabel('agreement')
                    : verticalLabel(row.vertical)}
            </td>
            <td className="p-3">
                {t(`admin-billing.insights.situations.${row.situation}`)}
                {row.agreementId && (
                    <Link
                        to={ADMIN_ROUTES.agreements.detail}
                        params={{ agreementId: row.agreementId }}
                        className="block underline"
                    >
                        {t('admin-billing.insights.viewAgreement')}
                    </Link>
                )}
            </td>
            <td className="p-3">
                {row.planId ? (
                    <EntityRef
                        entity={{
                            type: 'plan',
                            id: row.planId,
                            status: 'ok',
                            name: row.plan || null,
                            context: []
                        }}
                    />
                ) : (
                    (row.plan ?? noData)
                )}
            </td>
            <td className="p-3">
                {!addonOnly &&
                    (viaAgreement
                        ? t('admin-billing.insights.situations.VIA_AGREEMENT')
                        : canCharge
                          ? planAmount
                          : noCharge)}
                {row.addonsNextAmountMinor !== 0 && (
                    <span className="block text-muted-foreground">
                        {t('admin-billing.insights.addons', {
                            amount: money(row.addonsNextAmountMinor)
                        })}
                    </span>
                )}
            </td>
            <td className="p-3">
                {canCharge ? date(row.nextChargeAt) : addonOnly || viaAgreement ? noData : noCharge}
            </td>
            <td className="p-3">
                {row.lastCharge ? (
                    <>
                        {date(row.lastCharge.at)}
                        <span className="block">{money(row.lastCharge.amountMinor)}</span>
                    </>
                ) : viaAgreement ? (
                    noData
                ) : (
                    t('admin-billing.insights.neverCharged')
                )}
            </td>
            <td className="p-3">
                {row.paymentMethod === 'CARD' || row.paymentMethod === 'MANUAL'
                    ? t(`admin-billing.insights.methods.${row.paymentMethod}`)
                    : noData}
            </td>
        </>
    );
}
