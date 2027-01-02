import { CalendarSyncStatusEnum, OccupancySourceEnum, PermissionEnum } from '@repo/schemas';
import { createFileRoute, type SearchSchemaInput, stripSearchParams } from '@tanstack/react-router';
import { Filter } from '@/components/screen-shell/Filter';
import { InsightPagination } from '@/components/screen-shell/InsightPagination';
import { QueryState } from '@/components/screen-shell/QueryState';
import { ScreenShell } from '@/components/screen-shell/ScreenShell';
import { parseListSearch, useListSearch } from '@/components/screen-shell/useListSearch';
import { Button } from '@/components/ui-wrapped';
import { CalendarConnectionsTable } from '@/features/calendar-connections/components/CalendarConnectionsTable';
import {
    calendarProviderKeys,
    calendarStatusKeys
} from '@/features/calendar-connections/error-labels';
import {
    calendarSearchDefaults,
    calendarSearchSchema,
    useCalendarConnections
} from '@/features/calendar-connections/hooks';
import { useTranslations } from '@/hooks/use-translations';
import { requireAdminPermission } from '@/lib/admin-api-access';

/** Calendar connections and incident recovery. */
export const Route = createFileRoute('/_authed/plataforma/calendarios')({
    validateSearch: (input: Record<string, unknown> & SearchSchemaInput) =>
        parseListSearch({ schema: calendarSearchSchema, defaults: calendarSearchDefaults, input }),
    search: { middlewares: [stripSearchParams(calendarSearchDefaults)] },
    beforeLoad: ({ context }) =>
        requireAdminPermission(context, PermissionEnum.ACCOMMODATION_UPDATE_ANY),
    component: CalendarsPage
});

function CalendarsPage() {
    const navigate = Route.useNavigate();
    const { t } = useTranslations();
    const { search, setSearch, clearFilters, hasActiveFilters } = useListSearch({
        schema: calendarSearchSchema,
        defaults: calendarSearchDefaults,
        search: Route.useSearch(),
        navigate: (next) => void navigate({ search: next, resetScroll: false })
    });
    const query = useCalendarConnections({ search });
    const rows = query.data?.items ?? [];
    const stale = query.isPlaceholderData;
    return (
        <ScreenShell
            title={t('admin-pages.calendarConnections.title')}
            permissions={{ required: PermissionEnum.ACCOMMODATION_UPDATE_ANY, granted: true }}
        >
            <div className="flex flex-wrap items-end gap-3">
                <Filter
                    label={t('admin-pages.calendarConnections.columns.status')}
                    value={search.status}
                    required
                    onChange={(status) => setSearch({ status })}
                    options={[
                        { value: 'all', label: t('admin-billing.insights.any') },
                        ...Object.values(CalendarSyncStatusEnum).map((value) => ({
                            value,
                            label: t(calendarStatusKeys[value])
                        }))
                    ]}
                />
                <Filter
                    label={t('admin-pages.calendarConnections.columns.provider')}
                    value={search.provider}
                    onChange={(provider) => setSearch({ provider })}
                    options={Object.values(OccupancySourceEnum).map((value) => ({
                        value,
                        label: t(calendarProviderKeys[value])
                    }))}
                />
                <label className="flex items-center gap-2 text-sm">
                    <input
                        type="checkbox"
                        checked={search.isActive === true}
                        onChange={(event) =>
                            setSearch({ isActive: event.currentTarget.checked || undefined })
                        }
                    />
                    {t('admin-pages.calendarConnections.activeOnly')}
                </label>
                {hasActiveFilters && rows.length > 0 && (
                    <Button
                        variant="outline"
                        onClick={clearFilters}
                    >
                        {t('admin-common.listStates.clearFilters')}
                    </Button>
                )}
            </div>
            <CalendarConnectionsTable
                rows={rows}
                stale={stale}
                renderState={(table) => (
                    <QueryState
                        query={{ ...query, isPending: query.isPending || (stale && !rows.length) }}
                        isEmpty={!rows.length}
                        emptyTitle={t('admin-pages.calendarConnections.empty')}
                        hasActiveFilters={hasActiveFilters}
                        onClearFilters={clearFilters}
                    >
                        {table}
                    </QueryState>
                )}
            />
            {query.data && (
                <InsightPagination
                    page={search.page}
                    pagination={query.data.pagination}
                    stale={stale}
                    onPage={(page) => setSearch({ page })}
                />
            )}
        </ScreenShell>
    );
}
