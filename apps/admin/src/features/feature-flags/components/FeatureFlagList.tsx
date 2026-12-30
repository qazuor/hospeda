import type { TranslationKey } from '@repo/i18n';
import type { FeatureFlagAdmin } from '@repo/schemas';
import { Link } from '@tanstack/react-router';
import { useMemo, useState } from 'react';
import { EmptyState } from '@/components/feedback/EmptyState';
import { QueryErrorState } from '@/components/shared/QueryErrorState';
import { DataTable, type DataTableColumn } from '@/components/table/DataTable';
import { Badge, type BadgeProps } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { useTranslations } from '@/hooks/use-translations';
import { formatDateWithTime } from '@/lib/format-helpers';
import { type FeatureFlagListFilters, useFeatureFlagList } from '../hooks/useFeatureFlags';
import {
    countFlagExceptions,
    type FlagState,
    type FlagStateFilter,
    FlagStateFilterSchema,
    getFlagState
} from '../lib/flag-state';
import { ToggleFlagDialog } from './ToggleFlagDialog';

const STATE_BADGE: Readonly<Record<FlagState, BadgeProps['variant']>> = {
    cut: 'destructive',
    on: 'success',
    some: 'outline',
    off: 'secondary'
};

/** Props for {@link FeatureFlagList}. */
export interface FeatureFlagListProps {
    readonly filters: FeatureFlagListFilters;
    /** What the search box shows, which may be ahead of `filters.q`. */
    readonly search: string;
    readonly onSearchChange: (text: string) => void;
    readonly onFiltersChange: (filters: Partial<FeatureFlagListFilters>) => void;
    /** Removes the search and the state filter. */
    readonly onClearFilters: () => void;
}

/** The feature flags, with their state and the action that cuts or reactivates each one. */
export function FeatureFlagList({
    filters,
    search,
    onSearchChange,
    onFiltersChange,
    onClearFilters
}: FeatureFlagListProps) {
    const { t, tPlural, locale } = useTranslations();
    const [columnVisibility, setColumnVisibility] = useState<Record<string, boolean>>({});
    const [toToggle, setToToggle] = useState<FeatureFlagAdmin | null>(null);
    const query = useFeatureFlagList(filters);

    const columns = useMemo<readonly DataTableColumn<FeatureFlagAdmin>[]>(() => {
        const text = (key: string) => t(`admin-pages.featureFlags.${key}` as TranslationKey);
        const exceptions = (flag: FeatureFlagAdmin) => {
            const { users, roles } = countFlagExceptions({ flag });
            const parts = [
                users > 0 && tPlural('admin-pages.featureFlags.exceptions.users', users),
                roles > 0 && tPlural('admin-pages.featureFlags.exceptions.roles', roles)
            ].filter(Boolean);
            return parts.length > 0 ? parts.join(', ') : text('exceptions.none');
        };

        return [
            {
                id: 'function',
                header: text('columns.function'),
                enableSorting: false,
                cell: ({ row }) => (
                    <div className="max-w-md">
                        <p>{row.description}</p>
                        <p className="font-mono text-muted-foreground text-xs">{row.key}</p>
                    </div>
                )
            },
            {
                id: 'state',
                header: text('columns.state'),
                enableSorting: false,
                cell: ({ row }) => {
                    const state = getFlagState({ flag: row });
                    return <Badge variant={STATE_BADGE[state]}>{text(`states.${state}`)}</Badge>;
                }
            },
            {
                id: 'exceptions',
                header: text('columns.exceptions'),
                enableSorting: false,
                cell: ({ row }) => exceptions(row)
            },
            {
                id: 'updatedAt',
                header: text('columns.updatedAt'),
                enableSorting: false,
                cell: ({ row }) => formatDateWithTime({ date: row.updatedAt, locale })
            },
            {
                id: 'actions',
                header: text('columns.actions'),
                enableSorting: false,
                cell: ({ row }) => (
                    <div className="flex items-center gap-2">
                        <Button
                            variant="ghost"
                            size="sm"
                            asChild
                        >
                            <Link
                                to="/plataforma/flags/$id"
                                params={{ id: row.id }}
                            >
                                {text('view')}
                            </Link>
                        </Button>
                        <Button
                            variant="ghost"
                            size="sm"
                            asChild
                        >
                            <Link
                                to="/plataforma/flags/$id/edit"
                                params={{ id: row.id }}
                            >
                                {text('edit')}
                            </Link>
                        </Button>
                        <Button
                            type="button"
                            variant="outline"
                            size="sm"
                            onClick={() => setToToggle(row)}
                        >
                            {text(row.isActive ? 'cut' : 'reactivate')}
                        </Button>
                    </div>
                )
            }
        ];
    }, [t, tPlural, locale]);

    const { data } = query;
    const hasActiveFilters = Boolean(filters.q || filters.status);
    const retry = () => void query.refetch();

    const renderResults = () => {
        if (query.isError && !data) {
            return (
                <QueryErrorState
                    error={query.error}
                    onRetry={retry}
                    title={t('admin-pages.featureFlags.loadError')}
                />
            );
        }
        if (data?.pagination.total === 0 && !hasActiveFilters && !query.isError) {
            return <EmptyState messageKey="admin-pages.featureFlags.empty" />;
        }
        return (
            <DataTable<FeatureFlagAdmin>
                columns={columns}
                data={data?.items ?? []}
                total={data?.pagination.total ?? 0}
                rowId={(row) => row.id}
                loading={query.isLoading}
                stale={query.isPlaceholderData}
                error={query.error}
                onRetry={retry}
                hasActiveFilters={hasActiveFilters}
                onClearFilters={onClearFilters}
                page={filters.page}
                pageSize={filters.pageSize}
                onPageChange={(page) => onFiltersChange({ page })}
                onPageSizeChange={(pageSize) => onFiltersChange({ page: 1, pageSize })}
                columnVisibility={columnVisibility}
                onColumnVisibilityChange={setColumnVisibility}
            />
        );
    };

    return (
        <div className="space-y-4">
            <p className="text-muted-foreground text-sm">{t('admin-pages.featureFlags.intro')}</p>
            <div className="flex flex-wrap items-end gap-3">
                <label className="flex flex-col gap-1 text-sm">
                    <span>{t('admin-pages.featureFlags.searchLabel')}</span>
                    <input
                        type="search"
                        className="rounded border px-3 py-2"
                        value={search}
                        placeholder={t('admin-pages.featureFlags.searchPlaceholder')}
                        onChange={(event) => onSearchChange(event.target.value)}
                    />
                </label>
                <label className="flex flex-col gap-1 text-sm">
                    <span>{t('admin-pages.featureFlags.stateFilter')}</span>
                    <select
                        className="rounded border px-3 py-2"
                        value={filters.status ?? ''}
                        onChange={(event) =>
                            onFiltersChange({
                                status: (event.target.value || undefined) as
                                    | FlagStateFilter
                                    | undefined,
                                page: 1
                            })
                        }
                    >
                        <option value="">{t('admin-pages.featureFlags.allStates')}</option>
                        {FlagStateFilterSchema.options.map((value) => (
                            <option
                                key={value}
                                value={value}
                            >
                                {t(`admin-pages.featureFlags.filters.${value}` as TranslationKey)}
                            </option>
                        ))}
                    </select>
                </label>
            </div>
            {renderResults()}
            {toToggle && (
                <ToggleFlagDialog
                    key={toToggle.id}
                    flag={toToggle}
                    onClose={() => setToToggle(null)}
                />
            )}
        </div>
    );
}
