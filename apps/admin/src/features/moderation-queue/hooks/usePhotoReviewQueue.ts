import {
    type AdminPendingListingPhoto,
    AdminPendingListingPhotoSchema,
    ListingPhotoModerationResultSchema,
    ListingPhotoVerticalSchema
} from '@repo/schemas';
import { useQuery } from '@tanstack/react-query';
import { z } from 'zod';
import { useTranslations } from '@/hooks/use-translations';
import { fetchApi, paginatedSchema } from '@/lib/api/client';
import type { ModerationDecisionInput } from '../types';
import { keepPreviousPage } from '../utils/keep-previous-page';
import { useModerationDecision } from './useModerationDecision';

/** Search parameters for the pending photo queue. */
export const photoQueueSearch = z.object({
    vertical: ListingPhotoVerticalSchema.optional().catch(undefined),
    page: z.number().int().positive().catch(1)
});

const listSchema = paginatedSchema(AdminPendingListingPhotoSchema);

/** Reads pending photos in API order and submits decisions against pending rows. */
export function usePhotoReviewQueue({ vertical, page }: z.infer<typeof photoQueueSearch>) {
    const { t } = useTranslations();
    const queryKey = ['photo-review-queue', vertical] as const;
    const query = useQuery({
        queryKey: [...queryKey, page],
        placeholderData: keepPreviousPage({ queryKey }),
        queryFn: async ({ signal }) => {
            const params = new URLSearchParams();
            params.set('page', String(page));
            if (vertical) params.set('vertical', vertical);
            const { data } = await fetchApi({
                path: `/api/v1/admin/listing-photos/review?${params}`,
                schema: listSchema,
                signal
            });
            return data;
        }
    });
    const decisions = useModerationDecision({
        queryKey: ['photo-review-queue'],
        refusalMessage: (reason) =>
            reason === 'MEDIA_UPLOADER_CANNOT_APPROVE'
                ? t('admin-pages.photoQueue.uploaderCannotApprove')
                : undefined,
        mutationFn: ({
            item,
            decision,
            reason
        }: ModerationDecisionInput<AdminPendingListingPhoto>) =>
            fetchApi({
                path: `/api/v1/admin/listing-photos/${item.vertical}/${item.id}/moderation`,
                method: 'PATCH',
                body: { decision, rejectionReason: reason },
                schema: ListingPhotoModerationResultSchema
            })
    });
    return { query, decisions };
}
