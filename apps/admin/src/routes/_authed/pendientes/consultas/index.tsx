/**
 * Conversations inbox page.
 *
 * Route: /pendientes/consultas
 * Lists all conversations for the current owner (or all if CONVERSATION_VIEW_ALL).
 * Pagination and filter state live in URL search params.
 *
 * beforeLoad: requires CONVERSATION_VIEW_OWN or CONVERSATION_VIEW_ALL.
 */

import { PermissionEnum } from '@repo/schemas';
import { createFileRoute, redirect, type SearchSchemaInput } from '@tanstack/react-router';
import { useEffect, useRef, useState } from 'react';
import { z } from 'zod';
import { PersonFilterChip } from '@/components/entity-list/filters/PersonFilterChip';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import {
    Select,
    SelectContent,
    SelectItem,
    SelectTrigger,
    SelectValue
} from '@/components/ui/select';
import { InboxList } from '@/features/conversations/components/InboxList';
import { useConversations } from '@/features/conversations/hooks/useConversations';
import type { ConversationListFilters, ConversationStatus } from '@/features/conversations/types';
import { useTranslations } from '@/hooks/use-translations';
import type { AuthState } from '@/lib/auth-session';

const CONVERSATION_STATUS_VALUES = [
    'PENDING_VERIFICATION',
    'PENDING_OWNER',
    'PENDING_GUEST',
    'OPEN',
    'CLOSED',
    'BLOCKED'
] as const;

const conversationStatusSchema = z.enum(CONVERSATION_STATUS_VALUES);

/** The API search schema answers 400 beyond 200 characters; cap earlier. */
const SEARCH_MAX_LENGTH = 200;

const searchSchema = z.object({
    page: z.coerce.number().int().positive().default(1).catch(1),
    pageSize: z.coerce.number().int().min(1).max(100).default(20).catch(20),
    conversationStatus: conversationStatusSchema.optional().catch(undefined),
    search: z.string().optional().catch(undefined),
    guestUserId: z.uuid().optional().catch(undefined),
    // Deep links saved with `?accommodationId=` are accepted and ignored: the
    // API does not filter the inbox by accommodation yet (F7, bandeja).
    accommodationId: z.string().optional().catch(undefined)
});

/**
 * Reads the route search, translating legacy saved URLs. Old addresses carry
 * the conversation status under `?status=`, a key the admin search schema
 * reserves for the lifecycle filter, and the guest email under `?guestEmail=`,
 * a full-address field that answered 400 until the address was complete; they
 * map to `conversationStatus` and `search` on read so the saved links keep
 * working. The search text is capped to the API's 200-character limit so an
 * overlong saved link filters instead of answering 400 (HOS-3951).
 */
const validateSearch = (
    search: Record<string, unknown> & SearchSchemaInput
): z.infer<typeof searchSchema> => {
    const parsed = searchSchema.parse(search);
    if (!parsed.conversationStatus && typeof search.status === 'string') {
        const legacy = conversationStatusSchema.safeParse(search.status);
        if (legacy.success) {
            parsed.conversationStatus = legacy.data;
        }
    }
    if (!parsed.search && typeof search.guestEmail === 'string') {
        const legacy = search.guestEmail.trim();
        if (legacy !== '') {
            parsed.search = legacy.slice(0, SEARCH_MAX_LENGTH);
        }
    }
    if (parsed.search) {
        parsed.search = parsed.search.slice(0, SEARCH_MAX_LENGTH);
    }
    return parsed;
};

export const Route = createFileRoute('/_authed/pendientes/consultas/')({
    validateSearch,
    beforeLoad: ({ context }) => {
        // TYPE-WORKAROUND: TanStack Router context type can't infer dynamically-loaded auth fields populated in the parent beforeLoad; cast restores the AuthState shape set there.
        const authState = context as unknown as AuthState;

        const hasViewPermission =
            authState.permissions?.includes(PermissionEnum.CONVERSATION_VIEW_OWN) ||
            authState.permissions?.includes(PermissionEnum.CONVERSATION_VIEW_ALL);

        if (!hasViewPermission) {
            throw redirect({ to: '/auth/forbidden' });
        }
    },
    component: ConversationsIndexPage
});

/** Wait after the last keystroke before the guest search goes to the API. */
const SEARCH_DEBOUNCE_MS = 300;

/**
 * Raw URL keys `validateSearch` translates on read (legacy saved links).
 * TanStack hands navigate's search updater the raw params of the current
 * address, so a `...prev` spread carries them into the next one: Limpiar
 * could never remove them because every read translated them back. They are
 * dropped on every navigation (HOS-3951 review round 3, I3).
 */
const LEGACY_SEARCH_KEYS: ReadonlySet<string> = new Set(['status', 'guestEmail']);

/**
 * Returns a copy of the search without the legacy raw keys. The generic keeps
 * the caller's search type so the result stays assignable to the route's
 * search; the cast only restores what the filter loop erased.
 */
function withoutLegacySearchKeys<T extends Record<string, unknown>>(search: T): T {
    const next = { ...search };
    for (const key of LEGACY_SEARCH_KEYS) {
        delete next[key];
    }
    return next as T;
}

/**
 * Conversations inbox page component.
 */
function ConversationsIndexPage() {
    const { t } = useTranslations();
    const search = Route.useSearch();
    const navigate = Route.useNavigate();

    // The guest search text is typed locally and only committed to the URL
    // after a 300 ms pause: the API schema would answer 400 to a half-typed
    // email, and a request per keystroke is an answer nobody reads (HOS-3951).
    const [searchDraft, setSearchDraft] = useState(search.search ?? '');

    // The last search value this field confirmed into the URL. When the URL
    // later brings that same value back, it is only echoing the field's own
    // commit — syncing it into the field would clobber the text typed while
    // the (delayed) navigation was in flight (HOS-3951 review round 3, I2).
    const lastCommittedRef = useRef<string | null>(null);

    // Field → URL: commit the draft after the pause, but only while the URL is
    // behind it. The effect re-runs on every URL change, so an external
    // navigation (menu, back) cancels the pending commit instead of re-writing
    // its stale draft — EntityListPage's debounce shape (HOS-3951).
    useEffect(() => {
        const timer = setTimeout(() => {
            if (searchDraft === (search.search ?? '')) {
                return;
            }
            lastCommittedRef.current = searchDraft;
            navigate({
                search: (prev: z.infer<typeof searchSchema>) => ({
                    ...withoutLegacySearchKeys(prev),
                    search: searchDraft === '' ? undefined : searchDraft,
                    page: 1
                })
            });
        }, SEARCH_DEBOUNCE_MS);
        return () => clearTimeout(timer);
    }, [searchDraft, search.search, navigate]);

    // URL → field: follow the address whenever it changes, so back navigation
    // and the clear button leave no ghost text in the input (HOS-3951) — but
    // skip the echo of the field's own commit (see lastCommittedRef, I2).
    useEffect(() => {
        const urlValue = search.search ?? '';
        if (urlValue === lastCommittedRef.current) {
            return;
        }
        setSearchDraft(urlValue);
        lastCommittedRef.current = urlValue;
    }, [search.search]);

    const filters: ConversationListFilters = {
        page: search.page,
        pageSize: search.pageSize,
        conversationStatus: search.conversationStatus,
        search: search.search,
        guestUserId: search.guestUserId
    };

    const { data, isLoading, error, refetch } = useConversations(filters);

    const items = data?.items ?? [];
    const total = data?.pagination.total ?? 0;

    const handlePageChange = (page: number) => {
        navigate({
            search: (prev: z.infer<typeof searchSchema>) => ({
                ...withoutLegacySearchKeys(prev),
                page
            })
        });
    };

    const handleStatusChange = (value: string) => {
        navigate({
            search: (prev: z.infer<typeof searchSchema>) => ({
                ...withoutLegacySearchKeys(prev),
                conversationStatus: value === '__all__' ? undefined : (value as ConversationStatus),
                page: 1
            })
        });
    };

    const handleSearchDraftChange = (e: React.ChangeEvent<HTMLInputElement>) => {
        setSearchDraft(e.target.value);
    };

    const handleClearFilters = () => {
        setSearchDraft('');
        navigate({
            search: (prev: z.infer<typeof searchSchema>) => ({
                ...withoutLegacySearchKeys(prev),
                conversationStatus: undefined,
                search: undefined,
                guestUserId: undefined,
                page: 1
            })
        });
    };

    const handleRemoveGuest = () => {
        navigate({
            search: (prev: z.infer<typeof searchSchema>) => ({
                ...withoutLegacySearchKeys(prev),
                guestUserId: undefined,
                page: 1
            })
        });
    };

    const hasActiveFilters = Boolean(
        search.conversationStatus || search.search || search.guestUserId
    );

    return (
        <div className="flex flex-col gap-6">
            {/* Page header */}
            <div className="flex items-center justify-between">
                <h1 className="font-bold text-2xl tracking-tight">
                    {t('conversations.inbox.ownerInboxTitle')}
                </h1>
            </div>

            {/* Filter bar */}
            <div className="flex flex-wrap items-end gap-3">
                {/* Status filter */}
                <div className="flex flex-col gap-1">
                    <label
                        htmlFor="conversations-filter-status"
                        className="font-medium text-muted-foreground text-xs"
                    >
                        {t('conversations.filters.status')}
                    </label>
                    <Select
                        value={search.conversationStatus ?? '__all__'}
                        onValueChange={handleStatusChange}
                    >
                        <SelectTrigger
                            id="conversations-filter-status"
                            className="w-[180px]"
                        >
                            <SelectValue />
                        </SelectTrigger>
                        <SelectContent>
                            <SelectItem value="__all__">
                                {t('conversations.filters.all')}
                            </SelectItem>
                            <SelectItem value="PENDING_OWNER">
                                {t('conversations.status.pendingOwner')}
                            </SelectItem>
                            <SelectItem value="PENDING_GUEST">
                                {t('conversations.status.pendingGuest')}
                            </SelectItem>
                            <SelectItem value="OPEN">{t('conversations.status.open')}</SelectItem>
                            <SelectItem value="CLOSED">
                                {t('conversations.status.closed')}
                            </SelectItem>
                            <SelectItem value="BLOCKED">
                                {t('conversations.status.blocked')}
                            </SelectItem>
                            <SelectItem value="PENDING_VERIFICATION">
                                {t('conversations.status.pendingVerification')}
                            </SelectItem>
                        </SelectContent>
                    </Select>
                </div>

                {/* Guest search filter (email or name) */}
                <div className="flex flex-col gap-1">
                    <label
                        htmlFor="conversations-filter-guest-search"
                        className="font-medium text-muted-foreground text-xs"
                    >
                        {t('conversations.filters.guestEmail')}
                    </label>
                    <Input
                        id="conversations-filter-guest-search"
                        type="search"
                        placeholder={t('conversations.filters.guestEmailPlaceholder')}
                        value={searchDraft}
                        onChange={handleSearchDraftChange}
                        maxLength={SEARCH_MAX_LENGTH}
                        className="w-[220px]"
                    />
                </div>

                {search.guestUserId && <PersonFilterChip onRemove={handleRemoveGuest} />}

                {/* Clear filters */}
                {hasActiveFilters && (
                    <Button
                        variant="ghost"
                        size="sm"
                        onClick={handleClearFilters}
                    >
                        {t('conversations.filters.clear')}
                    </Button>
                )}
            </div>

            {/* Inbox table */}
            <InboxList
                items={items}
                total={total}
                page={search.page}
                pageSize={search.pageSize}
                onPageChange={handlePageChange}
                isLoading={isLoading}
                error={error ?? undefined}
                onRetry={() => void refetch()}
            />
        </div>
    );
}
