import { OUTGOING_MAIL_SOURCES, OUTGOING_MAIL_STATUSES, PermissionEnum } from '@repo/schemas';
import { createFileRoute, type SearchSchemaInput, stripSearchParams } from '@tanstack/react-router';
import { useState } from 'react';
import { Filter } from '@/components/screen-shell/Filter';
import { InsightPagination } from '@/components/screen-shell/InsightPagination';
import { QueryState } from '@/components/screen-shell/QueryState';
import { ScreenShell } from '@/components/screen-shell/ScreenShell';
import { parseListSearch, useListSearch } from '@/components/screen-shell/useListSearch';
import { Button } from '@/components/ui-wrapped';
import { MailStatusSummary } from '@/features/outgoing-mail/components/MailStatusSummary';
import { OutgoingMailDetail } from '@/features/outgoing-mail/components/OutgoingMailDetail';
import { OutgoingMailTable } from '@/features/outgoing-mail/components/OutgoingMailTable';
import {
    mailDetailSearchSchema,
    mailSearchDefaults,
    mailSearchSchema,
    useOutgoingMail
} from '@/features/outgoing-mail/hooks';
import { mailSourceKeys, mailStatusKeys } from '@/features/outgoing-mail/status-labels';
import { useTranslations } from '@/hooks/use-translations';
import { requireAdminPermission } from '@/lib/admin-api-access';

/** Permission-gated outgoing mail list. */
export const Route = createFileRoute('/_authed/comunicacion/correo-saliente')({
    validateSearch: (input: Record<string, unknown> & SearchSchemaInput) => ({
        ...parseListSearch({ schema: mailSearchSchema, defaults: mailSearchDefaults, input }),
        mail: mailDetailSearchSchema.shape.mail.safeParse(input.mail).data
    }),
    search: { middlewares: [stripSearchParams(mailSearchDefaults)] },
    beforeLoad: ({ context }) => requireAdminPermission(context, PermissionEnum.DIRECT_EMAIL_VIEW),
    component: OutgoingMailPage
});

function OutgoingMailPage() {
    const { mail, ...routeSearch } = Route.useSearch();
    const navigate = Route.useNavigate();
    const { t } = useTranslations();
    const { search, setSearch, clearFilters, hasActiveFilters } = useListSearch({
        schema: mailSearchSchema,
        defaults: mailSearchDefaults,
        search: routeSearch,
        navigate: (next) => void navigate({ search: { ...next, mail }, resetScroll: false })
    });
    const query = useOutgoingMail({ search });
    const openMail = (id: string | undefined) =>
        void navigate({ search: (previous) => ({ ...previous, mail: id }), resetScroll: false });
    const rows = query.data?.items ?? [];
    const stale = query.isPlaceholderData;
    const [urlSearch, setUrlSearch] = useState(search);
    const [draft, setDraft] = useState({
        recipient: search.recipient ?? '',
        templateId: search.templateId ?? ''
    });
    const [sent, setSent] = useState<Partial<typeof search> | null>(null);
    if (urlSearch.recipient !== search.recipient || urlSearch.templateId !== search.templateId) {
        setUrlSearch(search);
        if (!sent || sent.recipient !== search.recipient || sent.templateId !== search.templateId) {
            setDraft({ recipient: search.recipient ?? '', templateId: search.templateId ?? '' });
        }
        setSent(null);
    }
    const clear = () => {
        setDraft({ recipient: '', templateId: '' });
        setSent(null);
        clearFilters();
    };
    return (
        <ScreenShell
            title={t('admin-pages.outgoingMail.title')}
            permissions={{ required: PermissionEnum.DIRECT_EMAIL_VIEW, granted: true }}
        >
            <MailStatusSummary />
            {search.pendingAsOf && <p>{t('admin-pages.outgoingMail.pendingFilter')}</p>}
            <form
                className="flex flex-wrap items-end gap-3"
                onSubmit={(event) => {
                    event.preventDefault();
                    const next = {
                        recipient: draft.recipient.trim() || undefined,
                        templateId: draft.templateId.trim() || undefined
                    };
                    if (
                        next.recipient !== search.recipient ||
                        next.templateId !== search.templateId
                    )
                        setSent(next);
                    setSearch(next);
                }}
            >
                {(['recipient', 'templateId'] as const).map((key) => (
                    <label
                        key={key}
                        className="grid gap-1"
                    >
                        {t(`admin-pages.outgoingMail.filters.${key}`)}
                        <input
                            className="rounded border bg-background px-3 py-2"
                            type="search"
                            maxLength={key === 'recipient' ? 255 : 100}
                            value={draft[key]}
                            onChange={(event) => setDraft({ ...draft, [key]: event.target.value })}
                        />
                    </label>
                ))}
                <Button type="submit">{t('admin-pages.outgoingMail.apply')}</Button>
            </form>
            <div className="flex flex-wrap items-end gap-3">
                <Filter
                    label={t('admin-pages.outgoingMail.columns.state')}
                    value={search.status}
                    onChange={(status) => setSearch({ status })}
                    options={OUTGOING_MAIL_STATUSES.map((value) => ({
                        value,
                        label: t(mailStatusKeys[value])
                    }))}
                />
                <Filter
                    label={t('admin-pages.outgoingMail.columns.origin')}
                    value={search.source}
                    onChange={(source) => setSearch({ source })}
                    options={OUTGOING_MAIL_SOURCES.map((value) => ({
                        value,
                        label: t(mailSourceKeys[value])
                    }))}
                />
                {(['fromDate', 'toDate'] as const).map((key) => (
                    <label
                        key={key}
                        className="grid gap-1"
                    >
                        {t(`admin-pages.outgoingMail.filters.${key}`)}
                        <input
                            className="rounded border bg-background px-3 py-2"
                            type="date"
                            value={search[key]?.slice(0, 10) ?? ''}
                            onChange={(event) =>
                                setSearch({ [key]: event.target.value || undefined })
                            }
                        />
                    </label>
                ))}
                {hasActiveFilters && rows.length > 0 && (
                    <Button
                        type="button"
                        variant="outline"
                        onClick={clear}
                    >
                        {t('admin-common.listStates.clearFilters')}
                    </Button>
                )}
            </div>
            <QueryState
                query={{ ...query, isPending: query.isPending || (stale && !rows.length) }}
                isEmpty={!rows.length}
                emptyTitle={t('admin-pages.outgoingMail.empty')}
                filteredEmptyTitle={t(
                    search.recipient &&
                        !search.templateId &&
                        !search.status &&
                        !search.source &&
                        !search.fromDate &&
                        !search.toDate &&
                        !search.pendingAsOf &&
                        !search.recipientUserId
                        ? 'admin-pages.outgoingMail.emptyRecipient'
                        : 'admin-pages.outgoingMail.emptyFiltered'
                )}
                hasActiveFilters={hasActiveFilters}
                onClearFilters={clear}
            >
                <OutgoingMailTable
                    rows={rows}
                    stale={stale}
                    onOpen={openMail}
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
            <p className="text-muted-foreground text-sm">
                {t('admin-pages.outgoingMail.retention')}
            </p>
            {mail && (
                <OutgoingMailDetail
                    id={mail}
                    onClose={() => openMail(undefined)}
                />
            )}
        </ScreenShell>
    );
}
