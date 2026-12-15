import type {
    ExperienceReviewReplyModel,
    ListingAdminReplyRow,
    VenueReviewReplyModel
} from '@repo/db';
import {
    ExperienceReviewReplyModel as ExperienceReplyModel,
    VenueReviewReplyModel as VenueReplyModel
} from '@repo/db';
import type { ListingReviewReply } from '@repo/schemas';
import {
    ListingReviewReplyAdminListQuerySchema,
    PermissionEnum,
    ServiceErrorCode
} from '@repo/schemas';
import { BaseService } from '../../base/base.service';
import type { Actor, ServiceConfig, ServiceContext, ServiceOutput } from '../../types';
import { ServiceError } from '../../types';
import { hasPermission } from '../../utils/permission';

/**
 * Admin read side of owner replies to venue and experience reviews (HOS-2707).
 *
 * Deliberately separate from the write-path services: this one only feeds the
 * moderation queue. Every read requires the vertical's review-moderate
 * permission, and the queue never hides a reply by state (a moderator needs to
 * see APPROVED ones to take them down too). Mirror of
 * `AccommodationReviewReplyAdminService`.
 */
abstract class ListingReviewReplyAdminService extends BaseService {
    protected constructor(
        config: ServiceConfig,
        entityName: string,
        private readonly model: VenueReviewReplyModel | ExperienceReviewReplyModel,
        private readonly permission: PermissionEnum
    ) {
        super(config, entityName);
    }

    /**
     * Lists live owner replies for moderation, newest first.
     *
     * @param input.page - 1-based page.
     * @param input.pageSize - Page size.
     * @param input.listingId - Narrow to one listing.
     * @param input.moderationState - Keep only one moderation state.
     * @param input.actor - Must hold the vertical's review-moderate permission.
     */
    public async listForModeration(
        input: {
            readonly page?: number;
            readonly pageSize?: number;
            readonly listingId?: string;
            readonly moderationState?: ListingReviewReply['moderationState'];
            readonly actor: Actor;
        },
        ctx?: ServiceContext
    ): Promise<ServiceOutput<{ items: ListingAdminReplyRow[]; total: number }>> {
        return this.runWithLoggingAndValidation({
            methodName: 'listForModeration',
            input,
            schema: ListingReviewReplyAdminListQuerySchema,
            ctx,
            execute: async (validated, actor) => {
                if (!hasPermission(actor, this.permission)) {
                    throw new ServiceError(
                        ServiceErrorCode.FORBIDDEN,
                        `Permission denied: ${this.permission} required`
                    );
                }
                return this.model.findAdminList(
                    {
                        listingId: validated.listingId,
                        moderationState: validated.moderationState,
                        page: validated.page,
                        pageSize: validated.pageSize
                    },
                    ctx?.tx
                );
            }
        });
    }
}

/** Admin moderation queue of owner replies to venue reviews. */
export class VenueReviewReplyAdminService extends ListingReviewReplyAdminService {
    static readonly ENTITY_NAME = 'venueReviewReplyAdmin';

    constructor(config: ServiceConfig, models?: { readonly model?: VenueReviewReplyModel }) {
        super(
            config,
            VenueReviewReplyAdminService.ENTITY_NAME,
            models?.model ?? new VenueReplyModel(),
            PermissionEnum.VENUE_MODERATE_REVIEW
        );
    }
}

/** Admin moderation queue of owner replies to experience reviews. */
export class ExperienceReviewReplyAdminService extends ListingReviewReplyAdminService {
    static readonly ENTITY_NAME = 'experienceReviewReplyAdmin';

    constructor(config: ServiceConfig, models?: { readonly model?: ExperienceReviewReplyModel }) {
        super(
            config,
            ExperienceReviewReplyAdminService.ENTITY_NAME,
            models?.model ?? new ExperienceReplyModel(),
            PermissionEnum.EXPERIENCE_MODERATE_REVIEW
        );
    }
}
