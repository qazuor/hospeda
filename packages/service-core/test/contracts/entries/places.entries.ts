/**
 * CRUD contract entries: accommodations, destinations and their reviews (HOS-2861).
 */

import type { AccommodationModel, DestinationModel } from '@repo/db';
import { LifecycleStatusEnum, ModerationStatusEnum, PermissionEnum } from '@repo/schemas';
import { vi } from 'vitest';
import { AccommodationService } from '../../../src/services/accommodation/accommodation.service';
import { AccommodationReviewService } from '../../../src/services/accommodationReview/accommodationReview.service';
import { DestinationService } from '../../../src/services/destination/destination.service';
import { DestinationReviewService } from '../../../src/services/destinationReview/destinationReview.service';
import {
    createAccommodationWithMockIds,
    createMockAccommodationCreateInput
} from '../../factories/accommodationFactory';
import {
    createDestination,
    createMockDestinationCreateInput
} from '../../factories/destinationFactory';
import { getMockId } from '../../factories/utilsFactory';
import { createLoggerMock, makeMediaModelStub } from '../../utils/modelMockFactory';
import { asModel, type CrudContractInput } from '../crud-contract';
import { makePlainActor } from './shared';

const logger = () => ({ logger: createLoggerMock() });

/** A review row as the review models return it. */
const reviewRow = (foreignKey: Record<string, string>, rating: Record<string, number>) => ({
    id: getMockId('feature', 'contract-review'),
    ...foreignKey,
    userId: getMockId('user', 'contract-review-author'),
    title: 'Contract review',
    content: 'A review written for the CRUD contract.',
    rating,
    averageRating: 4,
    lifecycleState: LifecycleStatusEnum.ACTIVE,
    moderationState: ModerationStatusEnum.APPROVED,
    createdAt: new Date('2026-01-01T00:00:00.000Z'),
    updatedAt: new Date('2026-01-01T00:00:00.000Z'),
    deletedAt: null
});

const ACCOMMODATION_RATING = {
    cleanliness: 4,
    hospitality: 5,
    services: 3,
    accuracy: 4,
    communication: 5,
    location: 4
};

const DESTINATION_RATING = {
    landscape: 5,
    attractions: 4,
    accessibility: 3,
    safety: 4,
    cleanliness: 5,
    hospitality: 4,
    culturalOffer: 3,
    gastronomy: 4,
    affordability: 3,
    nightlife: 2,
    infrastructure: 4,
    environmentalCare: 3,
    wifiAvailability: 4,
    shopping: 3,
    beaches: 5,
    greenSpaces: 4,
    localEvents: 3,
    weatherSatisfaction: 5
};

/** Contract entries for the accommodation and destination services. */
export const PLACES_CRUD_ENTRIES: readonly CrudContractInput[] = [
    {
        name: 'AccommodationService',
        makeService: ({ model }) => {
            const service = new AccommodationService(
                logger(),
                asModel<AccommodationModel>(model),
                undefined,
                undefined,
                undefined,
                undefined,
                undefined,
                undefined,
                undefined,
                asModel(makeMediaModelStub())
            );
            // The soft-delete/restore after-hooks recount the destination (real DB).
            Reflect.set(service, 'destinationService', {
                updateAccommodationsCount: vi.fn().mockResolvedValue(undefined)
            });
            return service;
        },
        makeValidInput: () => createMockAccommodationCreateInput(),
        makeEntity: () => createAccommodationWithMockIds({ deletedAt: undefined }),
        makeActor: makePlainActor,
        permissions: {
            create: [PermissionEnum.ACCOMMODATION_CREATE],
            view: [PermissionEnum.ACCOMMODATION_VIEW_ALL],
            list: null,
            softDelete: [PermissionEnum.ACCOMMODATION_DELETE_ANY],
            restore: [PermissionEnum.ACCOMMODATION_RESTORE_ANY]
        },
        getByIdRelations: { destination: true, owner: true, reviews: true, faqs: true },
        listRelations: { destination: true, owner: true },
        notApplicable: {
            create: 'create always opens its own write transaction (HOS-1499), so it needs a DB; covered by test/services/accommodation/create.test.ts.'
        }
    },
    {
        name: 'AccommodationReviewService',
        makeService: ({ model }) => {
            const service = new AccommodationReviewService(logger());
            Reflect.set(service, 'model', model);
            return service;
        },
        makeValidInput: () => ({
            accommodationId: getMockId('accommodation', 'contract'),
            userId: getMockId('user', 'contract-review-author'),
            rating: ACCOMMODATION_RATING,
            lifecycleState: LifecycleStatusEnum.ACTIVE,
            title: 'Great stay',
            content: 'Everything was perfect.'
        }),
        makeEntity: () =>
            reviewRow(
                { accommodationId: getMockId('accommodation', 'contract') },
                ACCOMMODATION_RATING
            ),
        makeActor: makePlainActor,
        permissions: {
            create: [PermissionEnum.ACCOMMODATION_REVIEW_CREATE],
            view: [],
            list: null,
            softDelete: [PermissionEnum.ACCOMMODATION_REVIEW_MODERATE],
            restore: [PermissionEnum.ACCOMMODATION_REVIEW_MODERATE]
        },
        getByIdRelations: { user: true, accommodation: true },
        listRelations: { user: true, accommodation: true }
    },
    {
        name: 'DestinationService',
        makeService: ({ model }) =>
            new DestinationService(logger(), asModel<DestinationModel>(model)),
        makeValidInput: () => createMockDestinationCreateInput(),
        makeEntity: () => createDestination(),
        makeActor: makePlainActor,
        permissions: {
            create: [PermissionEnum.DESTINATION_CREATE],
            view: [PermissionEnum.DESTINATION_VIEW_PRIVATE],
            list: null,
            softDelete: [PermissionEnum.DESTINATION_DELETE],
            restore: [PermissionEnum.DESTINATION_RESTORE]
        },
        getByIdRelations: null,
        listRelations: null
    },
    {
        name: 'DestinationReviewService',
        makeService: ({ model }) => {
            const service = new DestinationReviewService(logger());
            Reflect.set(service, 'model', model);
            return service;
        },
        makeValidInput: () => ({
            destinationId: getMockId('destination', 'contract'),
            userId: getMockId('user', 'contract-review-author'),
            rating: DESTINATION_RATING,
            title: 'Amazing destination',
            content: 'Loved everything.',
            lifecycleState: LifecycleStatusEnum.ACTIVE
        }),
        makeEntity: () =>
            reviewRow({ destinationId: getMockId('destination', 'contract') }, DESTINATION_RATING),
        makeActor: makePlainActor,
        permissions: {
            create: [PermissionEnum.DESTINATION_REVIEW_CREATE],
            view: [],
            list: null,
            softDelete: [PermissionEnum.DESTINATION_REVIEW_MODERATE],
            restore: [PermissionEnum.DESTINATION_REVIEW_UPDATE]
        },
        getByIdRelations: { user: true, destination: true },
        listRelations: { user: true, destination: true }
    }
];
