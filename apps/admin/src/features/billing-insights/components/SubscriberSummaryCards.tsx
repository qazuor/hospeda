import { SUBSCRIBER_SITUATIONS } from '@repo/schemas';
import { Link } from '@tanstack/react-router';
import { Button } from '@/components/ui-wrapped';
import { useTranslations } from '@/hooks/use-translations';
import { ADMIN_ROUTES } from '@/lib/nav/entity-paths';
import { useSubscriberSummary } from '../hooks/useSubscriberSummary';
import { parseSubscriberSearch } from '../hooks/useSubscribers';
import { useSubscriberVerticalLabel } from './subscribers-columns';

/** Displays global totals and links each situation to the matching unfiltered population. */
export function SubscriberSummaryCards() {
    const { t, tPlural } = useTranslations();
    const verticalLabel = useSubscriberVerticalLabel();
    const query = useSubscriberSummary();
    const summary = query.error ? undefined : query.data;
    const unavailable = query.isPending
        ? t('admin-common.listStates.loading')
        : t('admin-billing.insights.noData');
    const count = (value: number) => tPlural('admin-billing.insights.subscriberCount', value);
    const cardClass = 'block rounded-lg border p-4';
    return (
        <section
            className="space-y-3"
            aria-label={t('admin-billing.insights.summary')}
        >
            <div className="grid grid-cols-2 gap-3 md:grid-cols-4 xl:grid-cols-6">
                <div className={cardClass}>
                    <p>{t('admin-billing.insights.distinctPaying')}</p>
                    <strong>
                        {summary
                            ? tPlural(
                                  'admin-billing.insights.customerCount',
                                  summary.distinctPayingCustomers
                              )
                            : unavailable}
                    </strong>
                </div>
                {SUBSCRIBER_SITUATIONS.filter(
                    (situation) =>
                        situation !== 'PRICE_UNKNOWN' || !summary || summary.unpricedCount > 0
                ).map((situation) => (
                    <Link
                        key={situation}
                        to={ADMIN_ROUTES.subscribers.list}
                        search={parseSubscriberSearch({ situation, includeInternal: false })}
                        className={`${cardClass} hover:bg-muted`}
                    >
                        <p>{t(`admin-billing.insights.situations.${situation}`)}</p>
                        <strong>
                            {summary ? count(summary.bySituation[situation] ?? 0) : unavailable}
                        </strong>
                    </Link>
                ))}
                <div className={cardClass}>
                    <p>{t('admin-billing.insights.unfinishedSignups')}</p>
                    <strong>
                        {summary
                            ? tPlural(
                                  'admin-billing.insights.signupCount',
                                  summary.unfinishedSignups
                              )
                            : unavailable}
                    </strong>
                </div>
            </div>
            <p className="text-muted-foreground text-sm">
                {t('admin-billing.insights.perVertical')}
            </p>
            {summary && (
                <ul
                    className="flex flex-wrap gap-3 text-sm"
                    aria-label={t('admin-billing.insights.byVertical')}
                >
                    {Object.entries(summary.byVertical).map(([vertical, total]) => (
                        <li key={vertical}>
                            {verticalLabel(vertical)}: {count(total)}
                        </li>
                    ))}
                </ul>
            )}
            {query.error && (
                <Button
                    type="button"
                    variant="outline"
                    onClick={() => {
                        void query.refetch();
                    }}
                >
                    {t('admin-common.listStates.retry')}
                </Button>
            )}
        </section>
    );
}
