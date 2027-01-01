/**
 * @file LiftReconciliationMarkAction.tsx
 * Confirmation dialog for administrative action 7 (ACC:7, S15).
 */

import { formatCurrency, type TranslationKey } from '@repo/i18n';
import {
    CHARGEBACK_OUTCOME_VALUES,
    type ChargebackOutcomeValue,
    type EntityRef,
    PermissionEnum,
    type ReconciliationMarkListResponseSchema
} from '@repo/schemas';
import { useQueryClient } from '@tanstack/react-query';
import { useState } from 'react';
import type { z } from 'zod';
import { PermissionGate } from '@/components/auth/PermissionGate';
import { EntityRefText } from '@/components/entity-ref/EntityRef';
import {
    AlertDialog,
    AlertDialogCancel,
    AlertDialogContent,
    AlertDialogDescription,
    AlertDialogFooter,
    AlertDialogHeader,
    AlertDialogTitle
} from '@/components/ui/alert-dialog';
import { Button } from '@/components/ui/button';
import { useToast } from '@/components/ui/ToastProvider';
import { useTranslations } from '@/hooks/use-translations';
import { useLiftReconciliationMarkMutation } from '../hooks/useLiftReconciliationMark';
import { LIFT_REASON_KEYS, readLiftReason } from '../lift-reasons';
import { RECONCILIATION_REASON_KEYS, reconciliationLabel } from '../reconciliation-labels';
import { MarkSubjectText } from './MarkSubjectText';

type Mark = z.infer<typeof ReconciliationMarkListResponseSchema>['items'][number];
type Proposal = Mark['defaultProposal'];

const PROPOSALS: Readonly<Record<Proposal, TranslationKey>> = {
    REFUND: 'admin-billing.reconciliationMarks.proposals.refund',
    REFUND_DIFFERENCE: 'admin-billing.reconciliationMarks.proposals.refundDifference',
    NO_REFUND: 'admin-billing.reconciliationMarks.proposals.noRefund',
    NONE: 'admin-billing.reconciliationMarks.proposals.none'
};

/** Copy of each chargeback outcome choice (HOS-2780 D-6). */
const CHARGEBACK_OUTCOME_KEYS: Readonly<Record<ChargebackOutcomeValue, TranslationKey>> = {
    UPHELD: 'admin-billing.reconciliationMarks.lift.chargebackOutcome.upheld',
    REVERSED: 'admin-billing.reconciliationMarks.lift.chargebackOutcome.reversed'
};

/** Whether the reference of a payment says no amount: a manual one without a receipt. */
function recordsNoAmount({ name }: EntityRef): boolean {
    return (
        name === null ||
        typeof name === 'string' ||
        name.kind !== 'payment' ||
        name.amountMinor === null
    );
}

/** Props for the lift action of one actionable mark. */
export interface LiftReconciliationMarkActionProps {
    /** Mark and version shown in its article. */
    readonly mark: Mark;
    /** Current locale for the displayed payment amounts. */
    readonly locale: string;
}

/** Renders a permission gated button and explicit action 7 confirmation. */
export function LiftReconciliationMarkAction({ mark, locale }: LiftReconciliationMarkActionProps) {
    const { t } = useTranslations();
    const { addToast } = useToast();
    const queryClient = useQueryClient();
    const mutation = useLiftReconciliationMarkMutation();
    const [open, setOpen] = useState(false);
    const [selected, setSelected] = useState<ReadonlySet<string>>(new Set());
    const [note, setNote] = useState('');
    const [errorKey, setErrorKey] = useState<TranslationKey | null>(null);
    const [chargebackOutcome, setChargebackOutcome] = useState<ChargebackOutcomeValue | null>(null);
    // HOS-2780 D-6: only a chargeback mark asks how it ended, and it cannot be lifted without it.
    const asksChargebackOutcome = mark.reason === 'CONTRACARGO';
    const outcomeMissing = asksChargebackOutcome && chargebackOutcome === null;
    const unresolved = mark.payments.filter((payment) => payment.resolvedAt === null);
    const unresolvedLeft = unresolved.some(
        (payment) => !selected.has(`${payment.source}:${payment.paymentId}`)
    );

    const confirm = async () => {
        if (mutation.isPending || outcomeMissing) return;
        setErrorKey(null);
        const resolveWithoutRefund = unresolved
            .filter((payment) => selected.has(`${payment.source}:${payment.paymentId}`))
            .map(({ source, paymentId }) => ({ source, paymentId }));
        try {
            await mutation.mutateAsync({
                markId: mark.markId,
                expectedVersion: mark.version,
                resolveWithoutRefund,
                ...(note.trim().length > 0 ? { note: note.trim() } : {}),
                ...(asksChargebackOutcome && chargebackOutcome ? { chargebackOutcome } : {})
            });
            setOpen(false);
            addToast({
                message: t('admin-billing.reconciliationMarks.lift.success'),
                variant: 'success'
            });
        } catch (error) {
            const reason = readLiftReason({ error });
            setErrorKey(
                reason ? LIFT_REASON_KEYS[reason] : 'admin-billing.reconciliationMarks.lift.error'
            );
            if (reason === 'MARK_VERSION_CONFLICT') {
                await queryClient.invalidateQueries({
                    queryKey: ['billing-reconciliation', 'marks']
                });
            }
        }
    };

    // A page-charge mark that still holds its charge's payment closes only through a refund
    // (HOS-2179 D1, owner option 3): the server refuses to lift it, so the action stays closed.
    if (mark.liftRequiresRefund)
        return (
            <PermissionGate permissions={[PermissionEnum.BILLING_LIFT_RECONCILIATION_MARK]}>
                <div className="grid gap-1">
                    <Button
                        data-testid="reconciliation-mark-lift"
                        disabled
                        aria-describedby={`reconciliation-mark-lift-requires-refund-${mark.markId}`}
                    >
                        {t('admin-billing.reconciliationMarks.lift.button')}
                    </Button>
                    <p
                        id={`reconciliation-mark-lift-requires-refund-${mark.markId}`}
                        data-testid="reconciliation-mark-lift-requires-refund"
                        className="text-muted-foreground text-sm"
                    >
                        {t('admin-billing.reconciliationMarks.lift.requiresRefund')}
                    </p>
                </div>
            </PermissionGate>
        );

    return (
        <PermissionGate permissions={[PermissionEnum.BILLING_LIFT_RECONCILIATION_MARK]}>
            <AlertDialog
                open={open}
                onOpenChange={(nextOpen) => {
                    setOpen(nextOpen);
                    if (!nextOpen) {
                        setErrorKey(null);
                        setChargebackOutcome(null);
                    }
                }}
            >
                <Button
                    data-testid="reconciliation-mark-lift"
                    onClick={() => setOpen(true)}
                >
                    {t('admin-billing.reconciliationMarks.lift.button')}
                </Button>
                <AlertDialogContent data-testid="reconciliation-mark-lift-dialog">
                    <AlertDialogHeader>
                        <AlertDialogTitle>
                            {t('admin-billing.reconciliationMarks.lift.title')}
                        </AlertDialogTitle>
                        <AlertDialogDescription>
                            {t('admin-billing.reconciliationMarks.lift.description')}
                            <MarkSubjectText subject={mark.subject} />
                        </AlertDialogDescription>
                    </AlertDialogHeader>
                    <p data-testid="reconciliation-mark-lift-reason">
                        {mark.reasonNumber} ·{' '}
                        {reconciliationLabel({
                            map: RECONCILIATION_REASON_KEYS,
                            value: mark.reason,
                            t
                        })}
                    </p>
                    <p>
                        {t('admin-billing.reconciliationMarks.proposal')}:{' '}
                        {t(PROPOSALS[mark.defaultProposal])}
                    </p>
                    {mark.totalAmount.map((total) => (
                        <p key={total.currency}>
                            {t('admin-billing.reconciliationMarks.total')}:{' '}
                            {formatCurrency({
                                value: total.amountMinor / 100,
                                currency: total.currency,
                                locale
                            })}
                        </p>
                    ))}
                    {unresolved.map((payment) => {
                        const key = `${payment.source}:${payment.paymentId}`;
                        return (
                            <label
                                key={key}
                                className="flex items-start gap-2"
                            >
                                <input
                                    type="checkbox"
                                    data-testid="reconciliation-mark-lift-without-refund"
                                    checked={selected.has(key)}
                                    onChange={(event) =>
                                        setSelected((current) => {
                                            const next = new Set(current);
                                            if (event.target.checked) next.add(key);
                                            else next.delete(key);
                                            return next;
                                        })
                                    }
                                />
                                <span>
                                    <EntityRefText entity={payment.ref} />
                                    {recordsNoAmount(payment.ref) &&
                                    payment.amountMinor !== null &&
                                    payment.currency !== null
                                        ? ` · ${formatCurrency({
                                              value: payment.amountMinor / 100,
                                              currency: payment.currency,
                                              locale
                                          })}`
                                        : null}
                                    {' · '}
                                    {t('admin-billing.reconciliationMarks.lift.withoutRefund')}
                                </span>
                            </label>
                        );
                    })}
                    {asksChargebackOutcome ? (
                        <fieldset
                            className="grid gap-2"
                            data-testid="reconciliation-mark-lift-chargeback-outcome"
                            aria-describedby={
                                outcomeMissing
                                    ? `reconciliation-mark-lift-outcome-required-${mark.markId}`
                                    : undefined
                            }
                        >
                            <legend className="font-medium">
                                {t(
                                    'admin-billing.reconciliationMarks.lift.chargebackOutcome.label'
                                )}
                            </legend>
                            {CHARGEBACK_OUTCOME_VALUES.map((outcome) => (
                                <label
                                    key={outcome}
                                    className="flex items-center gap-2"
                                >
                                    <input
                                        type="radio"
                                        name={`reconciliation-mark-lift-outcome-${mark.markId}`}
                                        value={outcome}
                                        required
                                        data-testid={`reconciliation-mark-lift-outcome-${outcome}`}
                                        checked={chargebackOutcome === outcome}
                                        onChange={() => setChargebackOutcome(outcome)}
                                    />
                                    <span>{t(CHARGEBACK_OUTCOME_KEYS[outcome])}</span>
                                </label>
                            ))}
                            {outcomeMissing ? (
                                <p
                                    id={`reconciliation-mark-lift-outcome-required-${mark.markId}`}
                                    className="text-muted-foreground text-sm"
                                >
                                    {t(
                                        'admin-billing.reconciliationMarks.lift.chargebackOutcome.required'
                                    )}
                                </p>
                            ) : null}
                        </fieldset>
                    ) : null}
                    {unresolvedLeft ? (
                        <p>{t('admin-billing.reconciliationMarks.lift.unresolvedNotice')}</p>
                    ) : null}
                    <label className="grid gap-2">
                        <span>{t('admin-billing.reconciliationMarks.lift.note')}</span>
                        <textarea
                            value={note}
                            onChange={(event) => setNote(event.target.value)}
                        />
                    </label>
                    {errorKey ? (
                        <p
                            role="alert"
                            data-testid="reconciliation-mark-lift-error"
                        >
                            {t(errorKey)}
                        </p>
                    ) : null}
                    <AlertDialogFooter>
                        <AlertDialogCancel asChild>
                            <Button
                                variant="outline"
                                disabled={mutation.isPending}
                            >
                                {t('admin-billing.reconciliationMarks.lift.cancel')}
                            </Button>
                        </AlertDialogCancel>
                        <Button
                            data-testid="reconciliation-mark-lift-confirm"
                            onClick={() => void confirm()}
                            disabled={mutation.isPending || outcomeMissing}
                        >
                            {t('admin-billing.reconciliationMarks.lift.confirm')}
                        </Button>
                    </AlertDialogFooter>
                </AlertDialogContent>
            </AlertDialog>
        </PermissionGate>
    );
}
