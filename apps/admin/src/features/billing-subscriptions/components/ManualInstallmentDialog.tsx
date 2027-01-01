import type { TranslationKey } from '@repo/i18n';
import { type ReactNode, useId, useRef, useState } from 'react';
import { Button } from '@/components/ui/button';
import {
    Dialog,
    DialogContent,
    DialogDescription,
    DialogFooter,
    DialogHeader,
    DialogTitle
} from '@/components/ui/dialog';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { useDirtyDialog } from '@/hooks/use-dirty-dialog';
import { useTranslations } from '@/hooks/use-translations';
import { isApiContractError, isApiError } from '@/lib/errors';
import { contractErrorMessage } from '@/lib/errors/contract-error-message';
import {
    type ManualInstallmentAction,
    useManualInstallmentActions
} from '../hooks/useManualInstallmentActions';

import { manualInstallmentRejectionKey } from './manual-installment-rejections';

/** Common preview, confirmation and error states for a single administrative payment action. */
export function ManualInstallmentDialog<Preview, Result>({
    subscriptionId,
    confirmationId,
    action,
    title,
    description,
    editableProof = false,
    renderPreview,
    renderResult,
    alternative,
    onClose
}: {
    readonly subscriptionId: string;
    readonly confirmationId: string;
    readonly action: ManualInstallmentAction<Preview, Result>;
    readonly title: string;
    readonly description: string;
    readonly editableProof?: boolean;
    readonly renderPreview: (preview: Preview) => ReactNode;
    readonly renderResult: (result: Result) => ReactNode;
    readonly alternative?: { readonly label: string; readonly follow: () => void };
    readonly onClose: (uncertain: boolean) => void;
}) {
    const { t } = useTranslations();
    const proofId = useId();
    const followAlternative = useRef(false);
    const [proofRef, setProofRef] = useState('');
    const { preview, mutation, confirm } = useManualInstallmentActions({
        subscriptionId,
        confirmationId,
        action,
        proofRef
    });
    const error = mutation.error ?? preview.error;
    const failure = readFailure({ error, write: mutation.isError, t });
    const { handleOpenChange, confirmDialog } = useDirtyDialog({
        open: true,
        isDirty: () => editableProof && proofRef !== '' && !mutation.isSuccess,
        onOpenChange: (open) => {
            if (!open) {
                onClose(failure?.uncertain ?? false);
                if (followAlternative.current) alternative?.follow();
            }
        }
    });
    const requestClose = (follow = false) => {
        if (mutation.isPending) return;
        followAlternative.current = follow;
        handleOpenChange(false);
    };
    return (
        <>
            <Dialog
                open
                onOpenChange={(open) => {
                    if (!open) requestClose();
                }}
            >
                <DialogContent>
                    <DialogHeader>
                        <DialogTitle>{title}</DialogTitle>
                        <DialogDescription>{description}</DialogDescription>
                    </DialogHeader>
                    {preview.isPending ? (
                        <p role="status">
                            {t('admin-billing.subscriptionAdmin.manualInstallments.previewLoading')}
                        </p>
                    ) : null}
                    {preview.data && !mutation.isSuccess ? renderPreview(preview.data) : null}
                    {editableProof && preview.data && !mutation.isSuccess ? (
                        <div className="space-y-1">
                            <Label htmlFor={proofId}>
                                {t('admin-billing.subscriptionAdmin.manualInstallments.proof')}
                            </Label>
                            <Input
                                id={proofId}
                                value={proofRef}
                                maxLength={500}
                                autoComplete="off"
                                disabled={mutation.isPending}
                                readOnly={mutation.isError}
                                onChange={(event) => setProofRef(event.target.value)}
                            />
                        </div>
                    ) : null}
                    {failure ? <p role="alert">{failure.message}</p> : null}
                    {failure?.openInstallment && alternative ? (
                        <Button
                            variant="outline"
                            onClick={() => requestClose(true)}
                        >
                            {alternative.label}
                        </Button>
                    ) : null}
                    {mutation.isSuccess ? (
                        <div role="status">{renderResult(mutation.data)}</div>
                    ) : null}
                    <DialogFooter>
                        <Button
                            variant="outline"
                            disabled={mutation.isPending}
                            onClick={() => requestClose()}
                        >
                            {t('admin-billing.subscriptionAdmin.manualInstallments.close')}
                        </Button>
                        {!mutation.isError && !mutation.isSuccess ? (
                            <Button
                                disabled={
                                    !preview.isSuccess || preview.isFetching || mutation.isPending
                                }
                                onClick={confirm}
                            >
                                {t('admin-billing.subscriptionAdmin.manualInstallments.confirm')}
                            </Button>
                        ) : null}
                    </DialogFooter>
                </DialogContent>
            </Dialog>
            {confirmDialog}
        </>
    );
}

function readFailure({
    error,
    write,
    t
}: {
    readonly error: unknown;
    readonly write: boolean;
    readonly t: (key: TranslationKey) => string;
}) {
    if (!error) return null;
    const body = isApiError(error)
        ? (error.body as {
              readonly error?: { readonly reason?: unknown; readonly code?: unknown };
          } | null)
        : null;
    const reason = body?.error?.reason;
    const key =
        manualInstallmentRejectionKey(reason) ?? manualInstallmentRejectionKey(body?.error?.code);
    const uncertain = write && !key;
    return {
        uncertain,
        openInstallment: reason === 'MANUAL_PAYMENT_OPEN_INSTALLMENT',
        message: key
            ? t(key)
            : isApiContractError(error) && !write
              ? contractErrorMessage({ error, t })
              : t(
                    uncertain
                        ? 'admin-billing.subscriptionAdmin.manualInstallments.uncertain'
                        : 'admin-billing.subscriptionAdmin.manualInstallments.previewError'
                )
    };
}
