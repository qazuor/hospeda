import { CronRunExecutionModeEnum, CronRunStatusEnum, PermissionEnum } from '@repo/schemas';
import { createFileRoute, type SearchSchemaInput, stripSearchParams } from '@tanstack/react-router';
import { z } from 'zod';
import { Filter } from '@/components/screen-shell/Filter';
import { InsightPagination } from '@/components/screen-shell/InsightPagination';
import { QueryState } from '@/components/screen-shell/QueryState';
import { ScreenShell } from '@/components/screen-shell/ScreenShell';
import { parseListSearch, useListSearch } from '@/components/screen-shell/useListSearch';
import { Button } from '@/components/ui-wrapped';
import { CronRunDetail } from '@/features/cron-jobs/components/CronRunDetail';
import {
    CronRunsTable,
    cronRunModeKeys,
    cronRunStatusKeys
} from '@/features/cron-jobs/components/CronRunsTable';
import {
    cronRunSearchDefaults,
    cronRunSearchSchema,
    useCronJobsQuery,
    useCronRuns
} from '@/features/cron-jobs/hooks';
import { useTranslations } from '@/hooks/use-translations';
import { requireAdminPermission } from '@/lib/admin-api-access';

const historySearchSchema = cronRunSearchSchema.extend({ run: z.uuid().optional() });

/** Permission-gated cron run history. */
export const Route = createFileRoute('/_authed/plataforma/corridas')({
    validateSearch: (input: Record<string, unknown> & SearchSchemaInput) =>
        parseListSearch({ schema: historySearchSchema, defaults: cronRunSearchDefaults, input }),
    search: { middlewares: [stripSearchParams(cronRunSearchDefaults)] },
    beforeLoad: ({ context }) =>
        requireAdminPermission(context, PermissionEnum.SYSTEM_MAINTENANCE_MODE),
    component: CronRunsPage
});

function CronRunsPage() {
    const { t } = useTranslations();
    const navigate = Route.useNavigate();
    const routeSearch = Route.useSearch();
    const setRun = (run: string | undefined) =>
        void navigate({ search: (previous) => ({ ...previous, run }), resetScroll: false });
    const { search, setSearch, clearFilters, hasActiveFilters } = useListSearch({
        schema: cronRunSearchSchema,
        defaults: cronRunSearchDefaults,
        search: routeSearch,
        navigate: (next) => void navigate({ search: next, resetScroll: false })
    });
    const { run, ...listSearch } = routeSearch;
    const query = useCronRuns({ search: listSearch });
    const jobs = useCronJobsQuery();
    const names = new Map(jobs.data?.jobs.map(({ name, displayName }) => [name, displayName]));
    const jobOptions = Array.from(names, ([value, label]) => ({ value, label }));
    if (search.jobName && !names.has(search.jobName)) {
        jobOptions.unshift({ value: search.jobName, label: t('admin-pages.cronRuns.noData') });
    }
    const rows = query.data?.items ?? [];
    const stale = query.isPlaceholderData;
    return (
        <ScreenShell
            title={t('admin-pages.cronRuns.title')}
            permissions={{ required: PermissionEnum.SYSTEM_MAINTENANCE_MODE, granted: true }}
        >
            <div className="flex flex-wrap items-end gap-3">
                <Filter
                    label={t('admin-pages.cronRuns.columns.job')}
                    value={search.jobName}
                    options={jobOptions}
                    onChange={(jobName) => setSearch({ jobName })}
                />
                <Filter
                    label={t('admin-pages.cronRuns.columns.status')}
                    value={search.status}
                    options={CronRunStatusEnum.options.map((value) => ({
                        value,
                        label: t(cronRunStatusKeys[value])
                    }))}
                    onChange={(status) => setSearch({ status })}
                />
                <Filter
                    label={t('admin-pages.cronRuns.columns.mode')}
                    value={search.executionMode}
                    options={CronRunExecutionModeEnum.options.map((value) => ({
                        value,
                        label: t(cronRunModeKeys[value])
                    }))}
                    onChange={(executionMode) => setSearch({ executionMode })}
                />
                {(
                    [
                        ['fromDate', 'admin-pages.cronRuns.fromDate'],
                        ['toDate', 'admin-pages.cronRuns.toDate']
                    ] as const
                ).map(([key, label]) => (
                    <label
                        key={key}
                        className="grid gap-1"
                    >
                        {t(label)}
                        <input
                            className="rounded border bg-background px-3 py-2"
                            type="date"
                            value={search[key] ?? ''}
                            onChange={(event) =>
                                setSearch({ [key]: event.target.value || undefined })
                            }
                        />
                    </label>
                ))}
                {hasActiveFilters && rows.length > 0 && (
                    <Button
                        variant="outline"
                        onClick={clearFilters}
                    >
                        {t('admin-common.listStates.clearFilters')}
                    </Button>
                )}
            </div>
            {jobs.isError && <p role="status">{t('admin-pages.cronRuns.jobNamesUnavailable')}</p>}
            <QueryState
                query={{ ...query, isPending: query.isPending || (stale && !rows.length) }}
                isEmpty={!rows.length}
                emptyTitle={t('admin-pages.cronRuns.empty')}
                hasActiveFilters={hasActiveFilters}
                onClearFilters={clearFilters}
            >
                <CronRunsTable
                    rows={rows}
                    names={names}
                    stale={stale}
                    onOpenRun={setRun}
                />
            </QueryState>
            {query.data && (
                <InsightPagination
                    page={search.page}
                    pagination={query.data.pagination}
                    stale={stale}
                    onPage={(page) => setSearch({ page })}
                />
            )}
            <p className="text-muted-foreground text-sm">{t('admin-pages.cronRuns.retention')}</p>
            {run && (
                <CronRunDetail
                    key={run}
                    id={run}
                    onClose={() => setRun(undefined)}
                />
            )}
        </ScreenShell>
    );
}
