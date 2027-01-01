import { PermissionEnum } from '@repo/schemas';
import { createFileRoute, type SearchSchemaInput, stripSearchParams } from '@tanstack/react-router';
import { useState } from 'react';
import { FieldTypeEnum } from '@/components/entity-form/enums/form-config.enums';
import { UserSelectField } from '@/components/entity-form/fields/entity-selects/UserSelectField';
import { Filter } from '@/components/screen-shell/Filter';
import { InsightPagination } from '@/components/screen-shell/InsightPagination';
import { QueryState } from '@/components/screen-shell/QueryState';
import { ScreenShell } from '@/components/screen-shell/ScreenShell';
import { parseListSearch, useListSearch } from '@/components/screen-shell/useListSearch';
import { Button } from '@/components/ui-wrapped';
import { auditActionLabel, auditEntityLabel } from '@/features/audit-logs/audit-labels';
import {
    AuditChangeCell,
    auditChangeColumns
} from '@/features/audit-logs/components/AuditChangeCell';
import { AuditReferences } from '@/features/audit-logs/components/AuditReferences';
import {
    auditSearchDefaults,
    auditSearchSchema,
    useAuditChanges,
    useAuditFacets
} from '@/features/audit-logs/hooks';
import { useTranslations } from '@/hooks/use-translations';
import { requireAdminPermission } from '@/lib/admin-api-access';

/** Permission-gated change history. */
export const Route = createFileRoute('/_authed/plataforma/auditoria')({
    validateSearch: (input: Record<string, unknown> & SearchSchemaInput) =>
        parseListSearch({ schema: auditSearchSchema, defaults: auditSearchDefaults, input }),
    search: { middlewares: [stripSearchParams(auditSearchDefaults)] },
    beforeLoad: ({ context }) => requireAdminPermission(context, PermissionEnum.AUDIT_LOG_VIEW),
    component: AuditChangesPage
});

function filterOptions({
    current,
    values,
    label
}: {
    readonly current?: string;
    readonly values?: readonly string[];
    readonly label: (value: string) => string;
}) {
    return [...new Set([...(current ? [current] : []), ...(values ?? [])])].map((value) => ({
        value,
        label: label(value)
    }));
}

function AuditChangesPage() {
    const { t } = useTranslations();
    const routeSearch = Route.useSearch();
    const navigate = Route.useNavigate();
    const { search, setSearch, clearFilters, hasActiveFilters } = useListSearch({
        schema: auditSearchSchema,
        defaults: auditSearchDefaults,
        search: routeSearch,
        navigate: (next) => void navigate({ search: next, resetScroll: false })
    });
    const query = useAuditChanges({ search });
    const facets = useAuditFacets();
    const rows = query.data?.items ?? [];
    const stale = query.isPlaceholderData;
    const [urlTarget, setUrlTarget] = useState(search.targetId);
    const [draft, setDraft] = useState('');
    const [sent, setSent] = useState<{ readonly value?: string } | null>(null);
    if (urlTarget !== search.targetId) {
        setUrlTarget(search.targetId);
        if (!sent || sent.value !== search.targetId) setDraft('');
        setSent(null);
    }
    const clear = () => {
        setDraft('');
        setSent(null);
        clearFilters();
    };
    return (
        <ScreenShell
            title={t('admin-pages.auditChanges.title')}
            permissions={{ required: PermissionEnum.AUDIT_LOG_VIEW, granted: true }}
        >
            <p className="text-muted-foreground text-sm">
                {t('admin-pages.auditChanges.retention')}
            </p>
            <div className="flex flex-wrap items-end gap-3">
                <div className="grid gap-1">
                    <span>{t('admin-pages.auditChanges.columns.who')}</span>
                    <UserSelectField
                        config={{
                            id: 'actorId',
                            type: FieldTypeEnum.USER_SELECT,
                            label: t('admin-pages.auditChanges.columns.who'),
                            placeholder: t('admin-pages.auditChanges.actorPlaceholder')
                        }}
                        value={search.actorId}
                        onChange={(value) =>
                            setSearch({ actorId: typeof value === 'string' ? value : undefined })
                        }
                    />
                </div>
                <Filter
                    label={t('admin-pages.auditChanges.entityFilter')}
                    value={search.entity}
                    onChange={(entity) => setSearch({ entity })}
                    options={filterOptions({
                        current: search.entity,
                        values: facets.data?.entities,
                        label: (entity) => auditEntityLabel({ entity })
                    })}
                />
                <Filter
                    label={t('admin-pages.auditChanges.columns.action')}
                    value={search.action}
                    onChange={(action) => setSearch({ action })}
                    options={filterOptions({
                        current: search.action,
                        values: facets.data?.actions,
                        label: (action) => auditActionLabel({ action })
                    })}
                />
                {(['fromDate', 'toDate'] as const).map((key) => (
                    <label
                        className="grid gap-1"
                        key={key}
                    >
                        {t(`admin-pages.auditChanges.${key}`)}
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
                {search.eventType && (
                    <span>
                        {t('admin-pages.auditChanges.eventType', { type: search.eventType })}
                    </span>
                )}
                {facets.isError && (
                    <Button
                        variant="outline"
                        type="button"
                        onClick={() => void facets.refetch()}
                    >
                        {t('admin-pages.auditChanges.retryFacets')}
                    </Button>
                )}
            </div>
            <form
                className="flex flex-wrap items-end gap-3"
                onSubmit={(event) => {
                    event.preventDefault();
                    const targetId = draft.trim() || undefined;
                    if (targetId !== search.targetId) setSent({ value: targetId });
                    setDraft('');
                    setSearch({ targetId });
                }}
            >
                <label className="grid gap-1">
                    {t('admin-pages.auditChanges.targetFilter')}
                    <input
                        className="rounded border bg-background px-3 py-2"
                        type="search"
                        maxLength={255}
                        value={draft}
                        placeholder={
                            search.targetId
                                ? t('admin-pages.auditChanges.targetApplied')
                                : undefined
                        }
                        onChange={(event) => setDraft(event.target.value)}
                    />
                </label>
                <Button type="submit">{t('admin-pages.auditChanges.apply')}</Button>
                {hasActiveFilters && rows.length > 0 && (
                    <Button
                        variant="outline"
                        type="button"
                        onClick={clear}
                    >
                        {t('admin-common.listStates.clearFilters')}
                    </Button>
                )}
            </form>
            <QueryState
                query={{ ...query, isPending: query.isPending || (stale && !rows.length) }}
                isEmpty={!rows.length}
                emptyTitle={t('admin-pages.auditChanges.empty')}
                filteredEmptyTitle={t('admin-pages.auditChanges.emptyFiltered')}
                hasActiveFilters={hasActiveFilters}
                onClearFilters={clear}
            >
                <div
                    className="overflow-x-auto rounded-lg border"
                    aria-busy={stale}
                >
                    <table className="w-full text-left text-sm">
                        <thead className="bg-muted">
                            <tr>
                                {auditChangeColumns.map((column) => (
                                    <th
                                        key={column}
                                        scope="col"
                                        className="p-3"
                                    >
                                        {t(`admin-pages.auditChanges.columns.${column}`)}
                                    </th>
                                ))}
                            </tr>
                        </thead>
                        <AuditReferences
                            rows={rows}
                            includeActors={false}
                        >
                            <tbody>
                                {rows.map((row) => (
                                    <tr
                                        key={row.id}
                                        className={stale ? 'border-t opacity-50' : 'border-t'}
                                    >
                                        {auditChangeColumns.map((column) => (
                                            <td
                                                key={column}
                                                className="p-3"
                                            >
                                                <AuditChangeCell
                                                    row={row}
                                                    column={column}
                                                />
                                            </td>
                                        ))}
                                    </tr>
                                ))}
                            </tbody>
                        </AuditReferences>
                    </table>
                </div>
            </QueryState>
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
