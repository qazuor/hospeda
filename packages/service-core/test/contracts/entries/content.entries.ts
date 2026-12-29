/**
 * CRUD contract entries: posts, comments, sponsorships and owner promotions (HOS-2861).
 */

import type {
    AccommodationModel,
    EntityCommentModel,
    EventModel,
    OwnerPromotionModel,
    PostMediaModel,
    PostModel,
    PostSponsorModel,
    PostSponsorshipModel,
    SponsorshipLevelModel,
    SponsorshipModel,
    SponsorshipPackageModel
} from '@repo/db';
import {
    EntityTypeEnum,
    LifecycleStatusEnum,
    ModerationStatusEnum,
    PermissionEnum,
    VisibilityEnum
} from '@repo/schemas';
import { vi } from 'vitest';
import { EntityCommentService } from '../../../src/services/entityComment/entityComment.service';
import { OwnerPromotionService } from '../../../src/services/owner-promotion/ownerPromotion.service';
import { PostService } from '../../../src/services/post/post.service';
import { PostSponsorService } from '../../../src/services/postSponsor/postSponsor.service';
import { PostSponsorshipService } from '../../../src/services/postSponsorship/postSponsorship.service';
import { SponsorshipService } from '../../../src/services/sponsorship/sponsorship.service';
import { SponsorshipLevelService } from '../../../src/services/sponsorship/sponsorshipLevel.service';
import { SponsorshipPackageService } from '../../../src/services/sponsorship/sponsorshipPackage.service';
import {
    createMockOwnerPromotion,
    createMockOwnerPromotionCreateInput
} from '../../factories/ownerPromotionFactory';
import { createMockPost, createMockPostCreateInput } from '../../factories/postFactory';
import {
    createMockPostSponsor,
    createMockPostSponsorCreateInput
} from '../../factories/postSponsorFactory';
import {
    createMockPostSponsorship,
    createMockPostSponsorshipCreateInput
} from '../../factories/postSponsorshipFactory';
import {
    createMockSponsorship,
    createMockSponsorshipCreateInput
} from '../../factories/sponsorshipFactory';
import {
    createMockSponsorshipLevel,
    createMockSponsorshipLevelCreateInput
} from '../../factories/sponsorshipLevelFactory';
import {
    createMockSponsorshipPackage,
    createMockSponsorshipPackageCreateInput
} from '../../factories/sponsorshipPackageFactory';
import { createLoggerMock, makePostMediaModelStub } from '../../utils/modelMockFactory';
import { asModel, type CrudContractInput } from '../crud-contract';
import { asEntity, makePlainActor } from './shared';

const logger = () => ({ logger: createLoggerMock() });

const COMMENT_POST_ID = '11111111-1111-4111-8111-111111111111';
const COMMENT_AUTHOR_ID = '33333333-3333-4333-8333-333333333333';

/** Contract entries for the content services. */
export const CONTENT_CRUD_ENTRIES: readonly CrudContractInput[] = [
    {
        name: 'PostService',
        makeService: ({ model }) =>
            new PostService(
                logger(),
                asModel<PostModel>(model),
                null,
                undefined,
                asModel<PostMediaModel>(makePostMediaModelStub())
            ),
        makeValidInput: () => createMockPostCreateInput(),
        makeEntity: () => {
            // `media` is composed from the post-media table on read (stubbed empty).
            const { media: _composedOnRead, ...row } = createMockPost({
                visibility: VisibilityEnum.PUBLIC
            });
            return row;
        },
        makeActor: makePlainActor,
        permissions: {
            create: [PermissionEnum.POST_CREATE],
            view: [],
            list: null,
            softDelete: [PermissionEnum.POST_DELETE],
            restore: [PermissionEnum.POST_RESTORE]
        },
        getByIdRelations: {
            author: true,
            relatedAccommodation: true,
            relatedDestination: true,
            relatedEvent: true,
            sponsorship: { sponsor: true },
            postTags: { postTag: true }
        },
        listRelations: {
            author: true,
            relatedAccommodation: true,
            relatedDestination: true,
            relatedEvent: true,
            sponsorship: { sponsor: true },
            postTags: { postTag: true }
        }
    },
    {
        name: 'PostSponsorService',
        makeService: ({ model }) =>
            new PostSponsorService(logger(), asModel<PostSponsorModel>(model)),
        makeValidInput: () => createMockPostSponsorCreateInput(),
        makeEntity: () => createMockPostSponsor(),
        makeActor: makePlainActor,
        permissions: {
            create: [PermissionEnum.POST_SPONSOR_MANAGE],
            view: [PermissionEnum.POST_SPONSOR_MANAGE],
            list: [PermissionEnum.POST_SPONSOR_MANAGE],
            softDelete: [PermissionEnum.POST_SPONSOR_MANAGE],
            // HOS-3810: restore has its own POST_SPONSOR_RESTORE permission.
            restore: [PermissionEnum.POST_SPONSOR_RESTORE]
        },
        getByIdRelations: null,
        listRelations: null
    },
    {
        name: 'PostSponsorshipService',
        makeService: ({ model }) =>
            new PostSponsorshipService(logger(), asModel<PostSponsorshipModel>(model)),
        makeValidInput: () => createMockPostSponsorshipCreateInput(),
        makeEntity: () => createMockPostSponsorship(),
        makeActor: makePlainActor,
        permissions: {
            create: [PermissionEnum.POST_SPONSOR_MANAGE],
            view: [PermissionEnum.POST_SPONSOR_MANAGE],
            list: [PermissionEnum.POST_SPONSOR_MANAGE],
            softDelete: [PermissionEnum.POST_SPONSOR_MANAGE],
            restore: [PermissionEnum.POST_SPONSOR_MANAGE]
        },
        getByIdRelations: { post: true, sponsor: true },
        listRelations: { post: true, sponsor: true }
    },
    {
        name: 'EntityCommentService',
        makeService: ({ model }) => {
            // The soft-delete/restore after-hooks keep the parent's comment counter.
            const counter = { adjustCommentCount: vi.fn().mockResolvedValue(undefined) };
            return new EntityCommentService(
                logger(),
                asModel<EntityCommentModel>(model),
                asModel<PostModel>(counter),
                asModel<EventModel>(counter)
            );
        },
        makeValidInput: () => ({
            entityType: EntityTypeEnum.POST,
            entityId: COMMENT_POST_ID,
            content: 'A valid comment'
        }),
        makeEntity: () =>
            asEntity({
                id: '44444444-4444-4444-8444-444444444444',
                entityType: EntityTypeEnum.POST,
                entityId: COMMENT_POST_ID,
                authorId: COMMENT_AUTHOR_ID,
                content: 'A valid comment',
                moderationState: ModerationStatusEnum.APPROVED,
                createdAt: new Date('2026-01-01T00:00:00.000Z'),
                updatedAt: new Date('2026-01-01T00:00:00.000Z'),
                deletedAt: null
            }),
        makeActor: makePlainActor,
        permissions: {
            create: [PermissionEnum.POST_COMMENT_CREATE],
            view: [PermissionEnum.POST_COMMENT_VIEW],
            list: [PermissionEnum.POST_COMMENT_VIEW],
            softDelete: [PermissionEnum.POST_COMMENT_MODERATE],
            restore: [PermissionEnum.POST_COMMENT_MODERATE]
        },
        getByIdRelations: { author: true },
        listRelations: { author: true }
    },
    {
        name: 'SponsorshipService',
        makeService: ({ model }) =>
            new SponsorshipService({
                logger: createLoggerMock(),
                model: asModel<SponsorshipModel>(model)
            }),
        makeValidInput: () => createMockSponsorshipCreateInput(),
        makeEntity: () => createMockSponsorship(),
        makeActor: makePlainActor,
        permissions: {
            create: [PermissionEnum.SPONSORSHIP_CREATE],
            view: [PermissionEnum.SPONSORSHIP_VIEW_ANY],
            list: [PermissionEnum.SPONSORSHIP_VIEW_ANY],
            softDelete: [PermissionEnum.SPONSORSHIP_SOFT_DELETE_ANY],
            restore: [PermissionEnum.SPONSORSHIP_RESTORE_ANY]
        },
        getByIdRelations: { sponsorUser: true, level: true, package: true },
        listRelations: { sponsorUser: true, level: true, package: true }
    },
    {
        name: 'SponsorshipLevelService',
        makeService: ({ model }) =>
            new SponsorshipLevelService({
                logger: createLoggerMock(),
                model: asModel<SponsorshipLevelModel>(model)
            }),
        makeValidInput: () => createMockSponsorshipLevelCreateInput(),
        makeEntity: () => createMockSponsorshipLevel(),
        makeActor: makePlainActor,
        permissions: {
            create: [PermissionEnum.SPONSORSHIP_CREATE],
            view: [PermissionEnum.SPONSORSHIP_VIEW],
            list: [PermissionEnum.SPONSORSHIP_VIEW],
            softDelete: [PermissionEnum.SPONSORSHIP_DELETE],
            restore: [PermissionEnum.SPONSORSHIP_RESTORE]
        },
        getByIdRelations: null,
        listRelations: null
    },
    {
        name: 'SponsorshipPackageService',
        makeService: ({ model }) =>
            new SponsorshipPackageService({
                logger: createLoggerMock(),
                model: asModel<SponsorshipPackageModel>(model)
            }),
        makeValidInput: () => createMockSponsorshipPackageCreateInput(),
        makeEntity: () => createMockSponsorshipPackage(),
        makeActor: makePlainActor,
        permissions: {
            create: [PermissionEnum.SPONSORSHIP_CREATE],
            view: [PermissionEnum.SPONSORSHIP_VIEW],
            list: [PermissionEnum.SPONSORSHIP_VIEW],
            softDelete: [PermissionEnum.SPONSORSHIP_DELETE],
            restore: [PermissionEnum.SPONSORSHIP_RESTORE]
        },
        getByIdRelations: { eventLevel: true },
        listRelations: { eventLevel: true }
    },
    {
        name: 'OwnerPromotionService',
        makeService: ({ model }) => {
            const defaults = createMockOwnerPromotionCreateInput();
            return new OwnerPromotionService({
                logger: createLoggerMock(),
                model: asModel<OwnerPromotionModel>(model),
                accommodationModel: asModel<AccommodationModel>({
                    findById: vi.fn().mockResolvedValue({
                        id: defaults.entityId,
                        ownerId: defaults.ownerId,
                        deletedAt: null
                    })
                })
            });
        },
        makeValidInput: () => createMockOwnerPromotionCreateInput(),
        makeEntity: () => createMockOwnerPromotion({ lifecycleState: LifecycleStatusEnum.ACTIVE }),
        makeActor: makePlainActor,
        permissions: {
            create: [PermissionEnum.OWNER_PROMOTION_CREATE],
            view: [],
            list: [PermissionEnum.OWNER_PROMOTION_VIEW_ANY],
            softDelete: [PermissionEnum.OWNER_PROMOTION_SOFT_DELETE_ANY],
            restore: [PermissionEnum.OWNER_PROMOTION_RESTORE_ANY]
        },
        getByIdRelations: { owner: true },
        listRelations: { owner: true }
    }
];
