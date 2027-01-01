/**
 * @file _authed/comunicacion/correos/index.tsx
 * @description History of sent direct emails (HOS-2685): paginated, searchable
 * by subject. Permission: DIRECT_EMAIL_VIEW.
 */

import { DirectEmailAdminSearchSchema, PermissionEnum } from '@repo/schemas';
import { createFileRoute, Link, type SearchSchemaInput } from '@tanstack/react-router';
import { useEffect, useState } from 'react';
import { SidebarPageLayout } from '@/components/layout/SidebarPageLayout';
import { QueryState } from '@/components/screen-shell/QueryState';
import { parseListSearch, useListSearch } from '@/components/screen-shell/useListSearch';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { useDirectEmails } from '@/hooks/direct-email';
import { useTranslations } from '@/hooks/use-translations';
import { useHasPermission } from '@/hooks/use-user-permissions';
import { createErrorComponent, createPendingComponent } from '@/lib/factories';
import { requireDirectEmailPermission } from './-components/direct-email-route-guard';
import { formatDateTime } from './-components/format-date';
import { GroupSendSummary } from './-components/GroupSendSummary';

const schema = DirectEmailAdminSearchSchema.extend({
    search: DirectEmailAdminSearchSchema.shape.search.transform((value) => value || undefined)
});
const defaults = { page: 1, pageSize: 25, search: undefined };
const SEARCH_DEBOUNCE_MS = 300;

export const Route = createFileRoute('/_authed/comunicacion/correos/')({
    validateSearch: (input: Record<string, unknown> & SearchSchemaInput) =>
        parseListSearch({ schema, defaults, input }),
    beforeLoad: requireDirectEmailPermission({ permission: PermissionEnum.DIRECT_EMAIL_VIEW }),
    component: DirectEmailsListPage,
    errorComponent: createErrorComponent('DirectEmails'),
    pendingComponent: createPendingComponent()
});

function DirectEmailsListPage() {
    const { t, locale } = useTranslations();
    const canSend = useHasPermission(PermissionEnum.DIRECT_EMAIL_SEND);
    const navigate = Route.useNavigate();
    const { search, setSearch, clearFilters, hasActiveFilters } = useListSearch({
        schema,
        defaults,
        search: Route.useSearch(),
        navigate: (next) => void navigate({ search: next, resetScroll: false })
    });
    const [urlText, setUrlText] = useState(search.search);
    const [searchInput, setSearchInput] = useState(urlText ?? '');
    // The search this box sent and has not seen back yet. Its echo must not replace the text:
    // the person may have kept typing, or the address may have lost a trailing space.
    const [sent, setSent] = useState<{ readonly text: string | undefined } | null>(null);
    if (urlText !== search.search) {
        setUrlText(search.search);
        setSent(null);
        if (!sent || sent.text !== search.search) setSearchInput(search.search ?? '');
    }
    useEffect(() => {
        const subject = searchInput.trim() || undefined;
        if (subject === search.search) return;
        const timer = setTimeout(() => {
            setSent({ text: subject });
            setSearch({ search: subject });
        }, SEARCH_DEBOUNCE_MS);
        return () => clearTimeout(timer);
    }, [search.search, searchInput, setSearch]);

    const query = useDirectEmails(search);
    const items = query.data?.items ?? [];
    const pagination = query.data?.pagination;
    const stale = query.isPlaceholderData;

    return (
        <SidebarPageLayout
            titleKey="admin-direct-email.list.title"
            actions={
                <div className="flex flex-wrap gap-2">
                    <Button
                        asChild
                        variant="outline"
                    >
                        <Link to="/comunicacion/correos/plantillas">
                            {t('admin-direct-email.list.templatesLink')}
                        </Link>
                    </Button>
                    <Button
                        asChild
                        variant="outline"
                    >
                        <Link to="/comunicacion/correos/bajas">
                            {t('admin-direct-email.list.suppressionsLink')}
                        </Link>
                    </Button>
                    {canSend && (
                        <Button asChild>
                            <Link to="/comunicacion/correos/new">
                                {t('admin-direct-email.list.newMessage')}
                            </Link>
                        </Button>
                    )}
                </div>
            }
        >
            <div className="space-y-4">
                <p className="text-muted-foreground text-sm">
                    {t('admin-direct-email.list.subtitle')}
                </p>
                <Input
                    type="search"
                    maxLength={200}
                    value={searchInput}
                    onChange={(event) => setSearchInput(event.target.value)}
                    placeholder={t('admin-direct-email.list.searchPlaceholder')}
                    aria-label={t('admin-direct-email.list.searchLabel')}
                    className="max-w-sm"
                />

                <QueryState
                    query={{ ...query, isPending: query.isPending || (stale && !items.length) }}
                    isEmpty={!items.length}
                    emptyTitle={t('admin-direct-email.list.empty')}
                    filteredEmptyTitle={t('admin-direct-email.list.emptySearch')}
                    hasActiveFilters={hasActiveFilters}
                    onClearFilters={clearFilters}
                >
                    <div
                        className="overflow-x-auto rounded-lg border bg-card"
                        aria-busy={stale}
                    >
                        <table
                            className="w-full text-sm"
                            aria-label={t('admin-direct-email.list.tableLabel')}
                        >
                            <thead className="bg-muted/50 text-left">
                                <tr>
                                    <th className="px-4 py-3 font-medium">
                                        {t('admin-direct-email.list.colSubject')}
                                    </th>
                                    <th className="px-4 py-3 font-medium">
                                        {t('admin-direct-email.list.colRecipients')}
                                    </th>
                                    <th className="px-4 py-3 font-medium">
                                        {t('admin-direct-email.list.colSentBy')}
                                    </th>
                                    <th className="px-4 py-3 font-medium">
                                        {t('admin-direct-email.list.colDate')}
                                    </th>
                                    <th className="px-4 py-3" />
                                </tr>
                            </thead>
                            <tbody>
                                {items.map((message) => (
                                    <tr
                                        key={message.id}
                                        className={
                                            stale
                                                ? 'border-t opacity-50'
                                                : 'border-t hover:bg-muted/20'
                                        }
                                    >
                                        <td className="px-4 py-3 font-medium">{message.subject}</td>
                                        <td className="px-4 py-3">
                                            {message.recipientCount}
                                            <GroupSendSummary
                                                segmentKey={message.segmentKey}
                                                groupStatus={message.groupStatus}
                                            />
                                        </td>
                                        <td className="px-4 py-3 text-muted-foreground">
                                            {message.replyToEmail}
                                        </td>
                                        <td className="px-4 py-3 text-muted-foreground">
                                            {formatDateTime({ value: message.createdAt, locale })}
                                        </td>
                                        <td className="px-4 py-3 text-right">
                                            {stale ? (
                                                <Button
                                                    disabled
                                                    variant="ghost"
                                                    size="sm"
                                                >
                                                    {t('admin-direct-email.list.view')}
                                                </Button>
                                            ) : (
                                                <Button
                                                    asChild
                                                    variant="ghost"
                                                    size="sm"
                                                >
                                                    <Link
                                                        to="/comunicacion/correos/$messageId"
                                                        params={{ messageId: message.id }}
                                                    >
                                                        {t('admin-direct-email.list.view')}
                                                    </Link>
                                                </Button>
                                            )}
                                        </td>
                                    </tr>
                                ))}
                            </tbody>
                        </table>
                    </div>
                </QueryState>

                {pagination && pagination.totalPages > 1 && (
                    <div className="flex items-center justify-between text-sm">
                        <span className="text-muted-foreground">
                            {t('admin-direct-email.list.paginationSummary', {
                                page: pagination.page,
                                totalPages: pagination.totalPages,
                                total: pagination.total
                            })}
                        </span>
                        <div className="flex gap-2">
                            <Button
                                variant="outline"
                                size="sm"
                                disabled={stale || search.page <= 1}
                                onClick={() => setSearch({ page: search.page - 1 })}
                            >
                                {t('admin-direct-email.list.previous')}
                            </Button>
                            <Button
                                variant="outline"
                                size="sm"
                                disabled={stale || search.page >= pagination.totalPages}
                                onClick={() => setSearch({ page: search.page + 1 })}
                            >
                                {t('admin-direct-email.list.next')}
                            </Button>
                        </div>
                    </div>
                )}
            </div>
        </SidebarPageLayout>
    );
}
