import type { AdminAgreementDetailResponse } from '@repo/schemas';
import { Button } from '@/components/ui/button';
import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui/card';
import { useTranslations } from '@/hooks/use-translations';
import { useAgreementMutations } from '../../hooks/useAgreementMutations';
import { agreementErrorMessage } from '../../lib/agreement-error-message';

/** Customer identity and the existing account-claim workflow. */
export function AgreementCustomerCard({
    agreementId,
    customer
}: {
    readonly agreementId: string;
    readonly customer: AdminAgreementDetailResponse['customer'];
}) {
    const { t } = useTranslations();
    const { claimLink } = useAgreementMutations({ agreementId });
    return (
        <Card>
            <CardHeader>
                <CardTitle>{t('admin-billing.agreements.list.columns.customer')}</CardTitle>
            </CardHeader>
            <CardContent className="space-y-3">
                {customer.displayName && <p>{customer.displayName}</p>}
                <p>{customer.email}</p>
                {!customer.claimed && (
                    <>
                        <p>{t('admin-billing.agreements.customer.notActivated')}</p>
                        <p>{t('admin-billing.agreements.customer.listingsWait')}</p>
                        <Button
                            disabled={claimLink.isPending}
                            onClick={() => claimLink.mutate()}
                        >
                            {t('admin-billing.agreements.customer.sendClaimLink')}
                        </Button>
                        <a
                            className="block text-primary underline"
                            href={`${import.meta.env.VITE_SITE_URL}/es/mi-cuenta/cuentas/`}
                        >
                            {t('admin-billing.agreements.customer.manageAccounts')}
                        </a>
                        {claimLink.isSuccess && (
                            <p role="status">
                                {t('admin-billing.agreements.customer.claimLinkSent')}
                            </p>
                        )}
                        {claimLink.isError && (
                            <p role="alert">
                                {agreementErrorMessage({ error: claimLink.error, t })}
                            </p>
                        )}
                    </>
                )}
            </CardContent>
        </Card>
    );
}
