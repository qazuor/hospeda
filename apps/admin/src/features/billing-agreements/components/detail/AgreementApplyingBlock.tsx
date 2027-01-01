import type { AdminAgreementDetailResponse } from '@repo/schemas';
import { useRef, useState } from 'react';
import { z } from 'zod';
import { Button } from '@/components/ui/button';
import {
    Dialog,
    DialogContent,
    DialogDescription,
    DialogHeader,
    DialogTitle
} from '@/components/ui/dialog';
import { useTranslations } from '@/hooks/use-translations';
import { isApiError } from '@/lib/errors';
import { useAgreementMutations } from '../../hooks/useAgreementMutations';
import { agreementErrorMessage } from '../../lib/agreement-error-message';
import { formatAgreementAmount } from '../../lib/agreement-format';

const unexpectedSchema = z.object({
    error: z.object({
        reason: z.literal('AGREEMENT_PROVIDER_AMOUNT_UNEXPECTED'),
        details: z.object({ providerAmountMinor: z.number().int() })
    })
});

/** Resolves a pending decrease without losing its answer when the version changes state. */
export function AgreementApplyingBlock({
    detail
}: {
    readonly detail: AdminAgreementDetailResponse;
}) {
    const { t } = useTranslations();
    const { apply, abandon } = useAgreementMutations({ agreementId: detail.agreementId });
    const [target, setTarget] = useState<{ versionId: string; action: 'apply' | 'abandon' } | null>(
        null
    );
    const sending = useRef(false);
    const version = detail.versions.find((row) => row.status === 'APPLYING');
    const busy = apply.isPending || abandon.isPending;
    const mutation = target?.action === 'abandon' ? abandon : apply;
    const unexpected = isApiError(apply.error)
        ? unexpectedSchema.safeParse(apply.error.body)
        : undefined;
    const canAct =
        version?.versionId === target?.versionId &&
        (target?.action === 'abandon' || detail.payer?.status === 'ACTIVE');
    async function confirm() {
        if (!target || !canAct || sending.current || mutation.isSuccess) return;
        sending.current = true;
        try {
            if (target.action === 'abandon')
                await abandon.mutateAsync({ versionId: target.versionId });
            else
                await apply.mutateAsync({
                    versionId: target.versionId,
                    ...(unexpected?.success
                        ? {
                              confirmResendOverAmountMinor:
                                  unexpected.data.error.details.providerAmountMinor
                          }
                        : {})
                });
        } catch {
            /* The reason is rendered inline. */
        } finally {
            sending.current = false;
        }
    }
    function open(action: 'apply' | 'abandon') {
        if (!version) return;
        apply.reset();
        abandon.reset();
        setTarget({ versionId: version.versionId, action });
    }
    return (
        <section className="space-y-3">
            {version && (
                <>
                    <p role="status">{t('admin-billing.agreements.decrease.pending')}</p>
                    <Button
                        disabled={busy || detail.payer?.status !== 'ACTIVE'}
                        onClick={() => open('apply')}
                    >
                        {t('admin-billing.agreements.decrease.retry')}
                    </Button>
                    <Button
                        variant="destructive"
                        disabled={busy}
                        onClick={() => open('abandon')}
                    >
                        {t('admin-billing.agreements.decrease.abandon')}
                    </Button>
                </>
            )}
            <Dialog
                open={target !== null}
                onOpenChange={(next) => {
                    if (!next && !sending.current) setTarget(null);
                }}
            >
                <DialogContent>
                    <DialogHeader>
                        <DialogTitle>
                            {t(
                                target?.action === 'abandon'
                                    ? 'admin-billing.agreements.decrease.abandon'
                                    : 'admin-billing.agreements.decrease.retry'
                            )}
                        </DialogTitle>
                        <DialogDescription>
                            {t(
                                target?.action === 'abandon'
                                    ? 'admin-billing.agreements.decrease.abandonConfirmation'
                                    : 'admin-billing.agreements.decrease.retryConfirmation'
                            )}
                        </DialogDescription>
                    </DialogHeader>
                    {mutation.error && (
                        <p role="alert">{agreementErrorMessage({ error: mutation.error, t })}</p>
                    )}
                    {unexpected?.success && target?.action === 'apply' && (
                        <p>
                            {t('admin-billing.agreements.decrease.unexpectedAmount', {
                                amount: formatAgreementAmount({
                                    amountMinor: unexpected.data.error.details.providerAmountMinor
                                })
                            })}
                        </p>
                    )}
                    {mutation.data && (
                        <p role="status">
                            {t(
                                mutation.data.status === 'ACTIVE'
                                    ? 'admin-billing.agreements.decrease.applied'
                                    : mutation.data.status === 'FAILED'
                                      ? 'admin-billing.agreements.decrease.abandoned'
                                      : 'admin-billing.agreements.decrease.pending'
                            )}
                        </p>
                    )}
                    {!mutation.isSuccess && (
                        <Button
                            disabled={busy || !canAct}
                            onClick={() => void confirm()}
                        >
                            {t(
                                busy
                                    ? 'admin-billing.agreements.settings.saving'
                                    : 'admin-billing.agreements.link.confirm'
                            )}
                        </Button>
                    )}
                    <Button
                        variant="outline"
                        disabled={busy}
                        onClick={() => setTarget(null)}
                    >
                        {t('admin-billing.agreements.link.cancel')}
                    </Button>
                </DialogContent>
            </Dialog>
        </section>
    );
}
