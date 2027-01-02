import { type AdminAgreementDetailResponse, PermissionEnum } from '@repo/schemas';
import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui/card';
import { useTranslations } from '@/hooks/use-translations';
import { useUserPermissions } from '@/hooks/use-user-permissions';
import {
    formatAgreementAmount,
    formatAgreementDay,
    formatMarketDay
} from '../../lib/agreement-format';
import { AgreementPaymentExceptions } from './AgreementPaymentExceptions';
import { RegisterInstallmentDialog } from './RegisterInstallmentDialog';

/** Manual installment and permission-gated registration, without leaving the agreement. */
export function AgreementPaymentsBlock({
    detail,
    paymentMethod
}: {
    readonly detail: AdminAgreementDetailResponse;
    readonly paymentMethod: 'CARD' | 'MANUAL';
}) {
    const { t, locale } = useTranslations();
    const permissions = useUserPermissions();
    const installment = detail.openInstallment;
    const missing = [
        PermissionEnum.BILLING_MANAGE_AGREEMENTS,
        PermissionEnum.BILLING_REGISTER_MANUAL_PAYMENT
    ].filter((permission) => !permissions.includes(permission));
    if (paymentMethod !== 'MANUAL') return null;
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
                            {t(
                                installment.first
                                    ? 'admin-billing.agreements.payments.firstPeriod'
                                    : 'admin-billing.agreements.payments.periodStart',
                                {
                                    date: formatAgreementDay({
                                        date: installment.periodStart,
                                        locale
                                    })
                                }
                            )}
                        </p>
                        <p>
                            {t('admin-billing.agreements.detail.lastPayableDay', {
                                date: formatMarketDay({ day: installment.lastPayableDay, locale })
                            })}
                        </p>
                    </>
                ) : (
                    <p>{t('admin-billing.agreements.detail.noInstallment')}</p>
                )}
                <p>{t('admin-billing.agreements.payments.calendar')}</p>
                {missing.map((permission) => (
                    <p key={permission}>
                        {t('admin-billing.agreements.missingPermission', {
                            permission: t(
                                permission === PermissionEnum.BILLING_REGISTER_MANUAL_PAYMENT
                                    ? 'admin-billing.agreements.payments.registerPermission'
                                    : 'admin-billing.agreements.payments.managePermission'
                            )
                        })}
                    </p>
                ))}
                {/* Mounted even without an installment: registering it closes it, and the
                    answer has to stay on screen. */}
                {missing.length === 0 && (
                    <RegisterInstallmentDialog
                        target={
                            installment &&
                            detail.payer &&
                            (detail.status === 'OFFERED' || detail.status === 'ACTIVE')
                                ? { subscriptionId: detail.payer.subscriptionId, installment }
                                : null
                        }
                    />
                )}
                <AgreementPaymentExceptions detail={detail} />
            </CardContent>
        </Card>
    );
}
