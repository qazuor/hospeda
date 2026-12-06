import type { OwnSubscriptionsResponseSchema } from '@repo/schemas';
import { useEffect, useState } from 'react';
import type { z } from 'zod';
import { PlanSummaryMoney } from '@/components/account/ui';
import { billingSubscriptionApi } from '@/lib/api/endpoints-protected';
import { resolveMySubscriptionSummary } from '@/lib/billing/my-subscription-summary';
import { parseOwnSubscriptions } from '@/lib/billing/self-cancel';
import { createT, type SupportedLocale } from '@/lib/i18n';

type Row = z.infer<typeof OwnSubscriptionsResponseSchema>['subscriptions'][number];

/**
 * Renders the card's money lines (price and next charge, ordered by the discount emphasis)
 * from one row, refreshing all of it in place after a successful redemption.
 */
export function SubscriptionNextCharge({
    initialRow,
    locale
}: {
    readonly initialRow: Row;
    readonly locale: SupportedLocale;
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
    const { nextChargeLine, nextChargeParts, priceLine, emphasis } = resolveMySubscriptionSummary({
        row,
        locale,
        t
    });
    if (!nextChargeLine && !priceLine && !needsReload) return null;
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
                        {needsReload && (
                            <>
                                {nextChargeLine && ' '}
                                <span>{t('account.subscription.mine.nextChargeReloadHint')}</span>
                            </>
                        )}
                    </span>
                ) : undefined
            }
        />
    );
}
