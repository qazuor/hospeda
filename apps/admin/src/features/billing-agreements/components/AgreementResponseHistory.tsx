import type { AdminAgreementDetailResponse } from '@repo/schemas';
import { useTranslations } from '@/hooks/use-translations';
import { formatDateWithTime } from '@/lib/format-helpers';
import { AgreementOfferWarnings } from './AgreementOfferWarnings';

/** Read-only version history: expressing interest never cancels an existing title. */
export function AgreementResponseHistory({
    detail
}: {
    readonly detail: AdminAgreementDetailResponse;
}) {
    const { t, locale } = useTranslations();
    const history = detail.responseHistory;
    const states = history.states.filter(
        (row) => row.interestedAt || row.waitingForTitles || row.responseExpiresAt
    );
    if (!states.length && !history.adjustments.length && !history.warnings.length) return null;
    return (
        <section className="space-y-4">
            <h2>{t('admin-billing.agreements.responses.title')}</h2>
            {detail.versions.map((version) => {
                const state = states.find((row) => row.versionId === version.versionId);
                const messages = history.adjustments.filter(
                    (row) => row.versionId === version.versionId
                );
                if (!state && !messages.length) return null;
                return (
                    <section
                        key={version.versionId}
                        className="space-y-2"
                    >
                        <h3>
                            {t('admin-billing.agreements.responses.version', {
                                number: version.versionNumber
                            })}
                        </h3>
                        {state?.interestedAt && (
                            <p>
                                {t('admin-billing.agreements.responses.interested', {
                                    date: formatDateWithTime({ date: state.interestedAt, locale })
                                })}
                            </p>
                        )}
                        {state?.waitingForTitles && (
                            <p>{t('admin-billing.agreements.responses.waiting')}</p>
                        )}
                        {state?.responseExpiresAt && (
                            <p>
                                {t('admin-billing.agreements.responses.expires', {
                                    date: formatDateWithTime({
                                        date: state.responseExpiresAt,
                                        locale
                                    })
                                })}
                            </p>
                        )}
                        {messages.map((message) => (
                            <article key={message.id}>
                                <time dateTime={message.createdAt}>
                                    {formatDateWithTime({ date: message.createdAt, locale })}
                                </time>
                                <p className="whitespace-pre-wrap break-words">{message.message}</p>
                            </article>
                        ))}
                    </section>
                );
            })}
            {history.hasMore && <p>{t('admin-billing.agreements.responses.more')}</p>}
            <AgreementOfferWarnings
                warnings={history.warnings}
                offered
                userId={detail.customer.userId}
            />
        </section>
    );
}
