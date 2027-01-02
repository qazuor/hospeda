import { useTranslations } from '@/hooks/use-translations';
import { formatProposalInstant } from '../../lib/proposal-format';

/** When the proposal was accepted and how old its price is (AC-6.6). It only informs. */
export function ProposalPriceAge({
    acceptedAt,
    issuedAt,
    priceAgeDays
}: {
    readonly acceptedAt: Date;
    /** Issue date of the accepted version: the date of the price. */
    readonly issuedAt: Date;
    readonly priceAgeDays: number;
}) {
    const { t, tPlural, locale } = useTranslations();
    return (
        <div className="space-y-1 text-sm">
            <p>
                {t('admin-commercial-proposals.convert.acceptedAt', {
                    date: formatProposalInstant({ date: acceptedAt, locale })
                })}
            </p>
            <p>
                {t('admin-commercial-proposals.convert.priceDate', {
                    date: formatProposalInstant({ date: issuedAt, locale })
                })}
            </p>
            <p>{tPlural('admin-commercial-proposals.convert.priceAge', priceAgeDays)}</p>
        </div>
    );
}
