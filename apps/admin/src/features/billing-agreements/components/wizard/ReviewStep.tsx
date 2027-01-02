import type { AdminAgreementPreviewResponse, AgreementCreateRequest } from '@repo/schemas';
import { useState } from 'react';
import { Button } from '@/components/ui/button';
import { useTranslations } from '@/hooks/use-translations';
import { usePrivatePlans } from '../../hooks/usePrivatePlans';
import { agreementErrorMessage } from '../../lib/agreement-error-message';
import { formatAgreementAmount } from '../../lib/agreement-format';
import { AgreementBlockingList } from '../AgreementBlockingList';
import { AgreementOfferWarnings } from '../AgreementOfferWarnings';

/** All preview problems are visible; warnings alone never disable the offer. */
export function ReviewStep({
    request,
    preview,
    busy,
    uncertain = false,
    replacing = false,
    customerName,
    onOffer
}: {
    readonly request: AgreementCreateRequest;
    readonly preview: AdminAgreementPreviewResponse;
    readonly busy: boolean;
    readonly uncertain?: boolean;
    /** The offer replaces the pending one of the same agreement. */
    readonly replacing?: boolean;
    readonly customerName: string;
    readonly onOffer: () => void;
}) {
    const { t } = useTranslations();
    const plans = usePrivatePlans();
    const [confirmed, setConfirmed] = useState(false);
    const userId = request.customer.kind === 'EXISTING' ? request.customer.userId : undefined;
    return (
        <section className="space-y-4">
            {plans.isPending && <p role="status">{t('admin-billing.agreements.wizard.loading')}</p>}
            {plans.error && (
                <div role="alert">
                    <p>{agreementErrorMessage({ error: plans.error, t })}</p>
                    <Button onClick={() => void plans.refetch()}>
                        {t('admin-billing.agreements.settings.retry')}
                    </Button>
                </div>
            )}
            <h3>{request.tradeName}</h3>
            {request.customer.kind === 'NEW' ? (
                <>
                    <p>
                        {request.customer.name} · {request.customer.email}
                    </p>
                    <p>{t('admin-billing.agreements.customer.willBeCreated')}</p>
                </>
            ) : (
                <p>{t('admin-billing.agreements.wizard.chosen', { name: customerName })}</p>
            )}
            <ul>
                {request.lines.map((line) => {
                    const plan = plans.data?.plans.find(
                        (row) => row.currentVersion.planVersionId === line.planVersionId
                    );
                    return (
                        <li key={line.vertical}>
                            {t(`admin-billing.subscriptionAdmin.verticals.${line.vertical}`)} ·{' '}
                            {plan?.name ?? t('admin-billing.agreements.privatePlan.saved')}
                            <ul>
                                {plan?.currentVersion.complements.map((item) => (
                                    <li key={item.addonVersionId}>
                                        {item.name}
                                        {item.quantity > 1 ? ` × ${item.quantity}` : ''}
                                    </li>
                                ))}
                            </ul>
                        </li>
                    );
                })}
            </ul>
            <ul>
                {request.items.map((item, index) => (
                    <li key={String(index)}>{item}</li>
                ))}
            </ul>
            <p>
                {t(`admin-billing.agreements.paymentMethod.${request.paymentMethod}`)} ·{' '}
                {formatAgreementAmount({ amountMinor: request.amountMinor })} ·{' '}
                {t(`admin-billing.subscriptionAdmin.cycles.${request.cycle}`)}
            </p>
            <p>
                {request.paymentMethod === 'MANUAL'
                    ? t('admin-billing.agreements.terms.calendarRule')
                    : t('admin-billing.agreements.review.grace', { days: request.graceDays ?? 0 })}
            </p>
            {request.paymentMethod === 'MANUAL' && (
                <p>
                    {t(
                        preview.warnings.length
                            ? 'admin-billing.agreements.review.manualWaits'
                            : 'admin-billing.agreements.review.manualStarts'
                    )}
                </p>
            )}
            {preview.problems.length > 0 && (
                <ul role="alert">
                    {preview.problems.map((problem) => (
                        <li key={`${problem.code}-${problem.vertical}`}>
                            {problem.vertical &&
                                `${t(`admin-billing.subscriptionAdmin.verticals.${problem.vertical}`)}: `}
                            {t(`admin-billing.agreements.reasons.${problem.code}`, problem.params)}
                        </li>
                    ))}
                </ul>
            )}
            {preview.blocking.length > 0 && (
                <section>
                    <h3>{t('admin-billing.agreements.blocking.title')}</h3>
                    <AgreementBlockingList
                        rows={preview.blocking}
                        userId={userId}
                    />
                </section>
            )}
            <AgreementOfferWarnings
                warnings={preview.warnings}
                userId={userId}
            />
            <label className="block">
                <input
                    type="checkbox"
                    disabled={busy}
                    checked={confirmed}
                    onChange={(event) => setConfirmed(event.target.checked)}
                />
                {t(
                    replacing
                        ? 'admin-billing.agreements.replace.confirm'
                        : 'admin-billing.agreements.review.confirm'
                )}
            </label>
            <Button
                disabled={
                    busy ||
                    uncertain ||
                    !plans.data ||
                    !confirmed ||
                    !preview.valid ||
                    preview.blocking.length > 0
                }
                onClick={onOffer}
            >
                {t(
                    replacing
                        ? busy
                            ? 'admin-billing.agreements.replace.submitting'
                            : 'admin-billing.agreements.replace.action'
                        : busy
                          ? 'admin-billing.agreements.review.offering'
                          : 'admin-billing.agreements.review.offer'
                )}
            </Button>
        </section>
    );
}
