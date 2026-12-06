import type { OwnSubscriptionsResponseSchema } from '@repo/schemas';
import { useEffect, useState } from 'react';
import type { z } from 'zod';
import { billingSubscriptionApi } from '@/lib/api/endpoints-protected';
import { resolveMySubscriptionSummary } from '@/lib/billing/my-subscription-summary';
import { parseOwnSubscriptions } from '@/lib/billing/self-cancel';
import { createT, type SupportedLocale } from '@/lib/i18n';

type Row = z.infer<typeof OwnSubscriptionsResponseSchema>['subscriptions'][number];

/** Renders the server quote, refreshing it in place after a successful redemption. */
export function SubscriptionNextCharge({
    initialRow,
    locale
}: {
    readonly initialRow: Row;
    readonly locale: SupportedLocale;
}) {
    const [row, setRow] = useState(initialRow);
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
                if (updated && current === revision) setRow(updated);
            } catch {
                // Keep the last successful quote on a failed refresh.
            }
        };
        const event = `subscription-promo-redeemed:${id}`;
        window.addEventListener(event, refresh);
        return () => {
            revision += 1;
            window.removeEventListener(event, refresh);
        };
    }, [id]);

    const { nextChargeLine, nextChargeParts } = resolveMySubscriptionSummary({
        row,
        locale,
        t: createT(locale)
    });
    if (!nextChargeLine) return null;
    return (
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
        </span>
    );
}
