import type { PermissionEnum } from '@repo/schemas';
import { createFileRoute, redirect } from '@tanstack/react-router';
import { ModerationQueue } from '@/features/moderation-queue';
import { ReviewQueueCard } from '@/features/moderation-queue/components/ReviewQueueCard';
import {
    reviewQueueSearch,
    reviewTypes,
    useReviewQueue
} from '@/features/moderation-queue/hooks/useReviewQueue';
import { useTranslations } from '@/hooks/use-translations';
import { requireAdminPermission } from '@/lib/admin-api-access';

const reviewKinds = reviewQueueSearch.shape.tipo.unwrap().options;

/** Review queue restricted to the review types the operator can read. */
export const Route = createFileRoute('/_authed/pendientes/resenas/')({
    validateSearch: (search) => reviewQueueSearch.parse(search),
    beforeLoad: ({ context, search }) => {
        const permissions =
            (context as { readonly permissions?: readonly PermissionEnum[] }).permissions ?? [];
        const requested = reviewTypes[search.tipo];
        const tipo = reviewKinds.find((kind) => permissions.includes(reviewTypes[kind].view));
        const allowedType = permissions.includes(requested.view)
            ? search.tipo
            : (tipo ?? search.tipo);
        switch (allowedType) {
            case 'destinos':
                requireAdminPermission(context, PermissionEnum.DESTINATION_REVIEW_VIEW);
                break;
            case 'alojamientos':
                requireAdminPermission(context, PermissionEnum.ACCOMMODATION_REVIEW_VIEW);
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
    const { t, tPlural } = useTranslations();
    const search = Route.useSearch();
    const navigate = Route.useNavigate();
    const { reviewPermissions } = Route.useRouteContext();
    const { tipo, estado, page } = search;
    const config = reviewTypes[tipo];
    const { query, decisions } = useReviewQueue({
        search,
        enabled: reviewPermissions.includes(config.view)
    });
    const total = query.data?.pagination.total ?? 0;
    return (
        <main className="space-y-4 p-4">
            <h1 className="font-semibold text-xl">{t('admin-pages.reviewQueue.title')}</h1>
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
                    {reviewKinds
                        .filter((type) => reviewPermissions.includes(reviewTypes[type].view))
                        .map((type) => (
                            <option
                                key={type}
                                value={type}
                            >
                                {t(`admin-pages.reviewQueue.${type}`)}
                            </option>
                        ))}
                </select>
            </label>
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
                        void navigate({ search: next });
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
                canDecide={reviewPermissions.includes(config.moderate)}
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
                renderItem={(item) => (
                    <ReviewQueueCard
                        item={item}
                        canOpenTarget={reviewPermissions.includes(config.targetView)}
                    />
                )}
                onPageChange={(next) => void navigate({ search: { ...search, page: next } })}
                onRetry={() => void query.refetch()}
            />
        </main>
    );
}
