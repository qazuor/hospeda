import type { OwnSubscriptionsResponseSchema } from '@repo/schemas';
import { useEffect, useState } from 'react';
import type { z } from 'zod';
import { PlanSummaryMoney, type PlanSummaryMoneyLayout } from '@/components/account/ui';
import { billingSubscriptionApi } from '@/lib/api/endpoints-protected';
import { resolveMySubscriptionSummary } from '@/lib/billing/my-subscription-summary';
import { parseOwnSubscriptions } from '@/lib/billing/self-cancel';
import { createT, type SupportedLocale } from '@/lib/i18n';

type Row = z.infer<typeof OwnSubscriptionsResponseSchema>['subscriptions'][number];

/**
 * Renders the card's money lines (price and next charge, ordered by the discount emphasis)
 * from one row, refreshing all of it in place after a successful redemption.
 *
 * `layout="tiles"` (HOS-2892) draws the same money as labelled data tiles for the
 * `feature` PlanSummary: «Precio» over the price, «Próximo cobro» over the date and amount
 * (the discounted card says so in the tile label). Same testids, same live region.
 */
export function SubscriptionNextCharge({
    initialRow,
    locale,
    layout = 'lines'
}: {
    readonly initialRow: Row;
    readonly locale: SupportedLocale;
    /** `lines` (default) for the default card, `tiles` for the `feature` card. */
    readonly layout?: PlanSummaryMoneyLayout;
}) {
    const [row, setRow] = useState(initialRow);
    const [needsReload, setNeedsReload] = useState(false);
    const id = initialRow.id;
    useEffect(() => {
        let revision = 0;
        const refresh = async () => {
            const current = ++revision;
            try {
                const result = parseOwnSubscriptions({
                    result: await billingSubscriptionApi.listMine({})
                });
                const updated = result?.subscriptions.find(
                    (subscription) => subscription.id === id
                );
                if (current !== revision) return;
                if (updated?.nextCharge) setRow(updated);
                setNeedsReload(!updated?.nextCharge);
            } catch {
                if (current === revision) setNeedsReload(true);
            }
        };
        const event = `subscription-promo-redeemed:${id}`;
        window.addEventListener(event, refresh);
        return () => {
            revision += 1;
            window.removeEventListener(event, refresh);
        };
    }, [id]);

    const t = createT(locale);
    const { nextChargeLine, nextChargeParts, priceLine, emphasis, facts } =
        resolveMySubscriptionSummary({
            row,
            locale,
            t
        });
    if (!nextChargeLine && !priceLine && !needsReload) return null;
    const reloadHint = (lead: boolean) =>
        needsReload ? (
            <>
                {lead && ' '}
                <span>{t('account.subscription.mine.nextChargeReloadHint')}</span>
            </>
        ) : null;
    if (layout === 'tiles') {
        return (
            <PlanSummaryMoney
                layout="tiles"
                emphasis={emphasis}
                priceLabel={facts.priceLabel}
                renewalLabel={
                    facts.nextChargeLabel ?? t('account.subscription.mine.facts.nextCharge')
                }
                price={
                    facts.priceValue ? (
                        <span data-testid="my-subscription-price">{facts.priceValue}</span>
                    ) : undefined
                }
                renewal={
                    facts.nextChargeValue || needsReload ? (
                        <span
                            data-testid="my-subscription-next-charge"
                            aria-live="polite"
                        >
                            {facts.nextChargeValue}
                            {reloadHint(Boolean(facts.nextChargeValue))}
                        </span>
                    ) : undefined
                }
            />
        );
    }
    return (
        <PlanSummaryMoney
            emphasis={emphasis}
            price={
                priceLine ? <span data-testid="my-subscription-price">{priceLine}</span> : undefined
            }
            renewal={
                nextChargeLine || needsReload ? (
                    <span
                        data-testid="my-subscription-next-charge"
                        aria-live="polite"
                    >
                        {nextChargeParts ? (
                            <>
                                {nextChargeParts.before}
                                <strong>{nextChargeParts.amount}</strong>
                                {nextChargeParts.after}
                            </>
                        ) : (
                            nextChargeLine
                        )}
                        {reloadHint(Boolean(nextChargeLine))}
                    </span>
                ) : undefined
            }
        />
    );
}
