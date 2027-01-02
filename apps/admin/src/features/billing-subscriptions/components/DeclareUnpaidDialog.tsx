import { useTranslations } from '@/hooks/use-translations';
import { declareUnpaidAction } from '../hooks/useManualInstallmentActions';
import { ManualInstallmentDialog } from './ManualInstallmentDialog';

const NOTICE = {
    SENT: 'admin-billing.subscriptionAdmin.manualInstallments.declare.noticeSent',
    FAILED: 'admin-billing.subscriptionAdmin.manualInstallments.declare.noticeFailed',
    NO_RECIPIENT: 'admin-billing.subscriptionAdmin.manualInstallments.declare.noticeNoRecipient'
} as const;

/** Shows the S6 effect before declaring the installment unpaid. */
export function DeclareUnpaidDialog({
    subscriptionId,
    subject,
    installmentId,
    onClose
}: {
    readonly subscriptionId: string;
    readonly subject: string;
    readonly installmentId: string;
    readonly onClose: (uncertain: boolean) => void;
}) {
    const { t } = useTranslations();
    return (
        <ManualInstallmentDialog
            subscriptionId={subscriptionId}
            subject={subject}
            confirmationId={`declare:${installmentId}`}
            action={declareUnpaidAction({ subscriptionId, installmentId })}
            title={t('admin-billing.subscriptionAdmin.manualInstallments.declare.title')}
            description={t(
                'admin-billing.subscriptionAdmin.manualInstallments.declare.description'
            )}
            renderPreview={() => (
                <p>{t('admin-billing.subscriptionAdmin.manualInstallments.declare.effect')}</p>
            )}
            renderResult={({ notice }) => <p>{t(NOTICE[notice])}</p>}
            onClose={onClose}
        />
    );
}
