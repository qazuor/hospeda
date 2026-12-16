/**
 * HOS-3066: venue and experience public payloads carry the same `hostedVideo` projection as
 * accommodation (HOS-2033), and the neutral schema names are the accommodation schemas.
 */
import { describe, expect, it } from 'vitest';
import {
    AccommodationHostedVideoPublicSchema,
    AccommodationVideoModerationBodySchema,
    AccommodationVideoUploadStatusSchema,
    ListingHostedVideoPublicSchema,
    ListingVideoModerationBodySchema,
    ListingVideoReviewItemSchema,
    ListingVideoUploadStatusSchema
} from '../../src/entities/accommodation/accommodation-video-asset.schema.js';
import { ExperiencePublicSchema } from '../../src/entities/experience/experience.access.schema.js';
import { VenuePublicSchema } from '../../src/entities/venue/venue.access.schema.js';
import { ExperiencePriceUnitEnum, ExperienceTypeEnum } from '../../src/enums/index.js';
import { VenueTypeEnum } from '../../src/enums/venue-type.enum.js';

const ID = 'f47ac10b-58cc-4372-a567-0e02b2c3d479';

const HOSTED_VIDEO = {
    id: ID,
    durationSeconds: 30,
    width: 1280,
    height: 720,
    playbackUrl: 'https://res.cloudinary.com/demo/video/authenticated/s--x--/v1/clip.mp4',
    posterUrl: 'https://res.cloudinary.com/demo/video/authenticated/s--x--/v1/clip.jpg'
};

const VENUE = {
    id: ID,
    slug: 'parrilla-el-fogon',
    name: 'Parrilla El Fogón',
    type: VenueTypeEnum.PARRILLA,
    summary: 'Parrilla de barrio con mesas en la vereda y carta corta.',
    description:
        'Una parrilla de barrio en Concepción del Uruguay, con achuras, tira y una carta corta que cambia por semana.',
    isFeatured: false,
    destinationId: ID,
    createdAt: new Date('2024-01-01')
};

const EXPERIENCE = {
    id: ID,
    slug: 'excursion-a-colon',
    name: 'Excursión a Colón',
    type: ExperienceTypeEnum.EXCURSION,
    summary: 'Visitá la ciudad vecina de Colón con guía incluido.',
    description:
        'Una excursión completa a la ciudad de Colón, con visita a las termas y el parque nacional.',
    priceFrom: 1500000,
    priceUnit: ExperiencePriceUnitEnum.PER_PERSON,
    isPriceOnRequest: false,
    isFeatured: false,
    destinationId: ID,
    createdAt: new Date('2024-01-01')
};

describe('listing hosted video schemas (HOS-3066)', () => {
    it('the neutral names ARE the accommodation schemas, not copies', () => {
        expect(ListingHostedVideoPublicSchema).toBe(AccommodationHostedVideoPublicSchema);
        expect(ListingVideoUploadStatusSchema).toBe(AccommodationVideoUploadStatusSchema);
    });

    it.each([
        ['venue', VenuePublicSchema, VENUE],
        ['experience', ExperiencePublicSchema, EXPERIENCE]
    ] as const)('%s public payload keeps a hosted video the route attached', (_v, schema, raw) => {
        // Act
        const result = schema.safeParse({ ...raw, hostedVideo: HOSTED_VIDEO });

        // Assert
        expect(result.success).toBe(true);
        if (!result.success) return;
        expect(result.data.hostedVideo).toEqual(HOSTED_VIDEO);
    });

    it.each([
        ['venue', VenuePublicSchema, VENUE],
        ['experience', ExperiencePublicSchema, EXPERIENCE]
    ] as const)('%s public payload refuses a hosted video without a playback url', (_v, schema, raw) => {
        // Act
        const result = schema.safeParse({
            ...raw,
            hostedVideo: { ...HOSTED_VIDEO, playbackUrl: 'not-a-url' }
        });

        // Assert
        expect(result.success).toBe(false);
    });
});

describe('listing video review schemas (HOS-3066)', () => {
    const OWNER_VIEW = {
        id: ID,
        processingState: 'READY',
        moderationState: 'PENDING',
        durationSeconds: 30,
        width: 1280,
        height: 720,
        bytes: 100,
        rejectionReason: null,
        createdAt: '2026-12-15T00:00:00.000Z',
        previewUrl: null,
        posterUrl: null
    };

    it('a review item names the listing, never an accommodation', () => {
        // Act
        const withListing = ListingVideoReviewItemSchema.safeParse({
            ...OWNER_VIEW,
            listingId: ID
        });
        const withoutListing = ListingVideoReviewItemSchema.safeParse(OWNER_VIEW);

        // Assert
        expect(withListing.success).toBe(true);
        expect(withoutListing.success).toBe(false);
    });

    it('the moderation body is the accommodation one: a rejection needs a reason', () => {
        // Assert
        expect(ListingVideoModerationBodySchema).toBe(AccommodationVideoModerationBodySchema);
        expect(ListingVideoModerationBodySchema.safeParse({ decision: 'REJECTED' }).success).toBe(
            false
        );
    });
});
