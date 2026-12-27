import type { ContentModerationTerm } from '@repo/schemas';
import { createEntityHooks } from '@/lib/factories/createEntityHooks';

/**
 * Entity hooks for moderation terms CRUD operations.
 */
export const {
    useList: useModerationTermsList,
    useDetail: useModerationTermDetail,
    useCreate: useCreateModerationTerm,
    useUpdate: useUpdateModerationTerm,
    useDelete: useDeleteModerationTerm,
    useRestore: useRestoreModerationTerm
} = createEntityHooks<ContentModerationTerm>({
    entityName: 'moderation-terms',
    apiEndpoint: '/api/v1/admin/content-moderation/terms'
});
