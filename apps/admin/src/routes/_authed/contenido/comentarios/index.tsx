/**
 * @file _authed/contenido/comentarios/index.tsx
 * @description Admin comment moderation queue page (SPEC-165 T-017, AC-33/34).
 *
 * Shows a filterable, paginated list of all comments with inline
 * Approve / Reject / Delete actions. Badge state updates without a full page
 * reload (mutation invalidates the TanStack Query list cache — AC-34).
 *
 * Permission guard: POST_COMMENT_VIEW OR EVENT_COMMENT_VIEW (OR semantics via
 * RoutePermissionGuard; requireAll defaults false).
 */

import type { TranslationKey } from '@repo/i18n';
import { PermissionEnum } from '@repo/schemas';
import { createFileRoute, type SearchSchemaInput } from '@tanstack/react-router';
import { useCallback } from 'react';
import { z } from 'zod';
import { RoutePermissionGuard } from '@/components/auth/RoutePermissionGuard';
import { QueryErrorState } from '@/components/shared/QueryErrorState';
import { Button } from '@/components/ui/button';
import { useCommentsList } from '@/hooks/use-comment-moderation';
import { useTranslations } from '@/hooks/use-translations';
import { decodeSearchText, useUrlSearchDraft } from '@/hooks/use-url-search-draft';
import { createErrorComponent, createPendingComponent } from '@/lib/factories';
import { CommentsFilters, type CommentsFiltersValue } from './-components/CommentsFilters';
import { CommentsTable } from './-components/CommentsTable';

const searchText = z.preprocess(decodeSearchText, z.string().catch(''));

export const Route = createFileRoute('/_authed/contenido/comentarios/')({
    validateSearch: (
        search: Partial<CommentsFiltersValue & { page: number }> & SearchSchemaInput
    ) =>
        z
            .object({
                entityType: z.enum(['POST', 'EVENT', '']).catch(''),
                moderationState: z.enum(['PENDING', 'APPROVED', 'REJECTED', '']).catch(''),
                search: searchText,
                includeDeleted: z.boolean().catch(false),
                page: z.number().int().positive().catch(1)
            })
            .parse(search),
    component: CommentsQueuePage,
    errorComponent: createErrorComponent('CommentsQueue'),
    pendingComponent: createPendingComponent()
});

const EMPTY_FILTERS: CommentsFiltersValue = {
    entityType: '',
    moderationState: '',
    search: '',
    includeDeleted: false
};

const normalizeSearch = (value: string) => value;
const readSearch = (value: unknown) => searchText.parse(value);

/** Comment moderation queue page. */
function CommentsQueuePage() {
    const { t, tPlural } = useTranslations();
    const { page, ...filters } = Route.useSearch();
    const navigate = Route.useNavigate();
    const commitSearch = useCallback(
        (search: string) => {
            void navigate({ search: (prev) => ({ ...prev, search, page: 1 }), replace: true });
        },
        [navigate]
    );
    const { draft, editDraft, takeDraft } = useUrlSearchDraft({
        searchKey: 'search',
        initialValue: filters.search,
        normalize: normalizeSearch,
        readText: readSearch,
        onCommit: commitSearch
    });
    const updateFilters = (next: Partial<CommentsFiltersValue>, clearSearch?: string) => {
        const search = takeDraft(clearSearch);
        void navigate({ search: (prev) => ({ ...prev, ...next, search, page: 1 }) });
    };
    const setPage = (next: number) => {
        const search = takeDraft();
        void navigate({
            search: (prev) => ({ ...prev, search, page: search === prev.search ? next : 1 })
        });
    };

    const { data, isLoading, error, refetch } = useCommentsList({
        page,
        pageSize: 25,
        entityType: filters.entityType || undefined,
        moderationState: filters.moderationState || undefined,
        search: filters.search || undefined,
        includeDeleted: filters.includeDeleted || undefined
    });

    const items = data?.items ?? [];
    const pagination = data?.pagination;
    const isFiltered =
        !!filters.entityType ||
        !!filters.moderationState ||
        !!filters.search ||
        filters.includeDeleted;

    return (
        <RoutePermissionGuard
            permissions={[PermissionEnum.POST_COMMENT_VIEW, PermissionEnum.EVENT_COMMENT_VIEW]}
        >
            <div className="space-y-6 p-6">
                {/* Header */}
                <div className="flex items-center justify-between">
                    <h1 className="font-bold text-2xl">{t('comments.thread.header')}</h1>
                    {pagination && (
                        <span className="text-muted-foreground text-sm">
                            {tPlural('comments.list.results', pagination.total, {
                                count: pagination.total
                            })}
                        </span>
                    )}
                </div>

                {/* Filters */}
                <CommentsFilters
                    value={{ ...filters, search: draft }}
                    onChange={(next) => {
                        if (next.search === undefined) updateFilters(next);
                        else editDraft(next.search);
                    }}
                />

                {/* Loading */}
                {isLoading && (
                    <p className="text-muted-foreground text-sm">
                        {t('comments.list.loading' as TranslationKey)}
                    </p>
                )}

                {/* Error */}
                {error && (
                    <QueryErrorState
                        error={error}
                        onRetry={() => void refetch()}
                        title={t('comments.list.error' as TranslationKey)}
                    />
                )}

                {/* Empty state */}
                {!isLoading && !error && items.length === 0 && (
                    <div className="flex flex-col items-center justify-center gap-3 py-16 text-center text-muted-foreground">
                        <p>
                            {isFiltered
                                ? t('comments.list.emptyFiltered' as TranslationKey)
                                : t('comments.list.empty' as TranslationKey)}
                        </p>
                        {isFiltered && (
                            <Button
                                variant="outline"
                                onClick={() => {
                                    updateFilters(EMPTY_FILTERS, '');
                                }}
                            >
                                {t('comments.list.clearFilters' as TranslationKey)}
                            </Button>
                        )}
                    </div>
                )}

                {/* Table */}
                {!isLoading && !error && items.length > 0 && <CommentsTable items={items} />}

                {/* Pagination */}
                {pagination && pagination.totalPages > 1 && (
                    <div className="flex items-center justify-between text-sm">
                        <span className="text-muted-foreground">
                            {t('comments.list.pagination' as TranslationKey, {
                                page: pagination.page,
                                totalPages: pagination.totalPages,
                                total: pagination.total
                            })}
                        </span>
                        <div className="flex gap-2">
                            <Button
                                variant="outline"
                                size="sm"
                                disabled={pagination.page <= 1}
                                onClick={() => setPage(Math.max(1, page - 1))}
                            >
                                {t('comments.list.prevPage' as TranslationKey)}
                            </Button>
                            <Button
                                variant="outline"
                                size="sm"
                                disabled={pagination.page >= pagination.totalPages}
                                onClick={() => setPage(page + 1)}
                            >
                                {t('comments.list.nextPage' as TranslationKey)}
                            </Button>
                        </div>
                    </div>
                )}
            </div>
        </RoutePermissionGuard>
    );
}
