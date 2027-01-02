import { PermissionEnum } from '@repo/schemas';
import { PermissionGate } from '@/components/auth/PermissionGate';
import { Button } from '@/components/ui/button';
import { useTranslations } from '@/hooks/use-translations';
import { useAgreement } from '../../hooks/useAgreements';
import { agreementErrorMessage } from '../../lib/agreement-error-message';
import { agreementReplacementDraft } from '../../lib/agreement-wizard-prefill';
import { AgreementWizardScreen } from './AgreementWizardScreen';

/** Resolves an ID-only handoff inside the normal agreement permission boundary. */
export function AgreementReplacementScreen({ agreementId }: { readonly agreementId: string }) {
    return (
        <PermissionGate permissions={[PermissionEnum.BILLING_MANAGE_AGREEMENTS]}>
            <Replacement agreementId={agreementId} />
        </PermissionGate>
    );
}

function Replacement({ agreementId }: { readonly agreementId: string }) {
    const query = useAgreement({ agreementId });
    const { t } = useTranslations();
    if (query.data)
        return (
            <AgreementWizardScreen
                key={agreementId}
                initialDraft={agreementReplacementDraft({ detail: query.data })}
                initialCustomerName={query.data.customer.displayName ?? query.data.customer.email}
            />
        );
    if (query.isError)
        return (
            <div role="alert">
                <p>{agreementErrorMessage({ error: query.error, t })}</p>
                <Button onClick={() => void query.refetch()}>
                    {t('admin-billing.agreements.settings.retry')}
                </Button>
            </div>
        );
    return <p role="status">{t('admin-billing.agreements.detail.loading')}</p>;
}
