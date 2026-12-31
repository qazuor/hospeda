import type { SubscriptionPlanChangePreviewResponse } from '@repo/schemas';
import { SubscriptionPlanChangePreviewResponseSchema } from '@repo/schemas';
import { useEffect, useMemo, useState } from 'react';
import { billingSubscriptionApi } from '@/lib/api/endpoints-protected';
import type { KeepUnits } from '@/lib/billing/keep-units';
import { formatPrice } from '@/lib/format-utils';
import { createTranslations, type SupportedLocale } from '@/lib/i18n';
import { formatNoticeInstant } from '@/lib/listing/listing-notices';

const FROM_COMMON = 'account.subscription.mine.planChange.fromCommonPlan';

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
    /** HOS-55: receives the units to choose between; the caller draws them. */
    readonly keep?: Pick<KeepUnits, 'receive' | 'version'>;
    /**
     * HOS-55: the page knows that this goes from a common plan to one for complexes or hotels. Used
     * when the server could not be read; its own answer says so too.
     */
    readonly isFromCommonPlan?: boolean;
    /** Gift months that move to the new plan; told only when it goes from a common plan (HOS-55). */
    readonly keptCourtesyMonths?: number;
    /**
     * HOS-55: told on every read whether the server already knows that the change is too close to
     * the next charge, so the caller does not offer to confirm it. Must be stable.
     */
    readonly onTooLate?: (isTooLate: boolean) => void;
}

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
    locale,
    keep,
    isFromCommonPlan = false,
    keptCourtesyMonths = 0,
    onTooLate
}: PlanChangePreviewProps) {
    const { t, tPlural } = useMemo(() => createTranslations(locale), [locale]);
    // `undefined` while reading; `null` when the read failed.
    const [preview, setPreview] = useState<
        SubscriptionPlanChangePreviewResponse | null | undefined
    >(undefined);
    const receive = keep?.receive;
    const version = keep?.version;
    // biome-ignore lint/correctness/useExhaustiveDependencies: `version` asks for a new read
    useEffect(() => {
        let active = true;
        async function load() {
            setPreview(undefined);
            onTooLate?.(false);
            const read = await readPlanChangePreview({ subscriptionId, billingOptionId });
            if (!active) return;
            setPreview(read);
            onTooLate?.(isTooCloseToCharge(read));
            receive?.(toKeepUnitsList({ preview: read }));
        }
        void load();
        return () => {
            active = false;
        };
    }, [subscriptionId, billingOptionId, receive, version, onTooLate]);

    if (preview === undefined)
        return (
            <p aria-live="polite">{t('account.subscription.mine.planChange.preview.loading')}</p>
        );
    if (isTooCloseToCharge(preview)) {
        const from = preview.availableFrom
            ? formatNoticeInstant({ iso: preview.availableFrom, locale })
            : null;
        return (
            <p
                aria-live="polite"
                data-testid="plan-change-too-late"
            >
                {from
                    ? t('account.subscription.mine.planChange.reason.windowDate', undefined, {
                          date: from
                      })
                    : t('account.subscription.mine.planChange.reason.window')}
            </p>
        );
    }
    const iso =
        preview?.outcome === 'SUCCESSION'
            ? preview.firstChargeAt
            : preview?.outcome === 'DOWNGRADE'
              ? preview.effectiveAt
              : null;
    const date = iso ? formatNoticeInstant({ iso, locale }) : null;
    const isImmediate =
        isFromCommonPlan ||
        (preview !== null && preview.outcome !== 'DOWNGRADE' && preview.fromCommonPlan === true);
    const courtesyKept = keptCourtesyMonths > 0 && (
        <p data-testid="plan-change-courtesy-kept">
            {tPlural(`${FROM_COMMON}.courtesyKept`, keptCourtesyMonths, {
                count: keptCourtesyMonths
            })}
        </p>
    );
    if (isImmediate && preview?.outcome !== 'SUCCESSION')
        return (
            <>
                <p data-testid="plan-change-immediate">{t(`${FROM_COMMON}.immediate`)}</p>
                <p>{t(`${FROM_COMMON}.untilAuthorized`)}</p>
                {courtesyKept}
            </>
        );
    if (!preview || preview.outcome === 'UNAVAILABLE' || !date)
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
    // The days and the date come with the checkout, from the answer that creates it.
    if (preview.outcome === 'SUCCESSION' && isImmediate)
        return (
            <>
                <p data-testid="plan-change-immediate">{t(`${FROM_COMMON}.immediate`)}</p>
                <p data-testid="plan-change-preview">
                    {t(`${FROM_COMMON}.authorize`, undefined, params)}
                </p>
                <p>{t(`${FROM_COMMON}.untilAuthorized`)}</p>
                {courtesyKept}
            </>
        );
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

/** The server names the family change of an `UNAVAILABLE` only when the next charge is too close. */
function isTooCloseToCharge(
    preview: SubscriptionPlanChangePreviewResponse | null
): preview is Extract<SubscriptionPlanChangePreviewResponse, { outcome: 'UNAVAILABLE' }> {
    return preview?.outcome === 'UNAVAILABLE' && preview.fromCommonPlan === true;
}

/**
 * The units and common listings a preview asks the owner to choose between, with the date of the
 * change. `null` carries over a failed read.
 */
export function toKeepUnitsList({
    preview
}: {
    readonly preview: SubscriptionPlanChangePreviewResponse | null;
}): Parameters<KeepUnits['receive']>[0] {
    if (!preview) return null;
    return {
        choices: [
            ...(preview.outcome === 'SUCCESSION' && preview.listings ? [preview.listings] : []),
            ...(preview.outcome === 'UNAVAILABLE' ? [] : (preview.units ?? []))
        ],
        effectiveAt: preview.outcome === 'DOWNGRADE' ? preview.effectiveAt : null
    };
}

const UNAVAILABLE: SubscriptionPlanChangePreviewResponse = { outcome: 'UNAVAILABLE' };

/**
 * Reads the preview. `UNAVAILABLE` is the server saying it cannot be told in advance; `null` is a
 * read that failed, which never blocks the change unless the owner has units to choose.
 */
export async function readPlanChangePreview({
    subscriptionId,
    billingOptionId
}: {
    readonly subscriptionId: string | null;
    readonly billingOptionId: string;
}): Promise<SubscriptionPlanChangePreviewResponse | null> {
    if (!subscriptionId) return UNAVAILABLE;
    try {
        const read = await billingSubscriptionApi.planChangePreview({
            subscriptionId,
            billingOptionId
        });
        if (!read.ok) return null;
        const parsed = SubscriptionPlanChangePreviewResponseSchema.safeParse(read.data);
        return parsed.success ? parsed.data : null;
    } catch {
        return null;
    }
}
