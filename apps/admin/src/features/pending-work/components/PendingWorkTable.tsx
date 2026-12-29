import { Link } from '@tanstack/react-router';
import { Button } from '@/components/ui-wrapped/Button';
import { useTranslations } from '@/hooks/use-translations';
import { usePendingWork } from '../hooks/usePendingWork';
import { formatQueueAge, type KnownQueue, orderQueues } from '../order-queues';
import { QUEUE_CATALOG } from '../queue-catalog';

function QueueRows({
    queues,
    generatedAt
}: {
    readonly queues: readonly KnownQueue[];
    readonly generatedAt: string;
}) {
    const { t } = useTranslations();
    return (
        <div className="overflow-x-auto">
            <table className="w-full text-left text-sm">
                <thead className="border-b text-muted-foreground">
                    <tr>
                        <th
                            scope="col"
                            className="p-3"
                        >
                            {t('admin-pages.pendingWork.columns.queue')}
                        </th>
                        <th
                            scope="col"
                            className="p-3"
                        >
                            {t('admin-pages.pendingWork.columns.count')}
                        </th>
                        <th
                            scope="col"
                            className="p-3"
                        >
                            {t('admin-pages.pendingWork.columns.oldest')}
                        </th>
                        <th
                            scope="col"
                            className="p-3"
                        >
                            {t('admin-pages.pendingWork.columns.action')}
                        </th>
                    </tr>
                </thead>
                <tbody>
                    {queues.map((queue) => {
                        const entry = QUEUE_CATALOG[queue.key];
                        const { labelKey, to, search } = entry;
                        const label = t(labelKey);
                        const age = queue.oldestAt
                            ? formatQueueAge({ oldestAt: queue.oldestAt, generatedAt })
                            : undefined;
                        const action = t(
                            queue.status === 'unavailable'
                                ? 'admin-pages.pendingWork.openAnyway'
                                : 'admin-pages.pendingWork.view'
                        );
                        return (
                            <tr
                                key={queue.key}
                                className="border-b last:border-0"
                            >
                                <th
                                    scope="row"
                                    className="p-3 font-medium"
                                >
                                    {label}
                                </th>
                                <td className="p-3 tabular-nums">
                                    {queue.status === 'unavailable'
                                        ? t('admin-pages.pendingWork.noData')
                                        : queue.count}
                                </td>
                                <td className="p-3">
                                    {age ? (
                                        <time
                                            dateTime={queue.oldestAt ?? undefined}
                                            title={age.title}
                                        >
                                            {age.label}
                                            {'approximateAge' in entry && entry.approximateAge
                                                ? ` ${t('admin-pages.pendingWork.approximateAge')}`
                                                : null}
                                        </time>
                                    ) : (
                                        t('admin-pages.pendingWork.noAge')
                                    )}
                                </td>
                                <td className="p-3">
                                    <Link
                                        to={to}
                                        search={search}
                                        hash={'hash' in entry ? entry.hash : undefined}
                                        aria-label={`${action}: ${label}`}
                                        className="font-medium text-primary underline underline-offset-4"
                                    >
                                        {action}
                                    </Link>
                                </td>
                            </tr>
                        );
                    })}
                </tbody>
            </table>
        </div>
    );
}

/** Displays available and unreadable queues, totals, and the retry state. */
export function PendingWorkTable() {
    const { t } = useTranslations();
    const { data, isError, isFetching, refetch } = usePendingWork();

    if (isError) {
        return (
            <div className="space-y-3">
                <p role="alert">{t('admin-pages.pendingWork.error')}</p>
                <Button
                    disabled={isFetching}
                    onClick={() => void refetch()}
                >
                    {t('admin-pages.pendingWork.retry')}
                </Button>
            </div>
        );
    }
    if (!data) return <p role="status">{t('admin-pages.pendingWork.loading')}</p>;

    const { queues, generatedAt, knownTotal, unreadableCount } = data;
    const groups = orderQueues({ queues, catalog: QUEUE_CATALOG });
    const activeGroups = [
        { key: 'money', title: t('admin-pages.pendingWork.money'), queues: groups.money },
        { key: 'rest', title: t('admin-pages.pendingWork.rest'), queues: groups.rest }
    ];
    return (
        <div className="space-y-6">
            {unreadableCount > 0 ? (
                <p role="status">
                    {t(
                        unreadableCount === 1
                            ? 'admin-pages.pendingWork.incompleteOne'
                            : 'admin-pages.pendingWork.incomplete',
                        {
                            total: knownTotal,
                            count: unreadableCount
                        }
                    )}
                </p>
            ) : (
                <p>
                    {t(
                        knownTotal === 1
                            ? 'admin-pages.pendingWork.totalOne'
                            : 'admin-pages.pendingWork.total',
                        { count: knownTotal }
                    )}
                </p>
            )}
            {unreadableCount === 0 && knownTotal === 0 && (
                <p>{t('admin-pages.pendingWork.empty')}</p>
            )}
            {activeGroups.map(
                (group) =>
                    group.queues.length > 0 && (
                        <section
                            key={group.key}
                            aria-labelledby={`pending-work-${group.key}`}
                        >
                            <h2
                                id={`pending-work-${group.key}`}
                                className="mb-2 font-semibold text-lg"
                            >
                                {group.title}
                            </h2>
                            <QueueRows
                                queues={group.queues}
                                generatedAt={generatedAt}
                            />
                        </section>
                    )
            )}
            {groups.clear.length > 0 && (
                <details className="rounded-md border p-3">
                    <summary className="cursor-pointer font-semibold">
                        {t('admin-pages.pendingWork.clear')}
                    </summary>
                    <QueueRows
                        queues={groups.clear}
                        generatedAt={generatedAt}
                    />
                </details>
            )}
        </div>
    );
}
