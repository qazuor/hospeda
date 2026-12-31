/**
 * @file RefundRemainderSettlementForm.tsx
 * Action 14 over a `CONFIRMED` refund the provider accepted only in part (HOS-2406), or stuck on a
 * provider call unanswered for more than 24 hours that «Retry with MP» no longer resends (HOS-2538):
 * the person records what they refunded by hand from the MP panel, and the refund closes. With a
 * `picker` the refund is chosen from the stuck-refund list (HOS-2560); without one its id is typed
 * by hand («Operar por ID»).
 */

import type { TranslationKey } from '@repo/i18n';
import {
    type RefundRemainderSettlementRequest,
    RefundRemainderSettlementRequestSchema,
    type SettleRefundRemainderRejection,
    type StuckRefund
} from '@repo/schemas';
import { useEffect, useState } from 'react';
import { z } from 'zod';
import { Button } from '@/components/ui/button';
import { Card, CardContent } from '@/components/ui/card';
import { useTranslations } from '@/hooks/use-translations';
import { isApiError } from '@/lib/errors';
import { formatMinorUnits, parseMajorToMinor } from '@/lib/format-helpers';
import {
    Action14Field,
    type Action14Rejection,
    readAction14Rejection
} from '../../billing-reconciliation/components/action14-shared';
import { useSettleRefundRemainder } from '../hooks/useSettleRefundRemainder';
import { formatTypedRefundAmount, RefundAmountField } from './RefundAmountField';
import { StuckRefundPicker, type StuckRefundPickerProps } from './StuckRefundPicker';
import { StuckRefundText } from './StuckRefundText';

/**
 * Rejections only the remainder settlement answers; the rest reuse action 14's messages. The map
 * is exhaustive over the shared tuple minus action 14's reasons, so a new remainder-only code
 * breaks the typecheck.
 */
const REMAINDER_REJECTION_KEYS: Readonly<
    Record<Exclude<SettleRefundRemainderRejection, Action14Rejection>, TranslationKey>
> = {
    REFUND_NOT_CONFIRMED: 'admin-billing.proposedRefunds.remainder.rejections.REFUND_NOT_CONFIRMED',
    REFUND_CALL_UNANSWERED:
        'admin-billing.proposedRefunds.remainder.rejections.REFUND_CALL_UNANSWERED',
    REFUND_HAS_NO_ACCEPTED_CALL:
        'admin-billing.proposedRefunds.remainder.rejections.REFUND_HAS_NO_ACCEPTED_CALL',
    REMAINDER_AMOUNT_MISMATCH:
        'admin-billing.proposedRefunds.remainder.rejections.REMAINDER_AMOUNT_MISMATCH',
    ACCEPTED_PART_NOT_ACCREDITED:
        'admin-billing.proposedRefunds.remainder.rejections.ACCEPTED_PART_NOT_ACCREDITED',
    REMAINDER_NOT_FOUND_AT_PROVIDER:
        'admin-billing.proposedRefunds.remainder.rejections.REMAINDER_NOT_FOUND_AT_PROVIDER',
    OTHER_REFUND_CALL_UNANSWERED:
        'admin-billing.proposedRefunds.remainder.rejections.OTHER_REFUND_CALL_UNANSWERED',
    UNCITED_PROVIDER_REFUND_ON_CHARGE:
        'admin-billing.proposedRefunds.remainder.rejections.UNCITED_PROVIDER_REFUND_ON_CHARGE',
    REFUND_RETRY_IN_PROGRESS:
        'admin-billing.proposedRefunds.remainder.rejections.REFUND_RETRY_IN_PROGRESS'
};

const RefundIdSchema = z.string().uuid();

/**
 * Maps a remainder settlement error to its localized message.
 *
 * @param input - The thrown error.
 * @returns The translation key to show.
 */
export function readRemainderRejection({ error }: { readonly error: unknown }): TranslationKey {
    const payload = isApiError(error) ? error.body : null;
    const reason = (payload as { error?: { reason?: string } } | null)?.error?.reason;
    if (typeof reason === 'string' && Object.hasOwn(REMAINDER_REJECTION_KEYS, reason)) {
        return REMAINDER_REJECTION_KEYS[
            reason as Exclude<SettleRefundRemainderRejection, Action14Rejection>
        ];
    }
    return readAction14Rejection({ error });
}

/**
 * Renders the remainder settlement form.
 *
 * @param props.picker - Picks the refund from the stuck-refund list; when absent the id is typed.
 * @param props.listed - Without a picker: the loaded stuck refunds, to name a typed id found there.
 */
export function RefundRemainderSettlementForm({
    picker,
    listed
}: {
    readonly picker?: StuckRefundPickerProps;
    readonly listed?: readonly StuckRefund[];
}) {
    const { t } = useTranslations();
    const mutation = useSettleRefundRemainder();
    const [refundId, setRefundId] = useState('');
    const [amount, setAmount] = useState('');
    const [reference, setReference] = useState('');
    const [note, setNote] = useState('');
    const [confirming, setConfirming] = useState(false);
    const [errorKey, setErrorKey] = useState<TranslationKey | null>(null);
    const [result, setResult] = useState<string | null>(null);
    const pickedId = picker?.value ?? '';
    // A refund picked from the list (a row's action or the selector) starts a fresh decision; the
    // selection going empty, as when a settled refund leaves the list, keeps the last outcome shown.
    useEffect(() => {
        if (pickedId === '') return;
        setResult(null);
        setConfirming(false);
        setErrorKey(null);
    }, [pickedId]);
    const trimmedId = (picker ? picker.value : refundId).trim();
    const refund = (picker?.refunds ?? listed)?.find(
        (item) => item.refundId === trimmedId.toLowerCase()
    );
    // The list refetching can empty the picked id while the confirm step shows: never confirm a blank id.
    const idIsValid = RefundIdSchema.safeParse(trimmedId).success;
    useEffect(() => {
        if (!idIsValid) setConfirming(false);
    }, [idIsValid]);
    const amountMinor = parseMajorToMinor({ text: amount });
    const body: RefundRemainderSettlementRequest = {
        amount: amountMinor ?? 0,
        reference: reference.trim(),
        ...(note.trim() ? { note: note.trim() } : {})
    };
    const valid =
        amountMinor !== null &&
        RefundIdSchema.safeParse(trimmedId).success &&
        RefundRemainderSettlementRequestSchema.safeParse(body).success;
    // The answer names no currency, so its amounts carry no symbol.
    const money = (minor: number) => formatMinorUnits({ amountMinor: minor, currency: null });
    const confirm = async () => {
        setErrorKey(null);
        try {
            const response = await mutation.mutateAsync({ refundId: trimmedId, body });
            setResult(
                t('admin-billing.proposedRefunds.remainder.success', {
                    accepted: money(response.acceptedAmount),
                    remainder: money(response.remainderAmount)
                })
            );
        } catch (error) {
            setErrorKey(readRemainderRejection({ error }));
            setConfirming(false);
        }
    };
    return (
        <Card>
            <CardContent className="space-y-3 pt-6">
                <section
                    data-testid={
                        picker ? 'refund-remainder-settlement' : 'refund-remainder-settlement-by-id'
                    }
                    className="space-y-3"
                >
                    <h2 className="font-semibold">
                        {t('admin-billing.proposedRefunds.remainder.title')}
                    </h2>
                    <p className="text-muted-foreground text-sm">
                        {t('admin-billing.proposedRefunds.remainder.description')}
                    </p>
                    {result ? (
                        <p role="status">{result}</p>
                    ) : confirming ? (
                        <div className="space-y-2">
                            <StuckRefundText refund={refund} />
                            <p data-testid="refund-remainder-confirmation">
                                {t('admin-billing.proposedRefunds.remainder.confirmText', {
                                    amount: formatTypedRefundAmount({ amountMinor: body.amount }),
                                    reference: body.reference
                                })}
                            </p>
                            <div className="flex gap-2">
                                <Button
                                    disabled={mutation.isPending}
                                    onClick={() => void confirm()}
                                >
                                    {t('admin-billing.proposedRefunds.remainder.confirm')}
                                </Button>
                                <Button
                                    variant="outline"
                                    onClick={() => setConfirming(false)}
                                >
                                    {t('admin-billing.proposedRefunds.remainder.back')}
                                </Button>
                            </div>
                        </div>
                    ) : (
                        <div className="grid gap-3 sm:grid-cols-2">
                            {picker ? (
                                <StuckRefundPicker {...picker} />
                            ) : (
                                <Action14Field
                                    label={t('admin-billing.proposedRefunds.remainder.refundId')}
                                    value={refundId}
                                    onChange={setRefundId}
                                />
                            )}
                            <RefundAmountField
                                label={t('admin-billing.proposedRefunds.remainder.amount')}
                                value={amount}
                                onChange={setAmount}
                            />
                            <Action14Field
                                label={t('admin-billing.proposedRefunds.remainder.reference')}
                                value={reference}
                                onChange={setReference}
                            />
                            <Action14Field
                                label={t('admin-billing.proposedRefunds.remainder.note')}
                                value={note}
                                onChange={setNote}
                            />
                            <Button
                                disabled={!valid}
                                onClick={() => {
                                    setErrorKey(null);
                                    setConfirming(true);
                                }}
                            >
                                {t('admin-billing.proposedRefunds.remainder.review')}
                            </Button>
                        </div>
                    )}
                    {errorKey ? <p role="alert">{t(errorKey)}</p> : null}
                </section>
            </CardContent>
        </Card>
    );
}
