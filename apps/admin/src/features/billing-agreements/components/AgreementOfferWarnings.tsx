import type { AdminAgreementPreviewResponse } from '@repo/schemas';
import { useTranslations } from '@/hooks/use-translations';
import { formatAgreementDay } from '../lib/agreement-format';
import { AgreementBlockingList } from './AgreementBlockingList';

/** Displays the server classification without changing offer eligibility. */
export function AgreementOfferWarnings({
    warnings,
    userId,
    offered = false
}: {
    readonly warnings: AdminAgreementPreviewResponse['warnings'];
    readonly userId?: string;
    /** The offer already exists, so the hint must not invite staff to offer it. */
    readonly offered?: boolean;
}) {
    const { t, locale } = useTranslations();
    if (!warnings.length) return null;
    return (
        <section className="space-y-3">
            <h3>{t('admin-billing.agreements.review.warnings')}</h3>
            <p>
                {t(
                    offered
                        ? 'admin-billing.agreements.responses.blockedHint'
                        : 'admin-billing.agreements.wizard.warningsHint'
                )}
            </p>
            {warnings.map(({ row, serviceEndsAt }) => (
                <div key={`${row.kind}-${row.id}-${row.vertical}`}>
                    <AgreementBlockingList
                        rows={[row]}
                        userId={userId}
                    />
                    <p>
                        {row.kind === 'PERMANENT_GRANT'
                            ? t('admin-billing.agreements.responses.permanentResolution')
                            : serviceEndsAt
                              ? t('admin-billing.agreements.end.endsAt', {
                                    date: formatAgreementDay({ date: serviceEndsAt, locale })
                                })
                              : t('admin-billing.agreements.responses.unknownEnd')}
                    </p>
                </div>
            ))}
        </section>
    );
}
