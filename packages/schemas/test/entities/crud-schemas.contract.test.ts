/**
 * Registry of the CRUD input-schema contract (HOS-2799 F6, T-6.7).
 *
 * One `runSchemaContract` call per entity replaces the delete / restore /
 * empty-update cases each `*.crud.schema.test.ts` used to repeat. The
 * completeness block fails closed: every `*DeleteInputSchema` and
 * `*RestoreInputSchema` the package exports must be registered here, or be
 * listed in {@link NOT_ID_ONLY} with the reason it does not fit the `{ id }`
 * shape.
 */
import { describe, expect, it } from 'vitest';
import * as schemaModule from '../../src/index.js';
import {
    AccommodationDeleteInputSchema,
    AccommodationRestoreInputSchema,
    AccommodationReviewDeleteInputSchema,
    AccommodationReviewRestoreInputSchema,
    AccommodationReviewUpdateInputSchema,
    AccommodationUpdateInputSchema,
    AllianceLeadDeleteInputSchema,
    AmenityDeleteInputSchema,
    AmenityRestoreInputSchema,
    AmenityUpdateInputSchema,
    AttractionDeleteInputSchema,
    AttractionRestoreInputSchema,
    AttractionUpdateInputSchema,
    DestinationDeleteInputSchema,
    DestinationRestoreInputSchema,
    DestinationReviewDeleteInputSchema,
    DestinationReviewRestoreInputSchema,
    DestinationReviewUpdateInputSchema,
    DestinationUpdateInputSchema,
    EventDeleteInputSchema,
    EventLocationDeleteInputSchema,
    EventLocationRestoreInputSchema,
    EventLocationUpdateInputSchema,
    EventOrganizerDeleteInputSchema,
    EventOrganizerRestoreInputSchema,
    EventOrganizerUpdateInputSchema,
    EventRestoreInputSchema,
    EventUpdateInputSchema,
    ExchangeRateConfigUpdateInputSchema,
    ExchangeRateDeleteInputSchema,
    ExchangeRateRestoreInputSchema,
    ExchangeRateUpdateInputSchema,
    ExperienceDeleteInputSchema,
    ExperienceRestoreInputSchema,
    ExperienceUpdateInputSchema,
    FeatureDeleteInputSchema,
    FeatureRestoreInputSchema,
    FeatureUpdateInputSchema,
    OwnerPromotionDeleteInputSchema,
    OwnerPromotionRestoreInputSchema,
    OwnerPromotionUpdateInputSchema,
    PoiCategoryDeleteInputSchema,
    PoiCategoryRestoreInputSchema,
    PoiCategoryUpdateInputSchema,
    PointOfInterestDeleteInputSchema,
    PointOfInterestRestoreInputSchema,
    PointOfInterestUpdateInputSchema,
    PostDeleteInputSchema,
    PostRestoreInputSchema,
    PostSponsorDeleteInputSchema,
    PostSponsorRestoreInputSchema,
    PostSponsorshipDeleteInputSchema,
    PostSponsorshipRestoreInputSchema,
    PostSponsorshipUpdateInputSchema,
    PostSponsorUpdateInputSchema,
    PostUpdateInputSchema,
    SponsorshipDeleteInputSchema,
    SponsorshipRestoreInputSchema,
    SponsorshipUpdateInputSchema,
    TagDeleteInputSchema,
    TagRestoreInputSchema,
    TagUpdateInputSchema,
    UserBookmarkCollectionUpdateInputSchema,
    UserDeleteInputSchema,
    UserRestoreInputSchema,
    UserUpdateInputSchema,
    VenueDeleteInputSchema,
    VenueOwnerUpdateInputSchema,
    VenueRestoreInputSchema,
    VenueUpdateInputSchema
} from '../../src/index.js';
import { runSchemaContract, type SchemaContractResult } from '../helpers/schema-contract.js';

/**
 * Exported delete/restore schemas that are not `{ id }` inputs. Each is keyed by
 * a composite (parent id + media id) and is tested in its own entity file.
 */
const NOT_ID_ONLY: Readonly<Record<string, string>> = {
    AccommodationMediaRestoreInputSchema: 'composite key { accommodationId, mediaId }',
    ExperienceMediaRestoreInputSchema: 'composite key { experienceId, mediaId }',
    VenueMediaRestoreInputSchema: 'composite key { venueId, mediaId }'
};

/** Registered delete + restore schemas when this file was written. Only ever raise it. */
const ID_SCHEMA_FLOOR = 45;

const registry: readonly SchemaContractResult[] = [
    runSchemaContract({
        name: 'Accommodation',
        delete: { schema: AccommodationDeleteInputSchema, forceFlag: true },
        restore: { schema: AccommodationRestoreInputSchema },
        update: { schema: AccommodationUpdateInputSchema }
    }),
    runSchemaContract({
        name: 'AccommodationReview',
        delete: { schema: AccommodationReviewDeleteInputSchema, forceFlag: true },
        restore: { schema: AccommodationReviewRestoreInputSchema },
        update: { schema: AccommodationReviewUpdateInputSchema }
    }),
    runSchemaContract({
        name: 'AllianceLead',
        delete: { schema: AllianceLeadDeleteInputSchema, forceFlag: true }
    }),
    runSchemaContract({
        name: 'Amenity',
        delete: { schema: AmenityDeleteInputSchema, forceFlag: true },
        restore: { schema: AmenityRestoreInputSchema },
        update: { schema: AmenityUpdateInputSchema }
    }),
    runSchemaContract({
        name: 'Attraction',
        delete: { schema: AttractionDeleteInputSchema, forceFlag: false },
        restore: { schema: AttractionRestoreInputSchema },
        update: { schema: AttractionUpdateInputSchema }
    }),
    runSchemaContract({
        name: 'Destination',
        delete: { schema: DestinationDeleteInputSchema, forceFlag: true },
        restore: { schema: DestinationRestoreInputSchema },
        update: { schema: DestinationUpdateInputSchema }
    }),
    runSchemaContract({
        name: 'DestinationReview',
        delete: { schema: DestinationReviewDeleteInputSchema, forceFlag: true },
        restore: { schema: DestinationReviewRestoreInputSchema },
        update: { schema: DestinationReviewUpdateInputSchema }
    }),
    runSchemaContract({
        name: 'Event',
        delete: { schema: EventDeleteInputSchema, forceFlag: true },
        restore: { schema: EventRestoreInputSchema },
        update: { schema: EventUpdateInputSchema }
    }),
    runSchemaContract({
        name: 'EventLocation',
        delete: { schema: EventLocationDeleteInputSchema, forceFlag: true },
        restore: { schema: EventLocationRestoreInputSchema },
        update: { schema: EventLocationUpdateInputSchema }
    }),
    runSchemaContract({
        name: 'EventOrganizer',
        delete: { schema: EventOrganizerDeleteInputSchema, forceFlag: true },
        restore: { schema: EventOrganizerRestoreInputSchema },
        update: { schema: EventOrganizerUpdateInputSchema }
    }),
    runSchemaContract({
        name: 'ExchangeRate',
        delete: { schema: ExchangeRateDeleteInputSchema, forceFlag: true },
        restore: { schema: ExchangeRateRestoreInputSchema },
        update: { schema: ExchangeRateUpdateInputSchema }
    }),
    runSchemaContract({
        name: 'ExchangeRateConfig',
        update: { schema: ExchangeRateConfigUpdateInputSchema }
    }),
    runSchemaContract({
        name: 'Experience',
        delete: { schema: ExperienceDeleteInputSchema, forceFlag: true },
        restore: { schema: ExperienceRestoreInputSchema },
        update: { schema: ExperienceUpdateInputSchema }
    }),
    runSchemaContract({
        name: 'Feature',
        delete: { schema: FeatureDeleteInputSchema, forceFlag: true },
        restore: { schema: FeatureRestoreInputSchema },
        update: { schema: FeatureUpdateInputSchema }
    }),
    runSchemaContract({
        name: 'OwnerPromotion',
        delete: { schema: OwnerPromotionDeleteInputSchema, forceFlag: true },
        restore: { schema: OwnerPromotionRestoreInputSchema },
        update: { schema: OwnerPromotionUpdateInputSchema }
    }),
    runSchemaContract({
        name: 'PoiCategory',
        delete: { schema: PoiCategoryDeleteInputSchema, forceFlag: false },
        restore: { schema: PoiCategoryRestoreInputSchema },
        update: { schema: PoiCategoryUpdateInputSchema }
    }),
    runSchemaContract({
        name: 'PointOfInterest',
        delete: { schema: PointOfInterestDeleteInputSchema, forceFlag: false },
        restore: { schema: PointOfInterestRestoreInputSchema },
        update: { schema: PointOfInterestUpdateInputSchema }
    }),
    runSchemaContract({
        name: 'Post',
        delete: { schema: PostDeleteInputSchema, forceFlag: true },
        restore: { schema: PostRestoreInputSchema },
        update: { schema: PostUpdateInputSchema }
    }),
    runSchemaContract({
        name: 'PostSponsor',
        delete: { schema: PostSponsorDeleteInputSchema, forceFlag: true },
        restore: { schema: PostSponsorRestoreInputSchema },
        update: { schema: PostSponsorUpdateInputSchema }
    }),
    runSchemaContract({
        name: 'PostSponsorship',
        delete: { schema: PostSponsorshipDeleteInputSchema, forceFlag: true },
        restore: { schema: PostSponsorshipRestoreInputSchema },
        update: { schema: PostSponsorshipUpdateInputSchema }
    }),
    runSchemaContract({
        name: 'Sponsorship',
        delete: { schema: SponsorshipDeleteInputSchema, forceFlag: true },
        restore: { schema: SponsorshipRestoreInputSchema },
        update: { schema: SponsorshipUpdateInputSchema }
    }),
    runSchemaContract({
        name: 'Tag',
        delete: { schema: TagDeleteInputSchema, forceFlag: true },
        restore: { schema: TagRestoreInputSchema },
        update: { schema: TagUpdateInputSchema }
    }),
    runSchemaContract({
        name: 'User',
        delete: { schema: UserDeleteInputSchema, forceFlag: true },
        restore: { schema: UserRestoreInputSchema },
        update: { schema: UserUpdateInputSchema }
    }),
    runSchemaContract({
        name: 'UserBookmarkCollection',
        update: { schema: UserBookmarkCollectionUpdateInputSchema }
    }),
    runSchemaContract({
        name: 'Venue',
        delete: { schema: VenueDeleteInputSchema, forceFlag: true },
        restore: { schema: VenueRestoreInputSchema },
        update: { schema: VenueUpdateInputSchema }
    }),
    runSchemaContract({
        name: 'VenueOwner',
        update: { schema: VenueOwnerUpdateInputSchema }
    })
];

describe('CRUD schema contract registry: completeness (fail closed)', () => {
    const exported = Object.keys(schemaModule as unknown as Record<string, unknown>).filter(
        (name) => /^[A-Z]\w*(Delete|Restore)InputSchema$/.test(name)
    );
    const registered = new Set(
        registry.flatMap(({ name, operations }) =>
            operations
                .filter((operation) => operation !== 'update')
                .map(
                    (operation) =>
                        `${name}${operation === 'delete' ? 'Delete' : 'Restore'}InputSchema`
                )
        )
    );

    it('registers at least the frozen floor of delete/restore schemas', () => {
        expect(registered.size).toBeGreaterThanOrEqual(ID_SCHEMA_FLOOR);
    });

    it('registers every exported delete/restore input schema, or names why not', () => {
        const missing = exported.filter(
            (name) => !registered.has(name) && !Object.hasOwn(NOT_ID_ONLY, name)
        );

        expect(missing).toEqual([]);
    });

    it('registers nothing the package does not export under that name', () => {
        const unknown = [...registered].filter((name) => !exported.includes(name));

        expect(unknown).toEqual([]);
    });

    it('keeps the not-{ id } exclusions current', () => {
        const stale = Object.keys(NOT_ID_ONLY).filter((name) => !exported.includes(name));

        expect(stale).toEqual([]);
    });
});
