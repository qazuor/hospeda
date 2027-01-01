import type { AdminAgreementDetailResponse } from '@repo/schemas';
import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui/card';
import { useTranslations } from '@/hooks/use-translations';
import { formatAgreementAmount } from '../../lib/agreement-format';

/** Read-only installment slot; payment actions are implemented by the following leaves. */
export function AgreementPaymentsBlock({
    installment
}: {
    readonly installment: AdminAgreementDetailResponse['openInstallment'];
}) {
    const { t } = useTranslations();
    return (
        <Card>
            <CardHeader>
                <CardTitle>{t('admin-billing.agreements.detail.payments')}</CardTitle>
            </CardHeader>
            <CardContent>
                {installment ? (
                    <>
                        <p>{formatAgreementAmount({ amountMinor: installment.amountMinor })}</p>
                        <p>
                            {t('admin-billing.agreements.detail.lastPayableDay', {
                                date: installment.lastPayableDay
                            })}
                        </p>
                    </>
                ) : (
                    <p>{t('admin-billing.agreements.detail.noInstallment')}</p>
                )}
            </CardContent>
        </Card>
    );
}
