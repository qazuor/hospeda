import { Link } from '@tanstack/react-router';
import { useTranslations } from '@/hooks/use-translations';
import { unallocatedPaymentAction } from '../hooks/useManualInstallmentActions';
import { ManualInstallmentDialog } from './ManualInstallmentDialog';

const MARKS = {
    COBRO_DUPLICADO: 'admin-billing.subscriptionAdmin.manualInstallments.unallocated.duplicate',
    COBRO_POSTERIOR_A_LA_BAJA:
        'admin-billing.subscriptionAdmin.manualInstallments.unallocated.afterCancellation'
} as const;

/** Reviews the reconciliation mark before recording a transfer without a matching installment. */
export function UnallocatedPaymentDialog({
    subscriptionId,
    alternative,
    agreement = false,
    onClose
}: {
    readonly subscriptionId: string;
    readonly agreement?: boolean;
    readonly alternative?: { readonly label: string; readonly follow: () => void };
    readonly onClose: (uncertain: boolean) => void;
}) {
    const { t } = useTranslations();
    return (
        <ManualInstallmentDialog
            subscriptionId={subscriptionId}
            agreement={agreement}
            confirmationId="unallocated"
            action={unallocatedPaymentAction({ subscriptionId })}
            title={t('admin-billing.subscriptionAdmin.manualInstallments.unallocated.title')}
            description={t(
                'admin-billing.subscriptionAdmin.manualInstallments.unallocated.description'
            )}
            editableProof
            alternative={alternative}
            renderPreview={({ mark }) => <p>{t(MARKS[mark])}</p>}
            renderResult={({ outcome }) => (
                <>
                    <p>
                        {t(
                            outcome === 'OPENED'
                                ? 'admin-billing.subscriptionAdmin.manualInstallments.unallocated.opened'
                                : 'admin-billing.subscriptionAdmin.manualInstallments.unallocated.accumulated'
                        )}
                    </p>
                    <Link
                        to="/clientes/conciliacion"
                        className="underline"
                    >
                        {t(
                            'admin-billing.subscriptionAdmin.manualInstallments.unallocated.reconciliation'
                        )}
                    </Link>
                </>
            )}
            onClose={onClose}
        />
    );
}
