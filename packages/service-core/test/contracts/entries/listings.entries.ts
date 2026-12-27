/**
 * CRUD contract entries: the `BaseListingService` verticals (venue, experience)
 * and their reviews (HOS-2861).
 */

import type {
    ExperienceDepartureModel,
    ExperienceGuideModel,
    ExperienceMediaModel,
    VenueMediaModel
} from '@repo/db';
import {
    LifecycleStatusEnum,
    ModerationStatusEnum,
    PermissionEnum,
    PublicationStatusEnum,
    VenueTypeEnum
} from '@repo/schemas';
import { ExperienceReviewService } from '../../../src/services/experience/experience.review.service';
import { ExperienceService } from '../../../src/services/experience/experience.service';
import { ExperienceDepartureService } from '../../../src/services/experience/experience-departure.service';
import { ExperienceGuideService } from '../../../src/services/experience/experience-guide.service';
import { VenueReviewService } from '../../../src/services/venue/venue.review.service';
import { VenueService } from '../../../src/services/venue/venue.service';
import { createLoggerMock } from '../../utils/modelMockFactory';
import { asModel, type CrudContractInput } from '../crud-contract';
import { asEntity, makePlainActor } from './shared';

const logger = () => ({ logger: createLoggerMock() });

const LISTING_ID = '00000000-0000-4000-a000-000000000001';
const OWNER_ID = '00000000-0000-4000-a000-000000000002';
const DEST_ID = '00000000-0000-4000-a000-000000000003';
const REVIEW_ID = '00000000-0000-4000-a000-000000000011';
const REVIEWER_ID = '00000000-0000-4000-a000-000000000013';

const LISTING_DETAIL_RELATIONS = {
    owner: true,
    destination: true,
    amenities: true,
    features: true,
    faqs: true
} as const;

const LISTING_LIST_RELATIONS = { owner: true, destination: true } as const;

const LISTING_CREATE =
    'create is overridden by BaseListingService to run inside its own write transaction (needs a DB); covered by test/services/listing/base-listing.create-for-owner.test.ts.';

const PARENT_SCOPED =
    'Generic writes and lists are denied: departures are only reachable through the parent-scoped owner methods, covered by test/services/experience/experience-departure.test.ts.';

const listingRow = (extra: Record<string, unknown>) =>
    asEntity({
        id: LISTING_ID,
        name: 'La Parrilla del Sur',
        slug: 'la-parrilla-del-sur',
        destinationId: DEST_ID,
        ownerId: OWNER_ID,
        publicationStatus: PublicationStatusEnum.PUBLISHED,
        averageRating: 0,
        reviewsCount: 0,
        createdAt: new Date('2024-01-01'),
        updatedAt: new Date('2024-01-01'),
        deletedAt: null,
        ...extra
    });

const reviewRow = (foreignKey: Record<string, string>) =>
    asEntity({
        id: REVIEW_ID,
        ...foreignKey,
        userId: REVIEWER_ID,
        overallRating: 4,
        averageRating: 0,
        lifecycleState: LifecycleStatusEnum.ACTIVE,
        moderationState: ModerationStatusEnum.APPROVED,
        createdAt: new Date('2024-01-01'),
        updatedAt: new Date('2024-01-01'),
        deletedAt: null
    });

/**
 * Media-table double for the read composition hooks (HOS-372): every listing
 * has no media rows, so composition leaves the row as the model returned it.
 */
const noMedia = () => ({
    findByVenues: async () => new Map(),
    findByExperiences: async () => new Map()
});

/** Builds a service and swaps in the contract's model (these take no model argument). */
function withModel<S extends object>(service: S, model: object): S {
    Reflect.set(service, 'model', model);
    return service;
}

/** Contract entries for the listing verticals. */
export const LISTINGS_CRUD_ENTRIES: readonly CrudContractInput[] = [
    {
        name: 'VenueService',
        makeService: ({ model }) =>
            withModel(new VenueService(logger(), asModel<VenueMediaModel>(noMedia())), model),
        makeValidInput: () => ({}),
        makeEntity: () => listingRow({ type: VenueTypeEnum.PARRILLA, businessLines: ['food'] }),
        makeActor: makePlainActor,
        permissions: {
            create: null,
            view: [PermissionEnum.VENUE_VIEW_ALL],
            list: null,
            softDelete: [PermissionEnum.VENUE_DELETE],
            restore: [PermissionEnum.VENUE_EDIT_ALL]
        },
        getByIdRelations: LISTING_DETAIL_RELATIONS,
        listRelations: LISTING_LIST_RELATIONS,
        notApplicable: { create: `VenueService.${LISTING_CREATE}` }
    },
    {
        name: 'ExperienceService',
        makeService: ({ model }) =>
            withModel(
                new ExperienceService(logger(), asModel<ExperienceMediaModel>(noMedia())),
                model
            ),
        makeValidInput: () => ({}),
        makeEntity: () => listingRow({}),
        makeActor: makePlainActor,
        permissions: {
            create: null,
            view: [PermissionEnum.EXPERIENCE_VIEW_ALL],
            list: null,
            softDelete: [PermissionEnum.EXPERIENCE_DELETE],
            restore: [PermissionEnum.EXPERIENCE_EDIT_ALL]
        },
        getByIdRelations: LISTING_DETAIL_RELATIONS,
        listRelations: LISTING_LIST_RELATIONS,
        notApplicable: { create: `ExperienceService.${LISTING_CREATE}` }
    },
    {
        name: 'VenueReviewService',
        makeService: ({ model }) => withModel(new VenueReviewService(logger()), model),
        makeValidInput: () => ({
            venueId: LISTING_ID,
            rating: { food: 4, service: 4, ambiance: 4, value: 4 }
        }),
        makeEntity: () => reviewRow({ venueId: LISTING_ID }),
        makeActor: makePlainActor,
        permissions: {
            create: [PermissionEnum.VENUE_REVIEW_CREATE],
            view: [],
            list: null,
            softDelete: [PermissionEnum.VENUE_EDIT_ALL],
            restore: [PermissionEnum.VENUE_EDIT_ALL]
        },
        getByIdRelations: { venue: true, user: true },
        listRelations: { venue: true, user: true },
        notApplicable: {
            'softDelete.ownerDenied':
                'The review author may delete their own review without VENUE_EDIT_ALL (_canSoftDelete).'
        }
    },
    {
        name: 'ExperienceGuideService',
        makeService: ({ model }) =>
            new ExperienceGuideService(
                logger(),
                { enforce: async () => undefined },
                asModel<ExperienceGuideModel>(model)
            ),
        makeValidInput: () => ({}),
        makeEntity: () => asEntity({ id: LISTING_ID, deletedAt: null }),
        makeActor: makePlainActor,
        permissions: {
            create: null,
            view: [PermissionEnum.EXPERIENCE_VIEW_ALL],
            list: null,
            softDelete: null,
            restore: null
        },
        getByIdRelations: {},
        listRelations: null,
        notApplicable: {
            create: PARENT_SCOPED,
            list: PARENT_SCOPED,
            softDelete: PARENT_SCOPED,
            restore: PARENT_SCOPED
        }
    },
    {
        name: 'ExperienceDepartureService',
        makeService: ({ model }) =>
            new ExperienceDepartureService(
                logger(),
                {
                    enforce: async () => undefined,
                    allowance: async () => ({ enabled: true, limit: null })
                },
                asModel<ExperienceDepartureModel>(model)
            ),
        makeValidInput: () => ({}),
        makeEntity: () => asEntity({ id: LISTING_ID, deletedAt: null }),
        makeActor: makePlainActor,
        permissions: {
            create: null,
            view: [PermissionEnum.EXPERIENCE_VIEW_ALL],
            list: null,
            softDelete: null,
            restore: null
        },
        getByIdRelations: {},
        listRelations: null,
        notApplicable: {
            create: PARENT_SCOPED,
            list: PARENT_SCOPED,
            softDelete: PARENT_SCOPED,
            restore: PARENT_SCOPED
        }
    },
    {
        name: 'ExperienceReviewService',
        makeService: ({ model }) => withModel(new ExperienceReviewService(logger()), model),
        makeValidInput: () => ({
            experienceId: LISTING_ID,
            rating: { guide: 4, organization: 4, safety: 4, value: 4 }
        }),
        makeEntity: () => reviewRow({ experienceId: LISTING_ID }),
        makeActor: makePlainActor,
        permissions: {
            create: [PermissionEnum.EXPERIENCE_REVIEW_CREATE],
            view: [],
            list: null,
            softDelete: [PermissionEnum.EXPERIENCE_EDIT_ALL],
            restore: [PermissionEnum.EXPERIENCE_EDIT_ALL]
        },
        getByIdRelations: { experience: true, user: true },
        listRelations: { experience: true, user: true },
        notApplicable: {
            'softDelete.ownerDenied':
                'The review author may delete their own review without EXPERIENCE_EDIT_ALL (_canSoftDelete).'
        }
    }
];
