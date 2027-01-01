import type { AdminAgreementDetailResponse } from '@repo/schemas';
import { useRef, useState } from 'react';
import { Button } from '@/components/ui/button';
import {
    Dialog,
    DialogContent,
    DialogDescription,
    DialogFooter,
    DialogHeader,
    DialogTitle
} from '@/components/ui/dialog';
import { useTranslations } from '@/hooks/use-translations';
import { useAgreementMutations } from '../../hooks/useAgreementMutations';
import { agreementErrorMessage } from '../../lib/agreement-error-message';

/** Repairs reported drift only after staff confirms the coverage change. */
export function AgreementRealignBlock({
    detail
}: {
    readonly detail: AdminAgreementDetailResponse;
}) {
    const { t } = useTranslations();
    const { realign } = useAgreementMutations({ agreementId: detail.agreementId });
    const [open, setOpen] = useState(false);
    const sending = useRef(false);
    const misaligned = detail.children.some((child) => child.misaligned);
    async function confirm() {
        if (sending.current || !misaligned) return;
        sending.current = true;
        try {
            await realign.mutateAsync();
            setOpen(false);
        } catch {
            /* The mutation error is rendered inline. */
        } finally {
            sending.current = false;
        }
    }
    return (
        <section>
            {misaligned && (
                <Button
                    onClick={() => {
                        realign.reset();
                        setOpen(true);
                    }}
                >
                    {t('admin-billing.agreements.realign.title')}
                </Button>
            )}
            {realign.data && (
                <p role="status">
                    {t('admin-billing.agreements.realign.success', {
                        count: realign.data.realigned.length
                    })}
                </p>
            )}
            <Dialog
                open={open}
                onOpenChange={(next) => {
                    if (!sending.current) setOpen(next);
                }}
            >
                <DialogContent>
                    <DialogHeader>
                        <DialogTitle>{t('admin-billing.agreements.realign.title')}</DialogTitle>
                        <DialogDescription>
                            {t('admin-billing.agreements.realign.confirmation')}
                        </DialogDescription>
                    </DialogHeader>
                    {realign.error && (
                        <p role="alert">{agreementErrorMessage({ error: realign.error, t })}</p>
                    )}
                    <DialogFooter>
                        <Button
                            variant="outline"
                            disabled={realign.isPending}
                            onClick={() => setOpen(false)}
                        >
                            {t('admin-billing.agreements.link.cancel')}
                        </Button>
                        <Button
                            disabled={realign.isPending || !misaligned}
                            onClick={() => void confirm()}
                        >
                            {t(
                                realign.isPending
                                    ? 'admin-billing.agreements.settings.saving'
                                    : 'admin-billing.agreements.link.confirm'
                            )}
                        </Button>
                    </DialogFooter>
                </DialogContent>
            </Dialog>
        </section>
    );
}
