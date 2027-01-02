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
    // The stored clock is never cleared: waiting and deadline only hold while the version is offered.
    const versions = detail.versions.flatMap((version) => {
        const offered = version.status === 'OFFERED';
        const state = history.states.find((row) => row.versionId === version.versionId);
        const entry = {
            ...version,
            interestedAt: state?.interestedAt ?? null,
            problems: offered ? history.problems : [],
            waiting: offered && Boolean(state?.waitingForTitles),
            expiresAt: offered ? (state?.responseExpiresAt ?? null) : null,
            messages: history.adjustments.filter((row) => row.versionId === version.versionId)
        };
        const hasContent =
            entry.interestedAt ||
            entry.problems.length ||
            entry.waiting ||
            entry.expiresAt ||
            entry.messages.length;
        return hasContent ? [entry] : [];
    });
    if (!versions.length && !history.warnings.length) return null;
    return (
        <section className="space-y-4">
            <h2>{t('admin-billing.agreements.responses.title')}</h2>
            {versions.map((version) => (
                <section
                    key={version.versionId}
                    className="space-y-2"
                >
                    <h3>
                        {t('admin-billing.agreements.responses.version', {
                            number: version.versionNumber
                        })}
                    </h3>
                    {version.interestedAt && (
                        <p>
                            {t('admin-billing.agreements.responses.interested', {
                                date: formatDateWithTime({ date: version.interestedAt, locale })
                            })}
                        </p>
                    )}
                    {version.problems.length > 0 ? (
                        // A refused term is its own reason; "waiting" alone would explain nothing.
                        <ul>
                            {version.problems.map((problem) => (
                                <li key={`${problem.code}-${problem.vertical}`}>
                                    {problem.vertical &&
                                        `${t(`admin-billing.subscriptionAdmin.verticals.${problem.vertical}`)}: `}
                                    {t(
                                        `admin-billing.agreements.reasons.${problem.code}`,
                                        problem.params
                                    )}
                                </li>
                            ))}
                        </ul>
                    ) : (
                        version.waiting && <p>{t('admin-billing.agreements.responses.waiting')}</p>
                    )}
                    {version.expiresAt && (
                        <p>
                            {t('admin-billing.agreements.responses.expires', {
                                date: formatDateWithTime({ date: version.expiresAt, locale })
                            })}
                        </p>
                    )}
                    {version.messages.map((message) => (
                        <article key={message.id}>
                            <time dateTime={message.createdAt}>
                                {formatDateWithTime({ date: message.createdAt, locale })}
                            </time>
                            <p className="whitespace-pre-wrap break-words">{message.message}</p>
                        </article>
                    ))}
                </section>
            ))}
            {history.hasMore && <p>{t('admin-billing.agreements.responses.more')}</p>}
            <AgreementOfferWarnings
                warnings={history.warnings}
                offered
                userId={detail.customer.userId}
            />
        </section>
    );
}
