import { useTranslations } from '@/hooks/use-translations';
import { formatDateWithTime } from '@/lib/format-helpers';
import { registerInstallmentAction } from '../hooks/useManualInstallmentActions';
import { ManualInstallmentDialog } from './ManualInstallmentDialog';

const EFFECTS = {
    S29: 'admin-billing.subscriptionAdmin.manualInstallments.register.effects.S29',
    S5: 'admin-billing.subscriptionAdmin.manualInstallments.register.effects.S5',
    S19: 'admin-billing.subscriptionAdmin.manualInstallments.register.effects.S19',
    NONE: 'admin-billing.subscriptionAdmin.manualInstallments.register.effects.NONE'
} as const;

/** Previews and registers a payment for an awaiting installment. */
export function RegisterManualPaymentDialog({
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
    const { t, locale } = useTranslations();
    return (
        <ManualInstallmentDialog
            subscriptionId={subscriptionId}
            subject={subject}
            confirmationId={`register:${installmentId}`}
            action={registerInstallmentAction({ subscriptionId, installmentId })}
            title={t('admin-billing.subscriptionAdmin.manualInstallments.register.title')}
            description={t(
                'admin-billing.subscriptionAdmin.manualInstallments.register.description'
            )}
            editableProof
            renderPreview={({ effect, nextChargeAt }) => (
                <div className="space-y-1">
                    <p>{t(EFFECTS[effect])}</p>
                    <p>
                        {t(
                            'admin-billing.subscriptionAdmin.manualInstallments.register.nextCharge',
                            {
                                date: nextChargeAt
                                    ? formatDateWithTime({ date: nextChargeAt, locale })
                                    : t('admin-billing.subscriptionAdmin.manualInstallments.noData')
                            }
                        )}
                    </p>
                </div>
            )}
            renderResult={() =>
                t('admin-billing.subscriptionAdmin.manualInstallments.register.success')
            }
            onClose={onClose}
        />
    );
}
