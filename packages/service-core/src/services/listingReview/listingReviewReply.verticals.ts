import {
    ExperienceModel,
    ExperienceReviewModel,
    ExperienceReviewReplyModel,
    VenueModel,
    VenueReviewModel,
    VenueReviewReplyModel
} from '@repo/db';
import { PermissionEnum, ServiceErrorCode } from '@repo/schemas';
import type { Actor, ServiceConfig } from '../../types';
import { ServiceError } from '../../types';
import { hasPermission } from '../../utils/permission';
import { ListingReviewReplyOwnerListService } from './listingReviewReply.owner-list';
import {
    toExperienceReviewRecord,
    toListingRecord,
    toVenueReviewRecord
} from './listingReviewReply.service';

/** Throws FORBIDDEN unless the actor holds the given moderate permission. */
function requirePermission(actor: Actor, permission: PermissionEnum): void {
    if (!actor) throw new ServiceError(ServiceErrorCode.FORBIDDEN, 'Forbidden: no actor');
    if (!hasPermission(actor, permission)) {
        throw new ServiceError(
            ServiceErrorCode.FORBIDDEN,
            `Permission denied: ${permission} required`
        );
    }
}

/** An owner's reply to a review of their venue (HOS-2707). */
export class VenueReviewReplyService extends ListingReviewReplyOwnerListService {
    static readonly ENTITY_NAME = 'venueReviewReply';

    constructor(
        config: ServiceConfig,
        models?: {
            readonly model?: VenueReviewReplyModel;
            readonly reviewModel?: VenueReviewModel;
            readonly venueModel?: VenueModel;
        }
    ) {
        const reviewModel = models?.reviewModel ?? new VenueReviewModel();
        const venueModel = models?.venueModel ?? new VenueModel();
        super(config, VenueReviewReplyService.ENTITY_NAME, {
            vertical: 'venue',
            model: models?.model ?? new VenueReviewReplyModel(),
            findReview: async ({ id, tx }) =>
                toVenueReviewRecord(await reviewModel.findById(id, tx)),
            findListing: async ({ id, tx }) => toListingRecord(await venueModel.findById(id, tx)),
            checkCanModerate: (actor) =>
                requirePermission(actor, PermissionEnum.VENUE_MODERATE_REVIEW)
        });
    }
}

/** An owner's reply to a review of their experience (HOS-2707). */
export class ExperienceReviewReplyService extends ListingReviewReplyOwnerListService {
    static readonly ENTITY_NAME = 'experienceReviewReply';

    constructor(
        config: ServiceConfig,
        models?: {
            readonly model?: ExperienceReviewReplyModel;
            readonly reviewModel?: ExperienceReviewModel;
            readonly experienceModel?: ExperienceModel;
        }
    ) {
        const reviewModel = models?.reviewModel ?? new ExperienceReviewModel();
        const experienceModel = models?.experienceModel ?? new ExperienceModel();
        super(config, ExperienceReviewReplyService.ENTITY_NAME, {
            vertical: 'experience',
            model: models?.model ?? new ExperienceReviewReplyModel(),
            findReview: async ({ id, tx }) =>
                toExperienceReviewRecord(await reviewModel.findById(id, tx)),
            findListing: async ({ id, tx }) =>
                toListingRecord(await experienceModel.findById(id, tx)),
            checkCanModerate: (actor) =>
                requirePermission(actor, PermissionEnum.EXPERIENCE_MODERATE_REVIEW)
        });
    }
}
