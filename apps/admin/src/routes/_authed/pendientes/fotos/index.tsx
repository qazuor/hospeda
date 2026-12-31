import { ListingPhotoVerticalSchema, PermissionEnum, VerticalEnum } from '@repo/schemas';
import { createFileRoute } from '@tanstack/react-router';
import { Button } from '@/components/ui/button';
import { ModerationQueue } from '@/features/moderation-queue';
import { PhotoReviewCard } from '@/features/moderation-queue/components/PhotoReviewCard';
import {
    photoQueueSearch,
    usePhotoReviewQueue
} from '@/features/moderation-queue/hooks/usePhotoReviewQueue';
import { useAuthContext } from '@/hooks/use-auth-context';
import { useTranslations } from '@/hooks/use-translations';
import { requireAdminPermission } from '@/lib/admin-api-access';

/** Pending photos from accommodations, venues and experiences. */
export const Route = createFileRoute('/_authed/pendientes/fotos/')({
    validateSearch: (search) => photoQueueSearch.parse(search),
    beforeLoad: ({ context }) => requireAdminPermission(context, PermissionEnum.LISTING_MODERATE),
    component: PhotoQueuePage
});

function PhotoQueuePage() {
    const { t, tPlural } = useTranslations();
    const { user } = useAuthContext();
    const { vertical, page } = Route.useSearch();
    const navigate = Route.useNavigate();
    const { query, decisions } = usePhotoReviewQueue({ vertical, page });
    const total = query.data?.pagination.total ?? 0;
    const labels = {
        [VerticalEnum.ACCOMMODATION]: t('admin-pages.videoQueue.accommodation'),
        [VerticalEnum.VENUE]: t('admin-pages.videoQueue.venue'),
        [VerticalEnum.EXPERIENCE]: t('admin-pages.videoQueue.experience')
    };
    return (
        <main className="space-y-4 p-4">
            <h1 className="font-semibold text-xl">{t('admin-pages.photoQueue.title')}</h1>
            <label className="flex items-center gap-2">
                {t('admin-pages.videoQueue.vertical')}
                <select
                    className="rounded-md border bg-background px-3 py-1.5 text-sm"
                    value={vertical ?? ''}
                    onChange={(event) =>
                        void navigate({
                            search: photoQueueSearch.parse({ vertical: event.currentTarget.value })
                        })
                    }
                >
                    <option value="">{t('admin-pages.photoQueue.all')}</option>
                    {ListingPhotoVerticalSchema.options.map((value) => (
                        <option
                            key={value}
                            value={value}
                        >
                            {labels[value]}
                        </option>
                    ))}
                </select>
            </label>
            <ModerationQueue
                key={vertical ?? 'all'}
                {...decisions}
                items={query.data?.items ?? []}
                total={total}
                page={page}
                pageSize={query.data?.pagination.pageSize ?? 20}
                status={query.isError ? 'error' : query.isPending ? 'loading' : 'ready'}
                isPageLoading={query.isPlaceholderData}
                emptyAction={
                    vertical ? (
                        <Button
                            variant="outline"
                            onClick={() => void navigate({ search: { page: 1 } })}
                        >
                            {t('admin-pages.photoQueue.all')}
                        </Button>
                    ) : undefined
                }
                texts={{
                    heading: tPlural('admin-pages.photoQueue.count', total),
                    empty: vertical
                        ? t('admin-pages.photoQueue.emptyFiltered', {
                              vertical: labels[vertical].toLowerCase()
                          })
                        : t('admin-pages.photoQueue.empty'),
                    approved: t('admin-pages.photoQueue.approved'),
                    rejected: t('admin-pages.photoQueue.rejected'),
                    rejectTitle: (item) => t('admin-pages.photoQueue.rejectTitle', { item })
                }}
                getItemLabel={(item) => item.listing.name}
                approvalWarning={(item) =>
                    user && item.uploadedBy?.id === user.id
                        ? t('admin-pages.photoQueue.selfApprovalWarning')
                        : undefined
                }
                renderItem={(item) => <PhotoReviewCard item={item} />}
                onPageChange={(next) => void navigate({ search: { vertical, page: next } })}
                onRetry={() => void query.refetch()}
            />
        </main>
    );
}
