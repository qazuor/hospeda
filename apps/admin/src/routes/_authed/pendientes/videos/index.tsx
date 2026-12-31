import { PermissionEnum } from '@repo/schemas';
import { createFileRoute } from '@tanstack/react-router';
import { useState } from 'react';
import { ModerationQueue } from '@/features/moderation-queue';
import { VideoReviewCard } from '@/features/moderation-queue/components/VideoReviewCard';
import {
    useVideoReviewQueue,
    videoQueueSearch
} from '@/features/moderation-queue/hooks/useVideoReviewQueue';
import { useTranslations } from '@/hooks/use-translations';
import { requireAdminPermission } from '@/lib/admin-api-access';

/** Pending hosted videos, grouped by listing vertical. */
export const Route = createFileRoute('/_authed/pendientes/videos/')({
    validateSearch: (search) => videoQueueSearch.parse(search),
    beforeLoad: ({ context }) => requireAdminPermission(context, PermissionEnum.LISTING_MODERATE),
    component: VideoQueuePage
});

function VideoQueuePage() {
    const { t } = useTranslations();
    const search = Route.useSearch();
    const navigate = Route.useNavigate();
    const vertical = search.vertical ?? 'accommodation';
    const page = search.page ?? 1;
    return (
        <main className="space-y-4 p-4">
            <h1 className="font-semibold text-xl">{t('admin-pages.videoQueue.title')}</h1>
            <label className="flex items-center gap-2">
                {t('admin-pages.videoQueue.vertical')}
                <select
                    className="rounded-md border bg-background px-3 py-1.5 text-sm"
                    value={vertical}
                    onChange={(event) => {
                        const next = videoQueueSearch.parse({
                            vertical: event.currentTarget.value
                        });
                        void navigate({ search: next });
                    }}
                >
                    <option value="all">{t('admin-pages.videoQueue.all')}</option>
                    <option value="accommodation">
                        {t('admin-pages.videoQueue.accommodation')}
                    </option>
                    <option value="venue">{t('admin-pages.videoQueue.venue')}</option>
                    <option value="experience">{t('admin-pages.videoQueue.experience')}</option>
                </select>
            </label>
            {vertical === 'all' ? (
                (['accommodation', 'venue', 'experience'] as const).map((kind) => (
                    <VideoQueueGroup
                        key={kind}
                        vertical={kind}
                    />
                ))
            ) : (
                <VideoQueueList
                    vertical={vertical}
                    page={page}
                    onPageChange={(next) => void navigate({ search: { vertical, page: next } })}
                />
            )}
        </main>
    );
}

type VideoVertical = Parameters<typeof useVideoReviewQueue>[0]['vertical'];

function VideoQueueGroup({ vertical }: { readonly vertical: VideoVertical }) {
    const { t } = useTranslations();
    const [page, setPage] = useState(1);
    return (
        <section
            aria-label={t(`admin-pages.videoQueue.${vertical}`)}
            className="space-y-2"
        >
            <h2 className="font-semibold">{t(`admin-pages.videoQueue.${vertical}`)}</h2>
            <VideoQueueList
                vertical={vertical}
                page={page}
                onPageChange={setPage}
            />
        </section>
    );
}

function VideoQueueList({
    vertical,
    page,
    onPageChange
}: {
    readonly vertical: VideoVertical;
    readonly page: number;
    readonly onPageChange: (page: number) => void;
}) {
    const { t, tPlural } = useTranslations();
    const { query, decisions } = useVideoReviewQueue({ vertical, page });
    const total = query.data?.pagination.total ?? 0;
    return (
        <ModerationQueue
            key={vertical}
            {...decisions}
            items={query.data?.items ?? []}
            total={total}
            page={page}
            pageSize={query.data?.pagination.pageSize ?? 20}
            status={query.isError ? 'error' : query.isPending ? 'loading' : 'ready'}
            isPageLoading={query.isPlaceholderData}
            texts={{
                heading: tPlural('admin-pages.videoQueue.count', total),
                empty: t('admin-pages.videoQueue.empty'),
                approved: t('admin-pages.videoQueue.approved'),
                rejected: t('admin-pages.videoQueue.rejected'),
                rejectTitle: (item) => t('admin-pages.videoQueue.rejectTitle', { item })
            }}
            getItemLabel={(item) => item.listing.name}
            renderItem={(item) => <VideoReviewCard item={item} />}
            onPageChange={onPageChange}
            onRetry={() => void query.refetch()}
        />
    );
}
