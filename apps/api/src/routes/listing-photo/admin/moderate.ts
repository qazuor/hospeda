import { decideListingPhoto } from '@repo/db';
import {
    ListingPhotoModerationBodySchema,
    ListingPhotoModerationParamsSchema,
    ListingPhotoModerationResultSchema,
    MODERATION_ALREADY_RESOLVED_REASON,
    PermissionEnum,
    ServiceErrorCode
} from '@repo/schemas';
import { setAuditChangedFields } from '../../../middlewares/admin-mutation-audit';
import { getActorFromContext } from '../../../utils/actor';
import { getClock } from '../../../utils/clock';
import { getListingPublicationPorts } from '../../../utils/listing-publication/ports';
import { createErrorResponse } from '../../../utils/response-helpers';
import { createAdminRoute } from '../../../utils/route-factory';

const audit = {
    targetParam: 'mediaId',
    effectiveFields: ['moderationState', 'reviewedById', 'reviewedAt', 'rejectionReason']
} as const;

/** Decides a pending photo and invalidates the owning listing. */
export const adminModerateListingPhotoRoute = createAdminRoute({
    method: 'patch',
    path: '/{vertical}/{mediaId}/moderation',
    summary: 'Moderate a pending listing photo',
    description: 'Approves or rejects a pending photo once, then revalidates its listing.',
    tags: ['Listing photos'],
    requiredPermissions: [PermissionEnum.LISTING_MODERATE],
    requestParams: ListingPhotoModerationParamsSchema.shape,
    requestBody: ListingPhotoModerationBodySchema,
    responseSchema: ListingPhotoModerationResultSchema,
    audit,
    handler: async (ctx, params, body) => {
        const { vertical, mediaId } = ListingPhotoModerationParamsSchema.parse(params);
        const { decision, rejectionReason } = ListingPhotoModerationBodySchema.parse(body);
        const outcome = await decideListingPhoto({
            vertical,
            mediaId,
            decision,
            rejectionReason: rejectionReason ?? null,
            reviewerId: getActorFromContext(ctx).id,
            reviewedAt: getClock().clock.now(),
            allowSelfApproval: false
        });
        if (outcome.kind === 'missing')
            return createErrorResponse(
                { code: ServiceErrorCode.NOT_FOUND, message: 'Photo not found' },
                ctx,
                404
            );
        if (outcome.kind === 'conflict')
            return createErrorResponse(
                {
                    code: ServiceErrorCode.ALREADY_EXISTS,
                    message: 'Moderation already resolved',
                    reason: MODERATION_ALREADY_RESOLVED_REASON,
                    details: { currentState: outcome.currentState }
                },
                ctx,
                409
            );
        if (outcome.kind === 'selfApproval')
            return createErrorResponse(
                {
                    code: ServiceErrorCode.FORBIDDEN,
                    message: 'Photo uploader cannot approve it',
                    reason: 'MEDIA_UPLOADER_CANNOT_APPROVE'
                },
                ctx,
                403
            );
        setAuditChangedFields(
            ctx,
            decision === 'REJECTED'
                ? audit.effectiveFields
                : audit.effectiveFields.filter((field) => field !== 'rejectionReason')
        );
        await getListingPublicationPorts().afterCommit.revalidate({
            vertical,
            listingIds: [outcome.row.listingId]
        });
        return { ...outcome.row, reviewedAt: outcome.row.reviewedAt.toISOString() };
    }
});
