import type { TranslationKey } from '@repo/i18n';
import {
    type EntityRef,
    type ExternalRefundSettlementRequest,
    ExternalRefundSettlementRequestSchema,
    type ExternalRefundSettlementResponse
} from '@repo/schemas';
import { type ReactNode, useState } from 'react';
import { EntityRefText } from '@/components/entity-ref/EntityRef';
import { entityRefContext, entityRefTitle } from '@/components/entity-ref/entity-ref-text';
import { Button } from '@/components/ui/button';
import { Label } from '@/components/ui/label';
import { useTranslations } from '@/hooks/use-translations';
import { parseMajorToMinor } from '@/lib/format-helpers';
import {
    formatTypedRefundAmount,
    RefundAmountField
} from '../../billing-refunds/components/RefundAmountField';
import { RefundPaymentText } from '../../billing-refunds/components/RefundPaymentText';
import { refundAmountFieldText } from '../../billing-refunds/refund-amount';
import { useSettleExternalRefund } from '../hooks/useSettleExternal';
import { Action14Field, readAction14Rejection } from './action14-shared';

/** Payment prefilled into action 14. */
export interface ExternalRefundSettlementPayment {
    readonly paymentId: string;
    readonly source: 'PAYMENT' | 'MANUAL_PAYMENT';
    readonly amountMinor: number | null;
    /** Whose payment it is, what it paid, how much and when. */
    readonly ref: EntityRef;
}

/** Props for {@link ExternalRefundSettlementForm}. RO-RO. */
interface ExternalRefundSettlementFormBaseProps {
    /** Suffix of the element ids (`action14-payment-<idSuffix>` ...). */
    readonly idSuffix: string;
    /** `data-testid` of the section; the confirmation is `<testId>-confirmation`. */
    readonly testId: string;
    /** Optional `data-reason` of the section (the mark path sets it). */
    readonly dataReason?: string;
    /** Whose it is, repeated in the confirmation (the mark path sets it). */
    readonly subject?: ReactNode;
    readonly payments: readonly ExternalRefundSettlementPayment[];
    readonly defaultChannel: 'BANK_TRANSFER' | 'PROVIDER_PANEL';
    /** Writes the success text; `amount` is the settled amount, already formatted. */
    readonly describeSuccess: (input: {
        readonly response: ExternalRefundSettlementResponse;
        readonly amount: string;
    }) => string;
    /**
     * Called once, after a settlement was recorded, with the response and the success text. It
     * lets a host that re-reads its list keep that text visible once the settled row is gone.
     */
    readonly onSettled?: (input: {
        readonly response: ExternalRefundSettlementResponse;
        readonly message: string;
    }) => void;
}

/** Exactly one settlement reference kind may be supplied. */
export type ExternalRefundSettlementFormProps = ExternalRefundSettlementFormBaseProps &
    (
        | {
              /** The open RF1 this settlement closes (AC:B5:41); absent on the mark path. */
              readonly requestedRefund?: {
                  readonly refundId: string;
                  readonly amountMinor: number;
              };
              readonly failedRefund?: never;
          }
        | {
              readonly requestedRefund?: never;
              /** Provider-rejected refund answered by a new RF4 row. */
              readonly failedRefund: { readonly refundId: string };
          }
    );

/** Renders the shared action 14 refund settlement form. */
export function ExternalRefundSettlementForm({
    idSuffix,
    testId,
    dataReason,
    subject,
    payments,
    defaultChannel,
    requestedRefund,
    failedRefund,
    describeSuccess,
    onSettled
}: ExternalRefundSettlementFormProps) {
    const { t } = useTranslations();
    const mutation = useSettleExternalRefund();
    const [selectedId, setSelectedId] = useState(payments[0]?.paymentId ?? '');
    const [amount, setAmount] = useState(() =>
        refundAmountFieldText({ amountMinor: payments[0]?.amountMinor ?? null })
    );
    const [channel, setChannel] = useState(defaultChannel);
    const [reference, setReference] = useState('');
    const [scope, setScope] = useState<'TOTAL' | 'PARTIAL'>('TOTAL');
    const [note, setNote] = useState('');
    const [choice, setChoice] = useState<'CLOSE_WITH_SETTLED_AMOUNT' | 'SETTLE_SEPARATELY' | ''>(
        ''
    );
    const [confirming, setConfirming] = useState(false);
    const [errorKey, setErrorKey] = useState<TranslationKey | null>(null);
    const [result, setResult] = useState<string | null>(null);
    const payment = payments.find(({ paymentId }) => paymentId === selectedId);
    const source = payment?.source ?? 'PAYMENT';
    const typedMinor = parseMajorToMinor({ text: amount });
    const amountMinor = typedMinor ?? 0;
    const differs = requestedRefund !== undefined && amountMinor !== requestedRefund.amountMinor;
    const body: ExternalRefundSettlementRequest = {
        ...(source === 'PAYMENT'
            ? { paymentId: selectedId }
            : { manualPaymentId: selectedId, manualPaymentScope: scope }),
        amount: amountMinor,
        channel,
        reference,
        reason: source === 'PAYMENT' ? 'OUT_OF_FLOW_REFUND' : 'MANUAL_PAYMENT_REFUND',
        ...(note.trim() ? { note: note.trim() } : {}),
        ...(requestedRefund ? { refundId: requestedRefund.refundId } : {}),
        ...(failedRefund ? { refundId: failedRefund.refundId } : {}),
        ...(differs && choice ? { onAmountMismatch: choice } : {})
    };
    const valid =
        typedMinor !== null && ExternalRefundSettlementRequestSchema.safeParse(body).success;
    const confirmText = t('admin-billing.reconciliationMarks.action14.confirmRefund', {
        amount: formatTypedRefundAmount({ amountMinor }),
        channel: t(
            `admin-billing.reconciliationMarks.action14.channels.${channel}` as TranslationKey
        ),
        reference
    });
    const confirm = async () => {
        setErrorKey(null);
        try {
            const response = await mutation.mutateAsync(body);
            const message = describeSuccess({
                response,
                amount: formatTypedRefundAmount({ amountMinor })
            });
            setResult(message);
            onSettled?.({ response, message });
        } catch (error) {
            setErrorKey(readAction14Rejection({ error }));
            setConfirming(false);
            setChoice('');
        }
    };
    return (
        <section
            data-testid={testId}
            data-reason={dataReason}
            className="space-y-3 border-t pt-3"
        >
            <h3 className="font-semibold">
                {t('admin-billing.reconciliationMarks.action14.title')}
            </h3>
            {result ? (
                // A host that keeps the success text itself (onSettled) shows it outside this form.
                onSettled ? null : (
                    <p role="status">{result}</p>
                )
            ) : confirming ? (
                <div className="space-y-2">
                    <p data-testid={`${testId}-confirmation`}>
                        {confirmText}
                        {payment ? <RefundPaymentText payment={payment.ref} /> : null}
                        {subject}
                    </p>
                    {differs && requestedRefund ? (
                        <fieldset className="space-y-2">
                            <legend>
                                {t(
                                    'admin-billing.subscriptionRevocation.settlement.mismatch.notice',
                                    {
                                        amount: formatTypedRefundAmount({ amountMinor }),
                                        requested: formatTypedRefundAmount({
                                            amountMinor: requestedRefund.amountMinor
                                        })
                                    }
                                )}
                            </legend>
                            {(['CLOSE_WITH_SETTLED_AMOUNT', 'SETTLE_SEPARATELY'] as const).map(
                                (value) => (
                                    <label
                                        key={value}
                                        className="flex gap-2"
                                    >
                                        <input
                                            type="radio"
                                            name={`${testId}-mismatch`}
                                            value={value}
                                            checked={choice === value}
                                            onChange={() => setChoice(value)}
                                        />
                                        {t(
                                            `admin-billing.subscriptionRevocation.settlement.mismatch.${value}` as TranslationKey
                                        )}
                                    </label>
                                )
                            )}
                        </fieldset>
                    ) : null}
                    <Button
                        disabled={mutation.isPending || (differs && !choice)}
                        onClick={() => void confirm()}
                    >
                        {t('admin-billing.reconciliationMarks.action14.confirm')}
                    </Button>
                    <Button
                        variant="outline"
                        onClick={() => {
                            setConfirming(false);
                            setChoice('');
                        }}
                    >
                        {t('admin-billing.reconciliationMarks.action14.back')}
                    </Button>
                </div>
            ) : (
                <div className="grid gap-3 sm:grid-cols-2">
                    {payments.length > 1 ? (
                        <div className="space-y-1">
                            <Label htmlFor={`action14-payment-${idSuffix}`}>
                                {t('admin-billing.reconciliationMarks.action14.payment')}
                            </Label>
                            <select
                                id={`action14-payment-${idSuffix}`}
                                className="w-full rounded-md border bg-background p-2"
                                value={selectedId}
                                onChange={(event) => {
                                    setSelectedId(event.target.value);
                                    const next = payments.find(
                                        ({ paymentId }) => paymentId === event.target.value
                                    );
                                    setAmount(
                                        refundAmountFieldText({
                                            amountMinor: next?.amountMinor ?? null
                                        })
                                    );
                                }}
                            >
                                {payments.map((item) => (
                                    <option
                                        key={item.paymentId}
                                        value={item.paymentId}
                                    >
                                        {[
                                            entityRefTitle({ entity: item.ref, t }),
                                            entityRefContext({ entity: item.ref, t })
                                        ]
                                            .filter(Boolean)
                                            .join(' · ')}
                                    </option>
                                ))}
                            </select>
                        </div>
                    ) : (
                        <p className="self-end text-sm">
                            {t('admin-billing.reconciliationMarks.action14.payment')}:{' '}
                            {payment ? <EntityRefText entity={payment.ref} /> : null}
                        </p>
                    )}
                    <RefundAmountField
                        label={t('admin-billing.reconciliationMarks.action14.amount')}
                        value={amount}
                        onChange={setAmount}
                    />
                    {source === 'MANUAL_PAYMENT' ? (
                        <div className="space-y-1">
                            <Label htmlFor={`action14-scope-${idSuffix}`}>
                                {t('admin-billing.reconciliationMarks.action14.scope')}
                            </Label>
                            <select
                                id={`action14-scope-${idSuffix}`}
                                className="w-full rounded-md border bg-background p-2"
                                value={scope}
                                onChange={(event) =>
                                    setScope(event.target.value as 'TOTAL' | 'PARTIAL')
                                }
                            >
                                <option value="TOTAL">TOTAL</option>
                                <option value="PARTIAL">PARTIAL</option>
                            </select>
                        </div>
                    ) : null}
                    <div className="space-y-1">
                        <Label htmlFor={`action14-channel-${idSuffix}`}>
                            {t('admin-billing.reconciliationMarks.action14.channel')}
                        </Label>
                        <select
                            id={`action14-channel-${idSuffix}`}
                            className="w-full rounded-md border bg-background p-2"
                            value={channel}
                            onChange={(event) => setChannel(event.target.value as typeof channel)}
                        >
                            <option value="BANK_TRANSFER">
                                {t(
                                    'admin-billing.reconciliationMarks.action14.channels.BANK_TRANSFER'
                                )}
                            </option>
                            <option value="PROVIDER_PANEL">
                                {t(
                                    'admin-billing.reconciliationMarks.action14.channels.PROVIDER_PANEL'
                                )}
                            </option>
                        </select>
                    </div>
                    <Action14Field
                        label={t('admin-billing.reconciliationMarks.action14.reference')}
                        value={reference}
                        onChange={setReference}
                    />
                    <Action14Field
                        label={t('admin-billing.reconciliationMarks.action14.note')}
                        value={note}
                        onChange={setNote}
                    />
                    <Button
                        disabled={!valid}
                        onClick={() => {
                            setErrorKey(null);
                            setConfirming(true);
                            setChoice('');
                        }}
                    >
                        {t('admin-billing.reconciliationMarks.action14.review')}
                    </Button>
                </div>
            )}
            {errorKey ? <p role="alert">{t(errorKey)}</p> : null}
        </section>
    );
}
