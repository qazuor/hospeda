import { PermissionEnum } from '@repo/schemas';
import { MARKET_TIMEZONE } from '@repo/utils';
import { QueryState } from '@/components/screen-shell/QueryState';
import { ReadTable } from '@/components/screen-shell/ReadTable';
import { ScreenShell } from '@/components/screen-shell/ScreenShell';
import { useTranslations } from '@/hooks/use-translations';
import { menuTitle } from '@/lib/nav/menu-labels';
import {
    type SentryApp,
    type SentryUnavailableReason,
    sentryAppSchema,
    sentryProjects,
    useSentryIssues
} from '../hooks';

const appLabels = {
    api: 'admin-pages.sentryIssues.apps.api',
    web: 'admin-pages.sentryIssues.apps.web',
    admin: 'admin-pages.sentryIssues.apps.admin'
} as const satisfies Record<SentryApp, string>;
const reasonLabels = {
    not_configured: 'admin-pages.sentryIssues.reasons.notConfigured',
    unauthorized: 'admin-pages.sentryIssues.reasons.unauthorized',
    rate_limited: 'admin-pages.sentryIssues.reasons.rateLimited',
    timeout: 'admin-pages.sentryIssues.reasons.timeout',
    invalid_response: 'admin-pages.sentryIssues.reasons.invalidResponse',
    error: 'admin-pages.sentryIssues.reasons.error'
} as const satisfies Record<SentryUnavailableReason, string>;
const dateFormat = new Intl.DateTimeFormat('es-AR', {
    dateStyle: 'short',
    timeStyle: 'short',
    hour12: false,
    timeZone: MARKET_TIMEZONE
});
const timeFormat = new Intl.DateTimeFormat('es-AR', {
    hour: '2-digit',
    minute: '2-digit',
    hour12: false,
    timeZone: MARKET_TIMEZONE
});
const uuid = /\b[\da-f]{8}(?:-[\da-f]{4}){3}-[\da-f]{12}\b/gi;

/** Shows the latest open issues, with filters and clearly labeled stale snapshots. */
export function SentryIssuesPanel({
    app,
    onApp
}: {
    readonly app?: SentryApp;
    readonly onApp: (app?: SentryApp) => void;
}) {
    const { t } = useTranslations();
    const query = useSentryIssues();
    const data = query.data;
    const available = data?.state === 'ok';
    const snapshot = data?.lastGood;
    const noData = t('admin-pages.sentryIssues.noData');
    const rows = (available ? data.issues : (snapshot?.issues ?? []))
        .filter((row) => !app || sentryProjects[app] === row.project.slug)
        .sort((left, right) => Date.parse(right.lastSeen) - Date.parse(left.lastSeen));
    return (
        <ScreenShell
            title={menuTitle({ route: '/plataforma/errores' })}
            permissions={{ required: PermissionEnum.SYSTEM_MAINTENANCE_MODE, granted: true }}
        >
            {!query.isPending && (
                <div className="flex flex-wrap gap-3">
                    {sentryAppSchema.options.map((value) => {
                        const open = available
                            ? data.totals.find((row) => row.project === sentryProjects[value])?.open
                            : undefined;
                        return (
                            <button
                                type="button"
                                key={value}
                                aria-pressed={app === value}
                                onClick={() => onApp(app === value ? undefined : value)}
                                className="rounded-lg border p-4 text-left aria-pressed:border-primary"
                            >
                                <span className="block">{t(appLabels[value])}</span>
                                <strong>
                                    {open === undefined
                                        ? noData
                                        : data?.hasMore
                                          ? t('admin-pages.sentryIssues.atLeast', { count: open })
                                          : open}
                                </strong>
                            </button>
                        );
                    })}
                </div>
            )}
            <QueryState
                query={query}
                isEmpty={available && rows.length === 0}
                emptyTitle={t('admin-pages.sentryIssues.empty')}
                hasActiveFilters={Boolean(app)}
                onClearFilters={() => onApp()}
            >
                {data?.state === 'unavailable' && (
                    <p role="status">
                        {noData}: {t(reasonLabels[data.reason ?? 'error'])}
                        {snapshot && (
                            <>
                                {' '}
                                {t('admin-pages.sentryIssues.lastGood', {
                                    time: timeFormat.format(new Date(snapshot.fetchedAt))
                                })}
                            </>
                        )}
                    </p>
                )}
                {rows.length > 0 && (
                    <ReadTable
                        columns={[
                            t('admin-pages.sentryIssues.application'),
                            t('admin-pages.sentryIssues.problem'),
                            t('admin-pages.sentryIssues.occurrences'),
                            t('admin-pages.sentryIssues.people'),
                            t('admin-pages.sentryIssues.lastSeen'),
                            t('admin-pages.sentryIssues.link')
                        ]}
                    >
                        {rows.map((row) => {
                            const application = sentryAppSchema.options.find(
                                (value) => sentryProjects[value] === row.project.slug
                            );
                            return (
                                <tr key={row.id}>
                                    <td>{application ? t(appLabels[application]) : noData}</td>
                                    <td>{row.title.replace(uuid, '').trim() || noData}</td>
                                    <td>{row.count}</td>
                                    <td>{row.userCount}</td>
                                    <td>{dateFormat.format(new Date(row.lastSeen))}</td>
                                    <td>
                                        <a
                                            className="underline"
                                            href={row.permalink}
                                            target="_blank"
                                            rel="noopener noreferrer"
                                        >
                                            {t('admin-pages.sentryIssues.open')}
                                        </a>
                                    </td>
                                </tr>
                            );
                        })}
                    </ReadTable>
                )}
            </QueryState>
        </ScreenShell>
    );
}
