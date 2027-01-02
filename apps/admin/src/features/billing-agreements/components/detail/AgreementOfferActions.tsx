import type { AdminAgreementDetailResponse } from '@repo/schemas';
import { Link } from '@tanstack/react-router';
import { useRef, useState } from 'react';
import {
    AlertDialog,
    AlertDialogCancel,
    AlertDialogContent,
    AlertDialogDescription,
    AlertDialogFooter,
    AlertDialogTitle
} from '@/components/ui/alert-dialog';
import { Button } from '@/components/ui/button';
import { useTranslations } from '@/hooks/use-translations';
import { ADMIN_ROUTES } from '@/lib/nav/entity-paths';
import { useAgreementMutations } from '../../hooks/useAgreementMutations';
import { useAgreement } from '../../hooks/useAgreements';
import { agreementErrorMessage } from '../../lib/agreement-error-message';
import { isUncertainOutcome } from '../../lib/agreement-offer-state';

/**
 * Replace or withdraw the pending offer. It stays mounted whatever the status, so that the
 * result of a withdrawal survives the reread that removes the offer.
 */
export function AgreementOfferActions({
    detail
}: {
    readonly detail: AdminAgreementDetailResponse;
}) {
    const { t } = useTranslations();
    const { agreementId } = detail;
    const { withdraw } = useAgreementMutations({ agreementId });
    const { refetch } = useAgreement({ agreementId });
    const [open, setOpen] = useState(false);
    const [done, setDone] = useState(false);
    // `unverified`: the answer was lost and the agreement has not been read since.
    const [outcome, setOutcome] = useState<'unverified' | 'verified' | null>(null);
    const sending = useRef(false);
    const offered = detail.status === 'OFFERED';

    async function reread() {
        const result = await refetch();
        setOutcome(result.isError ? 'unverified' : 'verified');
    }
    async function confirm() {
        if (sending.current) return;
        sending.current = true;
        setOutcome(null);
        try {
            await withdraw.mutateAsync();
            setDone(true);
            setOpen(false);
        } catch (error) {
            if (isUncertainOutcome({ error })) await reread();
        } finally {
            sending.current = false;
        }
    }
    const refusal =
        withdraw.error && !isUncertainOutcome({ error: withdraw.error }) ? withdraw.error : null;

    return (
        <section className="space-y-2">
            {offered && (
                <div className="flex flex-wrap gap-2">
                    <Button
                        asChild
                        variant="outline"
                    >
                        <Link
                            to={ADMIN_ROUTES.agreements.replace}
                            params={{ agreementId }}
                        >
                            {t('admin-billing.agreements.replace.action')}
                        </Link>
                    </Button>
                    <Button
                        variant="destructive"
                        onClick={() => {
                            withdraw.reset();
                            // An unknown outcome stays unknown until a read succeeds.
                            if (outcome === 'unverified') void reread();
                            else setOutcome(null);
                            setOpen(true);
                        }}
                    >
                        {t('admin-billing.agreements.withdraw.action')}
                    </Button>
                </div>
            )}
            {done && <p role="status">{t('admin-billing.agreements.withdraw.done')}</p>}
            <AlertDialog
                open={open}
                onOpenChange={(next) => {
                    if (!sending.current) setOpen(next);
                }}
            >
                <AlertDialogContent>
                    <AlertDialogTitle>
                        {t('admin-billing.agreements.withdraw.action')}
                    </AlertDialogTitle>
                    <AlertDialogDescription>
                        {t('admin-billing.agreements.withdraw.confirmation')}
                    </AlertDialogDescription>
                    {!offered && !withdraw.isPending && (
                        <p role="alert">{t('admin-billing.agreements.withdraw.closed')}</p>
                    )}
                    {offered && refusal && (
                        <p role="alert">{agreementErrorMessage({ error: refusal, t })}</p>
                    )}
                    {offered && outcome === 'verified' && (
                        <p role="alert">{t('admin-billing.agreements.withdraw.unchanged')}</p>
                    )}
                    {outcome === 'unverified' && (
                        <div role="alert">
                            <p>{t('admin-billing.agreements.withdraw.unverified')}</p>
                            <Button onClick={() => void reread()}>
                                {t('admin-billing.agreements.withdraw.recheck')}
                            </Button>
                        </div>
                    )}
                    <AlertDialogFooter>
                        <AlertDialogCancel disabled={withdraw.isPending}>
                            {t('admin-billing.agreements.link.cancel')}
                        </AlertDialogCancel>
                        {(offered || withdraw.isPending) && (
                            <Button
                                variant="destructive"
                                disabled={withdraw.isPending || outcome === 'unverified'}
                                onClick={() => void confirm()}
                            >
                                {t(
                                    withdraw.isPending
                                        ? 'admin-billing.agreements.withdraw.pending'
                                        : 'admin-billing.agreements.withdraw.confirm'
                                )}
                            </Button>
                        )}
                    </AlertDialogFooter>
                </AlertDialogContent>
            </AlertDialog>
        </section>
    );
}
