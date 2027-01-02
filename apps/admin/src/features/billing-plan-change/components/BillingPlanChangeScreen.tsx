import type { TranslationKey } from '@repo/i18n';
import { AdminSubscriptionPlanChangeParamsSchema, PermissionEnum } from '@repo/schemas';
import { useState } from 'react';
import { PermissionGate } from '@/components/auth/PermissionGate';
import { Button } from '@/components/ui/button';
import { Card, CardContent } from '@/components/ui/card';
import { Label } from '@/components/ui/label';
import { Textarea } from '@/components/ui/textarea';
import { formatCancellationDate } from '@/features/billing-cancellation/cancellation-format';
import { useTranslations } from '@/hooks/use-translations';
import { formatMinorUnits } from '@/lib/format-helpers';
import {
    useBillingPlanChangeAction,
    useBillingPlanChangeData,
    useBillingPlanChangePreview
} from '../hooks/useBillingPlanChange';
import { type KeepSelection, keepChoicesOf, reconcileKeepSelection } from '../keep-selection';
import { cycleLabel, planLabel, resolvePlanChangePreview } from '../plan-change-preview';
import { planChangeRefusalText } from '../plan-change-refusal';
import { PlanChangeKeepLists } from './PlanChangeKeepLists';

export function BillingPlanChangeScreen({ subscriptionId }: { readonly subscriptionId: string }) {
    const { t, locale } = useTranslations();
    const validId = AdminSubscriptionPlanChangeParamsSchema.safeParse({ subscriptionId }).success;
    const data = useBillingPlanChangeData(subscriptionId, validId);
    const action = useBillingPlanChangeAction();
    const [selectedId, setSelectedId] = useState('');
    const [confirming, setConfirming] = useState(false);
    const [note, setNote] = useState('');
    const [ticked, setTicked] = useState<KeepSelection>({});
    const [failure, setFailure] = useState<{ readonly error: unknown } | null>(null);
    const [copied, setCopied] = useState(false);
    const date = (iso: string) => formatCancellationDate({ iso, locale });
    const options = data.data?.options.options.filter((option) => !option.current) ?? [];
    const selected = options.find((option) => option.billingOptionId === selectedId);
    const inspection = data.data?.inspection;
    const customer =
        inspection?.subject?.displayName ||
        inspection?.subject?.email ||
        inspection?.subject?.id ||
        subscriptionId;
    const currentOption = data.data?.options.options.find((option) => option.current);
    const current = currentOption
        ? planLabel({ slug: currentOption.planSlug, name: currentOption.planName, t })
        : inspection?.currentPlan
          ? planLabel({
                slug: inspection.currentPlan.planSlug,
                name: inspection.currentPlan.planName,
                t
            })
          : '—';
    const preview = selected
        ? resolvePlanChangePreview({
              timing: selected.timing,
              nextChargeAt: data.data?.options.nextChargeAt ?? null
          })
        : null;
    // Only accommodations have something to choose; the other verticals ask nothing more.
    const needsLists =
        Boolean(selected) &&
        data.data?.options.vertical === 'accommodation' &&
        inspection?.status === 'ACTIVE';
    const lists = useBillingPlanChangePreview({
        subscriptionId,
        billingOptionId: selected?.billingOptionId ?? '',
        enabled: needsLists && !action.data
    });
    const choices = needsLists ? keepChoicesOf({ preview: lists.data }) : [];
    const keepSelection = reconcileKeepSelection({ ticked, choices });
    // Confirming without having seen what is left over would choose "none" on the customer's behalf.
    const areListsMissing = needsLists && !lists.data;
    const serverPreview = needsLists ? lists.data : undefined;
    const isFromCommonPlan =
        serverPreview !== undefined &&
        serverPreview.outcome !== 'DOWNGRADE' &&
        serverPreview.fromCommonPlan === true;
    const availableFrom =
        serverPreview?.outcome === 'UNAVAILABLE' ? serverPreview.availableFrom : undefined;
    const amount = selected ? formatMinorUnits(selected) : '';
    const result = action.data;
    const submit = async () => {
        if (!selected || inspection?.status !== 'ACTIVE' || action.isPending) return;
        if (areListsMissing) return;
        // A downgrade that waits for the period end already clears the old choice when the field is
        // absent, and an empty list there would count as chosen: the owner would not be reminded.
        // A change that goes through a checkout keeps the old choice unless the field is sent.
        const isAnythingTicked = Object.values(keepSelection).some((ids) => ids.length > 0);
        const isSelectionSent = selected.timing !== 'PERIOD_END' || isAnythingTicked;
        try {
            setFailure(null);
            await action.mutateAsync({
                subscriptionId,
                billingOptionId: selected.billingOptionId,
                expectedStatus: 'ACTIVE',
                ...(isSelectionSent ? { keepSelection } : {}),
                ...(note.trim() ? { note: note.trim() } : {})
            });
        } catch (error) {
            // The option, the note and the ticks stay; only the confirmation is asked again.
            setFailure({ error });
            setConfirming(false);
            await Promise.all([data.refetch(), ...(needsLists ? [lists.refetch()] : [])]);
        }
    };
    return (
        <PermissionGate permissions={[PermissionEnum.BILLING_CHANGE_SUBSCRIPTION_PLAN]}>
            <Card data-testid="billing-plan-change-screen">
                <CardContent className="space-y-4 pt-6">
                    {result ? (
                        <div
                            role="status"
                            data-testid={`billing-plan-change-${result.outcome}`}
                            className="space-y-2"
                        >
                            {result.outcome === 'SUCCESSION' ? (
                                <>
                                    <p>{t('admin-billing.subscriptionPlanChange.succession')}</p>
                                    <Label htmlFor="plan-change-checkout">
                                        {t('admin-billing.subscriptionPlanChange.checkoutLabel')}
                                    </Label>
                                    <input
                                        id="plan-change-checkout"
                                        readOnly
                                        value={result.checkoutUrl}
                                        className="w-full rounded border p-2"
                                        onFocus={(event) => event.currentTarget.select()}
                                    />
                                    <Button
                                        type="button"
                                        onClick={() => {
                                            if (navigator.clipboard)
                                                void navigator.clipboard
                                                    .writeText(result.checkoutUrl)
                                                    .then(() => setCopied(true));
                                        }}
                                    >
                                        {t('admin-billing.subscriptionPlanChange.copy')}
                                    </Button>
                                    {copied ? (
                                        <p>{t('admin-billing.subscriptionPlanChange.copied')}</p>
                                    ) : null}
                                    <p>
                                        {t('admin-billing.subscriptionPlanChange.firstCharge', {
                                            date: date(result.firstChargeAt)
                                        })}
                                    </p>
                                    <p>
                                        {t('admin-billing.subscriptionPlanChange.creditDays', {
                                            days: result.creditDays
                                        })}
                                    </p>
                                </>
                            ) : result.outcome === 'DOWNGRADE' ? (
                                <p>
                                    {t('admin-billing.subscriptionPlanChange.downgrade', {
                                        date: date(result.effectiveAt)
                                    })}
                                </p>
                            ) : (
                                <p>
                                    {t('admin-billing.subscriptionPlanChange.regret', {
                                        amount: result.amountMinor
                                    })}
                                </p>
                            )}
                        </div>
                    ) : validId ? (
                        data.isLoading ? (
                            <p>{t('admin-billing.subscriptionPlanChange.loading')}</p>
                        ) : data.error ? (
                            <p role="alert">
                                {planChangeRefusalText({ error: data.error, t, formatDate: date })}
                            </p>
                        ) : inspection?.status === 'ACTIVE' ? (
                            <>
                                <p>
                                    {t('admin-billing.subscriptionPlanChange.customer', {
                                        customer
                                    })}
                                </p>
                                <p>
                                    {t('admin-billing.subscriptionPlanChange.current', {
                                        plan: current
                                    })}
                                </p>
                                {options.length ? (
                                    <>
                                        <Label htmlFor="plan-change-option">
                                            {t('admin-billing.subscriptionPlanChange.destination')}
                                        </Label>
                                        <select
                                            id="plan-change-option"
                                            value={selectedId}
                                            disabled={action.isPending}
                                            onChange={(event) => {
                                                setSelectedId(event.target.value);
                                                // A refusal speaks of the option it was asked for.
                                                setFailure(null);
                                                setConfirming(false);
                                            }}
                                            className="w-full rounded border p-2"
                                        >
                                            <option value="">
                                                {t('admin-billing.subscriptionPlanChange.choose')}
                                            </option>
                                            {options.map((option) => (
                                                <option
                                                    key={option.billingOptionId}
                                                    value={option.billingOptionId}
                                                >
                                                    {planLabel({
                                                        slug: option.planSlug,
                                                        name: option.planName,
                                                        t
                                                    })}{' '}
                                                    · {cycleLabel({ cycle: option.cycle, t })} ·{' '}
                                                    {formatMinorUnits(option)}
                                                </option>
                                            ))}
                                        </select>
                                        {choices.length > 0 ? (
                                            <PlanChangeKeepLists
                                                choices={choices}
                                                selection={keepSelection}
                                                disabled={action.isPending}
                                                onChange={({ limitKey, ids }) =>
                                                    setTicked((current) => ({
                                                        ...current,
                                                        [limitKey]: ids
                                                    }))
                                                }
                                            />
                                        ) : null}
                                        {needsLists && lists.isError ? (
                                            <div>
                                                <p role="alert">
                                                    {t(
                                                        'admin-billing.subscriptionPlanChange.keep.loadError' as TranslationKey
                                                    )}
                                                </p>
                                                <Button
                                                    type="button"
                                                    variant="outline"
                                                    onClick={() => void lists.refetch()}
                                                >
                                                    {t(
                                                        'admin-billing.subscriptionPlanChange.keep.retry' as TranslationKey
                                                    )}
                                                </Button>
                                            </div>
                                        ) : null}
                                        {isFromCommonPlan ? (
                                            <p data-testid="billing-plan-change-from-common">
                                                {t(
                                                    'admin-billing.subscriptionPlanChange.fromCommonPlan' as TranslationKey
                                                )}
                                            </p>
                                        ) : null}
                                        {availableFrom ? (
                                            <p data-testid="billing-plan-change-available-from">
                                                {t(
                                                    'admin-billing.subscriptionPlanChange.windowTooShort' as TranslationKey,
                                                    { date: date(availableFrom) }
                                                )}
                                            </p>
                                        ) : null}
                                        <Label htmlFor="plan-change-note">
                                            {t('admin-billing.subscriptionPlanChange.note')}
                                        </Label>
                                        <Textarea
                                            id="plan-change-note"
                                            maxLength={2000}
                                            value={note}
                                            onChange={(event) => setNote(event.target.value)}
                                        />
                                        {confirming && selected ? (
                                            <p data-testid="billing-plan-change-confirmation">
                                                {t(
                                                    'admin-billing.subscriptionPlanChange.confirmation',
                                                    {
                                                        customer,
                                                        current,
                                                        destination: planLabel({
                                                            slug: selected.planSlug,
                                                            name: selected.planName,
                                                            t
                                                        })
                                                    }
                                                )}
                                                {preview?.mode === 'AT_CYCLE_END' &&
                                                preview.date ? (
                                                    <>
                                                        {' '}
                                                        {t(
                                                            'admin-billing.subscriptionPlanChange.previewAtCycleEnd' as TranslationKey,
                                                            {
                                                                date: date(preview.date)
                                                            }
                                                        )}
                                                    </>
                                                ) : preview?.mode === 'AT_CYCLE_END' ? (
                                                    <>
                                                        {' '}
                                                        {t(
                                                            'admin-billing.subscriptionPlanChange.previewAtCycleEndNoDate' as TranslationKey
                                                        )}
                                                    </>
                                                ) : (
                                                    <>
                                                        {' '}
                                                        {t(
                                                            'admin-billing.subscriptionPlanChange.previewNeedsCheckout' as TranslationKey
                                                        )}
                                                    </>
                                                )}
                                                <br />
                                                {t(
                                                    'admin-billing.subscriptionPlanChange.previewNextCharge' as TranslationKey,
                                                    { amount }
                                                )}
                                            </p>
                                        ) : null}
                                        <Button
                                            type="button"
                                            disabled={
                                                !selected || action.isPending || areListsMissing
                                            }
                                            onClick={
                                                confirming
                                                    ? () => void submit()
                                                    : () => setConfirming(true)
                                            }
                                        >
                                            {t(
                                                confirming
                                                    ? 'admin-billing.subscriptionPlanChange.confirm'
                                                    : 'admin-billing.subscriptionPlanChange.review'
                                            )}
                                        </Button>
                                    </>
                                ) : (
                                    <p>{t('admin-billing.subscriptionPlanChange.noOptions')}</p>
                                )}
                            </>
                        ) : (
                            <p>
                                {t(
                                    (inspection?.status === 'PAUSED'
                                        ? 'admin-billing.subscriptionPlanChange.paused'
                                        : inspection?.status === 'GRACE_PERIOD'
                                          ? 'admin-billing.subscriptionPlanChange.gracePeriod'
                                          : 'admin-billing.subscriptionPlanChange.unavailable') as TranslationKey
                                )}
                            </p>
                        )
                    ) : (
                        <p>{t('admin-billing.subscriptionPlanChange.invalidId')}</p>
                    )}
                    {/* Outside the form: the refetch after a refusal may leave no form to show. */}
                    {failure && !result ? (
                        <p role="alert">
                            {planChangeRefusalText({ error: failure.error, t, formatDate: date })}
                        </p>
                    ) : null}
                </CardContent>
            </Card>
        </PermissionGate>
    );
}
