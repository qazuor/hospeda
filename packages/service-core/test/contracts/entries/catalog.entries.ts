/**
 * CRUD contract entries: catalog services built on `BaseCrudRelatedService`
 * (amenity, feature, attraction, point of interest, POI category, tag) (HOS-2861).
 */

import type {
    AmenityModel,
    AttractionModel,
    FeatureModel,
    PoiCategoryModel,
    PointOfInterestModel,
    TagModel
} from '@repo/db';
import {
    AmenitiesTypeEnum,
    FeatureCategoryEnum,
    LifecycleStatusEnum,
    PermissionEnum,
    TagColorEnum,
    TagTypeEnum
} from '@repo/schemas';
import { AmenityService } from '../../../src/services/amenity/amenity.service';
import { AttractionService } from '../../../src/services/attraction/attraction.service';
import { FeatureService } from '../../../src/services/feature/feature.service';
import { PointOfInterestCategoryService } from '../../../src/services/poi-category/point-of-interest-category.service';
import { PointOfInterestService } from '../../../src/services/point-of-interest/point-of-interest.service';
import { TagService } from '../../../src/services/tag/tag.service';
import { AmenityFactoryBuilder } from '../../factories/amenityFactory';
import { AttractionFactoryBuilder } from '../../factories/attractionFactory';
import { FeatureFactoryBuilder } from '../../factories/featureFactory';
import { PoiCategoryFactoryBuilder } from '../../factories/poiCategoryFactory';
import { PointOfInterestFactoryBuilder } from '../../factories/pointOfInterestFactory';
import { TagFactoryBuilder } from '../../factories/tagFactory';
import { createLoggerMock } from '../../utils/modelMockFactory';
import { asModel, type CrudContractInput } from '../crud-contract';
import { asEntity, makePlainActor, toCreateInput } from './shared';

const logger = () => ({ logger: createLoggerMock() });

/** Contract entries for the catalog services. */
export const CATALOG_CRUD_ENTRIES: readonly CrudContractInput[] = [
    {
        name: 'AmenityService',
        makeService: ({ model }) => new AmenityService(logger(), asModel<AmenityModel>(model)),
        makeValidInput: () => ({
            slug: 'contract-amenity',
            type: AmenitiesTypeEnum.GENERAL_APPLIANCES,
            icon: '🛏️',
            description: {
                es: 'Descripcion de prueba',
                en: 'Contract description',
                pt: 'Descricao de teste'
            },
            applicableVerticals: ['accommodation'],
            isFeatured: false,
            lifecycleState: LifecycleStatusEnum.ACTIVE,
            isBuiltin: false,
            displayWeight: 50
        }),
        makeEntity: () => asEntity(AmenityFactoryBuilder.create()),
        makeActor: makePlainActor,
        permissions: {
            create: [PermissionEnum.AMENITY_CREATE],
            view: [],
            list: null,
            softDelete: [PermissionEnum.AMENITY_DELETE],
            // HOS-3812: restore gates on AMENITY_DELETE (there is no AMENITY_RESTORE).
            restore: [PermissionEnum.AMENITY_DELETE]
        },
        getByIdRelations: null,
        listRelations: null
    },
    {
        name: 'FeatureService',
        makeService: ({ model }) => new FeatureService(logger(), asModel<FeatureModel>(model)),
        makeValidInput: () => ({
            slug: 'contract-feature',
            applicableVerticals: ['accommodation'],
            category: FeatureCategoryEnum.LOCATION,
            icon: '⭐',
            description: { es: 'Descripcion ok', en: 'Description ok', pt: 'Descricao ok' },
            isFeatured: false
        }),
        makeEntity: () => asEntity(FeatureFactoryBuilder.create()),
        makeActor: makePlainActor,
        permissions: {
            create: [PermissionEnum.ACCOMMODATION_FEATURES_EDIT],
            view: [],
            list: null,
            softDelete: [PermissionEnum.ACCOMMODATION_FEATURES_EDIT],
            // HOS-3812: restore gates on FEATURE_DELETE (there is no FEATURE_RESTORE).
            restore: [PermissionEnum.FEATURE_DELETE]
        },
        getByIdRelations: null,
        listRelations: null
    },
    {
        name: 'AttractionService',
        makeService: ({ model }) =>
            new AttractionService(logger(), asModel<AttractionModel>(model)),
        makeValidInput: () => ({
            name: 'Contract Attraction',
            slug: 'contract-attraction',
            description: 'A contract attraction',
            icon: '🎡',
            isBuiltin: false,
            isFeatured: false,
            displayWeight: 50,
            lifecycleState: LifecycleStatusEnum.ACTIVE
        }),
        makeEntity: () => asEntity(AttractionFactoryBuilder.create()),
        makeActor: makePlainActor,
        permissions: {
            create: [PermissionEnum.DESTINATION_CREATE],
            view: [],
            list: null,
            softDelete: [PermissionEnum.DESTINATION_DELETE],
            // HOS-3813: restore has its own ATTRACTION_RESTORE permission.
            restore: [PermissionEnum.ATTRACTION_RESTORE]
        },
        getByIdRelations: null,
        listRelations: null
    },
    {
        name: 'PointOfInterestService',
        makeService: ({ model }) =>
            new PointOfInterestService(logger(), asModel<PointOfInterestModel>(model)),
        makeValidInput: () => toCreateInput(PointOfInterestFactoryBuilder.create()),
        makeEntity: () => asEntity(PointOfInterestFactoryBuilder.create()),
        makeActor: makePlainActor,
        permissions: {
            create: [PermissionEnum.POINT_OF_INTEREST_CREATE],
            view: [],
            list: null,
            softDelete: [PermissionEnum.POINT_OF_INTEREST_DELETE],
            restore: [PermissionEnum.POINT_OF_INTEREST_RESTORE]
        },
        getByIdRelations: null,
        listRelations: null
    },
    {
        name: 'PointOfInterestCategoryService',
        makeService: ({ model }) =>
            new PointOfInterestCategoryService(logger(), asModel<PoiCategoryModel>(model)),
        makeValidInput: () => ({
            slug: 'museum',
            nameI18n: { es: 'Museo', en: 'Museum', pt: 'Museu' },
            icon: '🏛️',
            displayWeight: 50,
            lifecycleState: LifecycleStatusEnum.ACTIVE
        }),
        makeEntity: () => asEntity(PoiCategoryFactoryBuilder.create()),
        makeActor: makePlainActor,
        permissions: {
            create: [PermissionEnum.POI_CATEGORY_CREATE],
            view: [PermissionEnum.POI_CATEGORY_VIEW],
            list: [PermissionEnum.POI_CATEGORY_VIEW],
            softDelete: [PermissionEnum.POI_CATEGORY_DELETE],
            restore: [PermissionEnum.POI_CATEGORY_RESTORE]
        },
        getByIdRelations: null,
        listRelations: null
    },
    {
        name: 'TagService',
        makeService: ({ model }) => new TagService(logger(), asModel<TagModel>(model)),
        makeValidInput: () => ({
            name: 'Tag',
            type: TagTypeEnum.SYSTEM,
            color: TagColorEnum.BLUE,
            lifecycleState: LifecycleStatusEnum.ACTIVE,
            ownerId: null
        }),
        makeEntity: () => asEntity(TagFactoryBuilder.create({ type: TagTypeEnum.SYSTEM })),
        makeActor: makePlainActor,
        permissions: {
            create: [PermissionEnum.TAG_SYSTEM_CREATE],
            view: [PermissionEnum.TAG_SYSTEM_VIEW],
            list: null,
            softDelete: null,
            restore: null
        },
        getByIdRelations: null,
        listRelations: null,
        notApplicable: {
            softDelete: 'Tags are hard-delete only (D-011): _canSoftDelete always refuses.',
            restore: 'Tags are hard-delete only (D-011): _canRestore always refuses.'
        }
    }
];
