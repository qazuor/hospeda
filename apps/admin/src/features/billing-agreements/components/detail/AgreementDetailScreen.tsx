import { PermissionEnum } from '@repo/schemas';
import { Link } from '@tanstack/react-router';
import { PermissionGate } from '@/components/auth/PermissionGate';
import { Button } from '@/components/ui/button';
import { RECONCILIATION_REASON_KEYS } from '@/features/billing-reconciliation/reconciliation-labels';
import { useTranslations } from '@/hooks/use-translations';
import { isApiError } from '@/lib/errors';
import { ADMIN_ROUTES } from '@/lib/nav/entity-paths';
import { useAgreement } from '../../hooks/useAgreements';
import { agreementErrorMessage } from '../../lib/agreement-error-message';
import { formatAgreementDay, subscriptionStatusKey } from '../../lib/agreement-format';
import { AgreementResponseHistory } from '../AgreementResponseHistory';
import { AgreementStatusBadges } from '../AgreementStatusBadges';
import { AgreementTermsSummary } from '../AgreementTermsSummary';
import { AgreementVersionsTable } from '../AgreementVersionsTable';
import { AgreementApplyingBlock } from './AgreementApplyingBlock';
import { AgreementChildrenTable } from './AgreementChildrenTable';
import { AgreementCustomerCard } from './AgreementCustomerCard';
import { AgreementDecreaseDialog } from './AgreementDecreaseDialog';
import { AgreementEndDialog } from './AgreementEndDialog';
import { AgreementLinkBlock } from './AgreementLinkBlock';
import { AgreementOfferActions } from './AgreementOfferActions';
import { AgreementPaymentsBlock } from './AgreementPaymentsBlock';
import { AgreementRealignBlock } from './AgreementRealignBlock';

/** Keeps permission failures from mounting the query or any action. */
export function AgreementDetailScreen({ agreementId }: { readonly agreementId: string }) {
    return (
        <PermissionGate permissions={[PermissionEnum.BILLING_MANAGE_AGREEMENTS]}>
            <AgreementDetail agreementId={agreementId} />
        </PermissionGate>
    );
}

function AgreementDetail({ agreementId }: { readonly agreementId: string }) {
    const { t, locale } = useTranslations();
    const query = useAgreement({ agreementId });
    if (query.isPending) return <p role="status">{t('admin-billing.agreements.detail.loading')}</p>;
    // A failed reread keeps the page: unmounting it would drop a link that is shown only once.
    const readError = query.isError && (
        <div role="alert">
            <p>
                {isApiError(query.error) && query.error.status === 404
                    ? t('admin-billing.agreements.detail.notFound')
                    : agreementErrorMessage({ error: query.error, t })}
            </p>
            <Button onClick={() => void query.refetch()}>
                {t('admin-billing.agreements.settings.retry')}
            </Button>
        </div>
    );
    const detail = query.data;
    if (!detail) return readError || null;
    const current =
        detail.versions.find((version) => version.status === 'ACTIVE') ??
        detail.versions.find((version) => version.status === 'OFFERED') ??
        detail.versions[0];
    const offered = detail.versions.find((version) => version.status === 'OFFERED');
    return (
        <div className="space-y-6">
            {readError}
            <header>
                <h1 className="font-bold text-2xl">{detail.tradeName}</h1>
                <AgreementStatusBadges status={detail.status} />
                {detail.endReason && (
                    <p>{t(`admin-billing.agreements.endReason.${detail.endReason}`)}</p>
                )}
            </header>
            {detail.endedAt && (
                <p>
                    {t('admin-billing.agreements.detail.endedOn', {
                        date: formatAgreementDay({ date: detail.endedAt, locale })
                    })}
                </p>
            )}
            <AgreementOfferActions
                key={`offer-${agreementId}`}
                detail={detail}
            />
            <AgreementCustomerCard
                key={agreementId}
                agreementId={agreementId}
                customer={detail.customer}
            />
            {!detail.customer.hasPartnerProfile &&
                current?.lines.some((line) => line.vertical === 'partner') && (
                    <p role="status">{t('admin-billing.agreements.wizard.partner.noProfile')}</p>
                )}
            <AgreementVersionsTable versions={detail.versions} />
            <AgreementResponseHistory detail={detail} />
            {detail.versions.map((version) => (
                <AgreementTermsSummary
                    key={version.versionId}
                    version={version}
                />
            ))}
            <section>
                <h2 className="font-semibold">{t('admin-billing.agreements.detail.payer')}</h2>
                {detail.payer ? (
                    <Link
                        to={ADMIN_ROUTES.subscriptions.detail}
                        params={{ subscriptionId: detail.payer.subscriptionId }}
                        className="text-primary underline"
                    >
                        {t(subscriptionStatusKey({ status: detail.payer.status }))}
                    </Link>
                ) : (
                    <p>{t('admin-billing.agreements.list.noPayer')}</p>
                )}
            </section>
            <AgreementChildrenTable subscriptions={detail.children} />
            <AgreementDecreaseDialog
                key={`decrease-${agreementId}`}
                detail={detail}
            />
            <AgreementApplyingBlock
                key={`applying-${agreementId}`}
                detail={detail}
            />
            <AgreementRealignBlock
                key={`realign-${agreementId}`}
                detail={detail}
            />
            <AgreementEndDialog
                key={`end-${agreementId}`}
                detail={detail}
            />
            {detail.openMarks.length > 0 && (
                <section>
                    <h2>{t('admin-billing.agreements.detail.marks')}</h2>
                    <ul>
                        {detail.openMarks.map((mark) => (
                            <li key={mark.markId}>
                                <Link
                                    to={ADMIN_ROUTES.subscriptions.detail}
                                    params={{ subscriptionId: mark.subscriptionId }}
                                    className="text-primary underline"
                                >
                                    {t(
                                        Object.hasOwn(RECONCILIATION_REASON_KEYS, mark.reason)
                                            ? RECONCILIATION_REASON_KEYS[
                                                  mark.reason as keyof typeof RECONCILIATION_REASON_KEYS
                                              ]
                                            : 'admin-billing.agreements.detail.unknownMark'
                                    )}
                                </Link>
                            </li>
                        ))}
                    </ul>
                </section>
            )}
            {current?.paymentMethod === 'MANUAL' && (
                <AgreementPaymentsBlock
                    key={`payments-${agreementId}`}
                    detail={detail}
                    paymentMethod={current.paymentMethod}
                />
            )}
            {!offered && (
                <p>
                    {t('admin-billing.agreements.detail.link')}:{' '}
                    {t(`admin-billing.agreements.linkState.${detail.link.state}`)}
                </p>
            )}
            {offered && (
                <AgreementLinkBlock
                    key={`${agreementId}-${offered.versionId}`}
                    detail={detail}
                    version={offered}
                />
            )}
            {detail.internalNotes && (
                <section>
                    <h2>{t('admin-billing.agreements.detail.notes')}</h2>
                    <p className="whitespace-pre-wrap">{detail.internalNotes}</p>
                </section>
            )}
        </div>
    );
}
