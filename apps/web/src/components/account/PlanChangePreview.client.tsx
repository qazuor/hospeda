import type { SubscriptionPlanChangePreviewResponse } from '@repo/schemas';
import { SubscriptionPlanChangePreviewResponseSchema } from '@repo/schemas';
import { useEffect, useMemo, useState } from 'react';
import { billingSubscriptionApi } from '@/lib/api/endpoints-protected';
import { formatPrice } from '@/lib/format-utils';
import { createTranslations, type SupportedLocale } from '@/lib/i18n';
import { formatNoticeInstant } from '@/lib/listing/listing-notices';

/** Props of {@link PlanChangePreview}. */
export interface PlanChangePreviewProps {
    /** The subscription being changed; `null` while it is not known. */
    readonly subscriptionId: string | null;
    readonly billingOptionId: string;
    /** Destination plan name, from the catalog. */
    readonly planName: string;
    /** Localized billing cycle of the destination, e.g. «por mes». */
    readonly cycleLabel: string;
    readonly locale: SupportedLocale;
}

const UNAVAILABLE: SubscriptionPlanChangePreviewResponse = { outcome: 'UNAVAILABLE' };

/**
 * Says what confirming a plan change does: only the case that applies, with its amount and date,
 * as the server resolves it. When the server cannot tell in advance, it falls back to the text
 * that describes both cases.
 */
export function PlanChangePreview({
    subscriptionId,
    billingOptionId,
    planName,
    cycleLabel,
    locale
}: PlanChangePreviewProps) {
    const { t, tPlural } = useMemo(() => createTranslations(locale), [locale]);
    const [preview, setPreview] = useState<SubscriptionPlanChangePreviewResponse | null>(null);
    useEffect(() => {
        let active = true;
        async function load() {
            setPreview(null);
            const read = await readPreview({ subscriptionId, billingOptionId });
            if (active) setPreview(read);
        }
        void load();
        return () => {
            active = false;
        };
    }, [subscriptionId, billingOptionId]);

    if (!preview)
        return (
            <p aria-live="polite">{t('account.subscription.mine.planChange.preview.loading')}</p>
        );
    const iso =
        preview.outcome === 'SUCCESSION'
            ? preview.firstChargeAt
            : preview.outcome === 'DOWNGRADE'
              ? preview.effectiveAt
              : null;
    const date = iso ? formatNoticeInstant({ iso, locale }) : null;
    if (preview.outcome === 'UNAVAILABLE' || !date)
        return (
            <>
                <p>{t('account.subscription.mine.planChange.confirmCheckout')}</p>
                <p>{t('account.subscription.mine.planChange.confirmScheduled')}</p>
            </>
        );
    const params = {
        plan: planName,
        date,
        amount: formatPrice({
            amount: preview.amountMinor / 100,
            locale,
            showDecimals: preview.amountMinor % 100 !== 0
        }),
        cycle: cycleLabel
    };
    if (preview.outcome === 'SUCCESSION')
        return (
            <p data-testid="plan-change-preview">
                {t('account.subscription.mine.planChange.preview.succession', undefined, params)}
            </p>
        );
    return (
        <>
            <p data-testid="plan-change-preview">
                {t('account.subscription.mine.planChange.preview.downgrade', undefined, params)}
            </p>
            {preview.listingsToUnpublish > 0 && (
                <p data-testid="plan-change-surplus">
                    {tPlural(
                        'account.subscription.mine.planChange.preview.surplus',
                        preview.listingsToUnpublish,
                        { count: preview.listingsToUnpublish }
                    )}
                </p>
            )}
        </>
    );
}

/** Reads the preview; any failure means «cannot be told in advance», never a blocked change. */
async function readPreview({
    subscriptionId,
    billingOptionId
}: {
    readonly subscriptionId: string | null;
    readonly billingOptionId: string;
}): Promise<SubscriptionPlanChangePreviewResponse> {
    if (!subscriptionId) return UNAVAILABLE;
    try {
        const read = await billingSubscriptionApi.planChangePreview({
            subscriptionId,
            billingOptionId
        });
        if (!read.ok) return UNAVAILABLE;
        const parsed = SubscriptionPlanChangePreviewResponseSchema.safeParse(read.data);
        return parsed.success ? parsed.data : UNAVAILABLE;
    } catch {
        return UNAVAILABLE;
    }
}
