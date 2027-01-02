import { PermissionEnum } from '@repo/schemas';
import { createFileRoute, redirect } from '@tanstack/react-router';
import { ModerationQueue } from '@/features/moderation-queue';
import { ReviewQueueCard } from '@/features/moderation-queue/components/ReviewQueueCard';
import {
    AccommodationRepliesQueue,
    ListingRepliesQueue
} from '@/features/moderation-queue/components/ReviewRepliesQueue';
import {
    reviewQueueSearch,
    reviewTypes,
    useReviewQueue
} from '@/features/moderation-queue/hooks/useReviewQueue';
import { useTranslations } from '@/hooks/use-translations';
import { requireAdminPermission } from '@/lib/admin-api-access';

const reviewKinds = reviewQueueSearch.shape.tipo.unwrap().options;
type ReviewSearch = ReturnType<typeof reviewQueueSearch.parse>;

function allowedKinds({
    permissions,
    replies
}: {
    readonly permissions: readonly PermissionEnum[];
    readonly replies: boolean;
}) {
    return reviewKinds.filter((type) =>
        replies
            ? type !== 'destinos' && permissions.includes(reviewTypes[type].moderate)
            : permissions.includes(reviewTypes[type].view)
    );
}

/** Review queue restricted to the review types the operator can read. */
export const Route = createFileRoute('/_authed/pendientes/resenas/')({
    validateSearch: (search) => reviewQueueSearch.parse(search),
    beforeLoad: ({ context, search }) => {
        const permissions =
            (context as { readonly permissions?: readonly PermissionEnum[] }).permissions ?? [];
        const replies = search.vista === 'respuestas';
        const kinds = allowedKinds({ permissions, replies });
        const allowedType = kinds.includes(search.tipo) ? search.tipo : (kinds[0] ?? search.tipo);
        switch (allowedType) {
            case 'destinos':
                if (replies)
                    requireAdminPermission(context, PermissionEnum.ACCOMMODATION_REVIEW_MODERATE);
                else requireAdminPermission(context, PermissionEnum.DESTINATION_REVIEW_VIEW);
                break;
            case 'alojamientos':
                if (replies)
                    requireAdminPermission(context, PermissionEnum.ACCOMMODATION_REVIEW_MODERATE);
                else requireAdminPermission(context, PermissionEnum.ACCOMMODATION_REVIEW_VIEW);
                break;
            case 'locales':
                requireAdminPermission(context, PermissionEnum.VENUE_MODERATE_REVIEW);
                break;
            case 'experiencias':
                requireAdminPermission(context, PermissionEnum.EXPERIENCE_MODERATE_REVIEW);
                break;
        }
        if (allowedType !== search.tipo) {
            throw redirect({
                to: '/pendientes/resenas',
                search: { ...search, tipo: allowedType, page: 1 },
                replace: true
            });
        }
        return { reviewPermissions: permissions };
    },
    component: ReviewQueuePage
});

function ReviewQueuePage() {
    const { t } = useTranslations();
    const search = Route.useSearch();
    const navigate = Route.useNavigate();
    const { reviewPermissions } = Route.useRouteContext();
    const { tipo, page } = search;
    const replies = search.vista === 'respuestas';
    const kinds = allowedKinds({ permissions: reviewPermissions, replies });
    const replyKinds = allowedKinds({ permissions: reviewPermissions, replies: true });
    const canReadReviews =
        allowedKinds({ permissions: reviewPermissions, replies: false }).length > 0;
    const onPageChange = (next: number) => void navigate({ search: { ...search, page: next } });
    return (
        <main className="space-y-4 p-4">
            <h1 className="font-semibold text-xl">{t('admin-pages.reviewQueue.title')}</h1>
            {replyKinds.length > 0 && canReadReviews && (
                <label className="flex items-center gap-2">
                    {t('admin-pages.reviewQueue.view')}
                    <select
                        className="rounded-md border bg-background px-3 py-1.5 text-sm"
                        value={replies ? 'respuestas' : 'resenas'}
                        onChange={(event) => {
                            const nextReplies = event.currentTarget.value === 'respuestas';
                            const nextKinds = allowedKinds({
                                permissions: reviewPermissions,
                                replies: nextReplies
                            });
                            void navigate({
                                search: reviewQueueSearch.parse({
                                    vista: nextReplies ? 'respuestas' : undefined,
                                    tipo: nextKinds.includes(tipo) ? tipo : nextKinds[0]
                                })
                            });
                        }}
                    >
                        <option value="resenas">{t('admin-pages.reviewQueue.reviews')}</option>
                        <option value="respuestas">{t('admin-pages.reviewQueue.replies')}</option>
                    </select>
                </label>
            )}
            <label className="flex items-center gap-2">
                {t('admin-pages.reviewQueue.type')}
                <select
                    className="rounded-md border bg-background px-3 py-1.5 text-sm"
                    value={tipo}
                    onChange={(event) => {
                        const next = reviewQueueSearch.parse({
                            ...search,
                            tipo: event.currentTarget.value,
                            page: 1
                        });
                        void navigate({ search: next });
                    }}
                >
                    {kinds.map((type) => (
                        <option
                            key={type}
                            value={type}
                        >
                            {t(`admin-pages.reviewQueue.${type}`)}
                        </option>
                    ))}
                </select>
            </label>
            {replies ? (
                kinds.includes(tipo) &&
                tipo !== 'destinos' &&
                (tipo === 'alojamientos' ? (
                    <AccommodationRepliesQueue
                        canOpenTarget={reviewPermissions.includes(reviewTypes[tipo].targetView)}
                        page={page}
                        onPageChange={onPageChange}
                    />
                ) : (
                    <ListingRepliesQueue
                        key={tipo}
                        canOpenTarget={reviewPermissions.includes(reviewTypes[tipo].targetView)}
                        vertical={tipo === 'locales' ? 'venue' : 'experience'}
                        page={page}
                        onPageChange={onPageChange}
                    />
                ))
            ) : (
                <Reviews
                    search={search}
                    permissions={reviewPermissions}
                    onPageChange={onPageChange}
                    onSearchChange={(next) => void navigate({ search: next })}
                />
            )}
        </main>
    );
}

function Reviews({
    search,
    permissions,
    onPageChange,
    onSearchChange
}: {
    readonly search: ReviewSearch;
    readonly permissions: readonly PermissionEnum[];
    readonly onPageChange: (page: number) => void;
    readonly onSearchChange: (search: ReviewSearch) => void;
}) {
    const { t, tPlural } = useTranslations();
    const { tipo, estado, page } = search;
    const config = reviewTypes[tipo];
    const { query, decisions } = useReviewQueue({
        search,
        enabled: permissions.includes(config.view)
    });
    const total = query.data?.pagination.total ?? 0;
    return (
        <>
            <label className="flex items-center gap-2">
                {t('admin-pages.reviewQueue.state')}
                <select
                    className="rounded-md border bg-background px-3 py-1.5 text-sm"
                    value={estado}
                    onChange={(event) => {
                        const next = reviewQueueSearch.parse({
                            ...search,
                            estado: event.currentTarget.value,
                            page: 1
                        });
                        onSearchChange(next);
                    }}
                >
                    {(['PENDING', 'APPROVED', 'REJECTED', 'todas'] as const).map((state) => (
                        <option
                            key={state}
                            value={state}
                        >
                            {t(`admin-pages.reviewQueue.${state}`)}
                        </option>
                    ))}
                </select>
            </label>
            <ModerationQueue
                key={`${tipo}:${estado}:${search[config.filter] ?? ''}`}
                {...decisions}
                canDecide={permissions.includes(config.moderate)}
                canApproveItem={(item) => item.moderationState !== 'APPROVED'}
                canRejectItem={(item) => item.moderationState !== 'REJECTED'}
                items={query.data?.items ?? []}
                total={total}
                page={page}
                pageSize={query.data?.pagination.pageSize ?? 20}
                status={query.isError ? 'error' : query.isPending ? 'loading' : 'ready'}
                isPageLoading={query.isPlaceholderData}
                texts={{
                    heading: tPlural('admin-pages.reviewQueue.count', total),
                    empty: t('admin-pages.reviewQueue.empty'),
                    approved: t('admin-pages.reviewQueue.approved'),
                    rejected: t('admin-pages.reviewQueue.rejected'),
                    rejectTitle: (item) => t('admin-pages.reviewQueue.rejectTitle', { item })
                }}
                getItemLabel={(item) =>
                    item.title ?? item.target.label ?? t('admin-pages.reviewQueue.target')
                }
                getRejectSubject={(item) =>
                    [item.title, item.target.label].filter(Boolean).join(' · ') ||
                    t('admin-pages.reviewQueue.target')
                }
                renderItem={(item) => (
                    <ReviewQueueCard
                        item={item}
                        canOpenTarget={permissions.includes(config.targetView)}
                    />
                )}
                onPageChange={onPageChange}
                onRetry={() => void query.refetch()}
            />
        </>
    );
}
