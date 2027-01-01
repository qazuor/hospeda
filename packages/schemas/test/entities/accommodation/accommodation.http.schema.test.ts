/**
 * Tests for accommodation HTTP schemas.
 *
 * Verifies:
 * - socialNetworks flat fields parse and convert correctly
 * - contactInfo flat fields parse and convert correctly
 * - converters produce valid domain types
 */
import { describe, expect, it } from 'vitest';
import { AccommodationPublicSchema } from '../../../src/entities/accommodation/accommodation.access.schema.js';
import {
    AccommodationCreateDraftHttpSchema,
    AccommodationCreateHttpSchema,
    AccommodationSearchHttpSchema,
    AccommodationUpdateHttpSchema,
    httpToDomainAccommodationCreate,
    httpToDomainAccommodationCreateDraft,
    httpToDomainAccommodationSearch,
    httpToDomainAccommodationUpdate
} from '../../../src/entities/accommodation/accommodation.http.schema.js';
import { AccommodationTypeEnum, PriceCurrencyEnum } from '../../../src/enums/index.js';

// ---------------------------------------------------------------------------
// Minimal valid create payload (base required fields only)
// ---------------------------------------------------------------------------

const baseCreatePayload = {
    name: 'Test Hotel',
    description: 'A detailed description for the test hotel that is long enough.',
    type: AccommodationTypeEnum.HOTEL,
    address: '123 Main St',
    latitude: -32.0,
    longitude: -58.0,
    maxGuests: 4,
    bedrooms: 2,
    bathrooms: 1,
    basePrice: 100,
    currency: PriceCurrencyEnum.USD,
    isFeatured: false,
    isAvailable: true,
    allowsPets: false,
    destinationId: 'b2c3d4e5-f6a7-4b8c-9d0e-1f2a3b4c5d6e',
    ownerId: 'c3d4e5f6-a7b8-4c9d-ae1f-2a3b4c5d6e7f'
};

// ---------------------------------------------------------------------------
// Capacity ceilings — high technical caps so hotels / multi-unit complexes pass
// ---------------------------------------------------------------------------

describe('AccommodationCreateHttpSchema — capacity ceilings', () => {
    it('accepts realistic large-hotel capacity that previously failed (45/22/22)', () => {
        // Arrange
        const data = { ...baseCreatePayload, maxGuests: 45, bedrooms: 22, bathrooms: 22 };
        // Act
        const result = AccommodationCreateHttpSchema.safeParse(data);
        // Assert
        expect(result.success).toBe(true);
    });

    it('accepts the upper ceilings (200 guests, 100 bedrooms, 100 bathrooms)', () => {
        // Arrange
        const data = { ...baseCreatePayload, maxGuests: 200, bedrooms: 100, bathrooms: 100 };
        // Act
        const result = AccommodationCreateHttpSchema.safeParse(data);
        // Assert
        expect(result.success).toBe(true);
    });

    it('rejects maxGuests above the 200 ceiling', () => {
        // Arrange
        const data = { ...baseCreatePayload, maxGuests: 201 };
        // Act
        const result = AccommodationCreateHttpSchema.safeParse(data);
        // Assert
        expect(result.success).toBe(false);
    });

    it('rejects bedrooms above the 100 ceiling', () => {
        // Arrange
        const data = { ...baseCreatePayload, bedrooms: 101 };
        // Act
        const result = AccommodationCreateHttpSchema.safeParse(data);
        // Assert
        expect(result.success).toBe(false);
    });

    it('rejects bathrooms above the 100 ceiling', () => {
        // Arrange
        const data = { ...baseCreatePayload, bathrooms: 101 };
        // Act
        const result = AccommodationCreateHttpSchema.safeParse(data);
        // Assert
        expect(result.success).toBe(false);
    });
});

describe('AccommodationCreateHttpSchema — capacity validation message keys (HOS-243)', () => {
    // The web edit/create forms resolve `issue.message` as an i18n key
    // (`zodError.*`). These bounds used to carry Zod's raw English default,
    // which leaked verbatim in every locale. Assert the localized key is wired.
    const findIssueMessage = (
        result: ReturnType<typeof AccommodationCreateHttpSchema.safeParse>,
        field: string
    ): string | undefined =>
        result.success
            ? undefined
            : result.error.issues.find((issue) => issue.path[0] === field)?.message;

    it('emits the bedrooms.min key when bedrooms is below 0', () => {
        const result = AccommodationCreateHttpSchema.safeParse({
            ...baseCreatePayload,
            bedrooms: -1
        });
        expect(findIssueMessage(result, 'bedrooms')).toBe(
            'zodError.accommodation.extraInfo.bedrooms.min'
        );
    });

    it('emits the bedrooms.max key when bedrooms is above 100', () => {
        const result = AccommodationCreateHttpSchema.safeParse({
            ...baseCreatePayload,
            bedrooms: 101
        });
        expect(findIssueMessage(result, 'bedrooms')).toBe(
            'zodError.accommodation.extraInfo.bedrooms.max'
        );
    });

    it('emits the bathrooms.min key when bathrooms is below 1', () => {
        const result = AccommodationCreateHttpSchema.safeParse({
            ...baseCreatePayload,
            bathrooms: 0
        });
        expect(findIssueMessage(result, 'bathrooms')).toBe(
            'zodError.accommodation.extraInfo.bathrooms.min'
        );
    });

    it('emits the bathrooms.max key when bathrooms is above 100', () => {
        const result = AccommodationCreateHttpSchema.safeParse({
            ...baseCreatePayload,
            bathrooms: 101
        });
        expect(findIssueMessage(result, 'bathrooms')).toBe(
            'zodError.accommodation.extraInfo.bathrooms.max'
        );
    });
});

describe('AccommodationCreateHttpSchema — sibling numeric field validation message keys (HOS-251)', () => {
    // Same regression as HOS-243 above, extended to the sibling numeric fields
    // (maxGuests, latitude, longitude, basePrice) left un-messaged in that fix.
    const findIssueMessage = (
        result: ReturnType<typeof AccommodationCreateHttpSchema.safeParse>,
        field: string
    ): string | undefined =>
        result.success
            ? undefined
            : result.error.issues.find((issue) => issue.path[0] === field)?.message;

    it('emits the extraInfo.capacity.min key when maxGuests is below 1', () => {
        const result = AccommodationCreateHttpSchema.safeParse({
            ...baseCreatePayload,
            maxGuests: 0
        });
        expect(findIssueMessage(result, 'maxGuests')).toBe(
            'zodError.accommodation.extraInfo.capacity.min'
        );
    });

    it('emits the extraInfo.capacity.max key when maxGuests is above 200', () => {
        const result = AccommodationCreateHttpSchema.safeParse({
            ...baseCreatePayload,
            maxGuests: 201
        });
        expect(findIssueMessage(result, 'maxGuests')).toBe(
            'zodError.accommodation.extraInfo.capacity.max'
        );
    });

    it('emits the location.coordinates.lat.min key when latitude is below -90', () => {
        const result = AccommodationCreateHttpSchema.safeParse({
            ...baseCreatePayload,
            latitude: -91
        });
        expect(findIssueMessage(result, 'latitude')).toBe(
            'zodError.accommodation.location.coordinates.lat.min'
        );
    });

    it('emits the location.coordinates.lat.max key when latitude is above 90', () => {
        const result = AccommodationCreateHttpSchema.safeParse({
            ...baseCreatePayload,
            latitude: 91
        });
        expect(findIssueMessage(result, 'latitude')).toBe(
            'zodError.accommodation.location.coordinates.lat.max'
        );
    });

    it('emits the location.coordinates.long.min key when longitude is below -180', () => {
        const result = AccommodationCreateHttpSchema.safeParse({
            ...baseCreatePayload,
            longitude: -181
        });
        expect(findIssueMessage(result, 'longitude')).toBe(
            'zodError.accommodation.location.coordinates.long.min'
        );
    });

    it('emits the location.coordinates.long.max key when longitude is above 180', () => {
        const result = AccommodationCreateHttpSchema.safeParse({
            ...baseCreatePayload,
            longitude: 181
        });
        expect(findIssueMessage(result, 'longitude')).toBe(
            'zodError.accommodation.location.coordinates.long.max'
        );
    });

    it('emits the price.price.min key when basePrice is below 0', () => {
        const result = AccommodationCreateHttpSchema.safeParse({
            ...baseCreatePayload,
            basePrice: -1
        });
        expect(findIssueMessage(result, 'basePrice')).toBe(
            'zodError.accommodation.price.price.min'
        );
    });

    it('rejects a fractional basePrice with the common price.price.integer key (H-111)', () => {
        // Before this fix, nothing in the write path had `.int()` — a decimal
        // like 1234.56 was accepted, stored verbatim, and the public sidebar's
        // `Intl.NumberFormat({ maximumFractionDigits: 0 })` rounded it UP to
        // $1.235, more than the host actually set.
        const result = AccommodationCreateHttpSchema.safeParse({
            ...baseCreatePayload,
            basePrice: 1234.56
        });
        expect(findIssueMessage(result, 'basePrice')).toBe('zodError.common.price.price.integer');
    });
});

// ---------------------------------------------------------------------------
// H-111 / H-167: currency default + integer-only basePrice on every write path
// ---------------------------------------------------------------------------

describe('AccommodationCreateHttpSchema — currency default (H-167)', () => {
    it('defaults currency to ARS when omitted, not USD', () => {
        // Regression: this field used to default to USD, contradicting
        // `accommodation.model.ts`'s documented contract ("stores the nightly
        // base price under `price.price` in ARS") and the public render's own
        // `?? 'ARS'` fallback (PricingSidebar.astro).
        const { currency: _omitted, ...payloadWithoutCurrency } = baseCreatePayload;
        const result = AccommodationCreateHttpSchema.safeParse(payloadWithoutCurrency);

        expect(result.success).toBe(true);
        if (result.success) {
            expect(result.data.currency).toBe(PriceCurrencyEnum.ARS);
        }
    });
});

describe('AccommodationCreateDraftHttpSchema — basePrice integer-only (H-111)', () => {
    it('rejects a fractional basePrice with the common price.price.integer key', () => {
        const result = AccommodationCreateDraftHttpSchema.safeParse({
            name: 'Test Hotel',
            summary: 'A short summary for the test hotel',
            type: AccommodationTypeEnum.HOTEL,
            destinationId: 'b2c3d4e5-f6a7-4b8c-9d0e-1f2a3b4c5d6e',
            basePrice: 999.99
        });

        expect(result.success).toBe(false);
        if (!result.success) {
            const issue = result.error.issues.find((i) => i.path[0] === 'basePrice');
            expect(issue?.message).toBe('zodError.common.price.price.integer');
        }
    });

    it('accepts a whole-number basePrice', () => {
        const result = AccommodationCreateDraftHttpSchema.safeParse({
            name: 'Test Hotel',
            summary: 'A short summary for the test hotel',
            type: AccommodationTypeEnum.HOTEL,
            destinationId: 'b2c3d4e5-f6a7-4b8c-9d0e-1f2a3b4c5d6e',
            basePrice: 1000
        });
        expect(result.success).toBe(true);
    });
});

describe('AccommodationUpdateHttpSchema — basePrice integer-only (H-111)', () => {
    it('rejects a fractional basePrice on a PATCH payload', () => {
        // `.partial()` is applied on top of this schema by the patch route
        // (apps/api/src/routes/accommodation/protected/patch.ts); asserting
        // directly against the exported schema is enough since `.partial()`
        // only toggles required-ness, not per-field validators like `.int()`.
        const result = AccommodationUpdateHttpSchema.safeParse({ basePrice: 15000.5 });

        expect(result.success).toBe(false);
        if (!result.success) {
            const issue = result.error.issues.find((i) => i.path[0] === 'basePrice');
            expect(issue?.message).toBe('zodError.common.price.price.integer');
        }
    });
});

// ---------------------------------------------------------------------------
// socialNetworks — HTTP schema parsing
// ---------------------------------------------------------------------------

describe('AccommodationCreateHttpSchema — socialNetworks', () => {
    it('should accept flat social network fields', () => {
        const data = {
            ...baseCreatePayload,
            twitter: 'https://twitter.com/test',
            facebook: 'https://facebook.com/test',
            instagram: 'https://instagram.com/test',
            linkedin: 'https://linkedin.com/company/test',
            tiktok: 'https://tiktok.com/@test',
            youtube: 'https://youtube.com/@test'
        };

        const result = AccommodationCreateHttpSchema.safeParse(data);
        expect(result.success).toBe(true);
    });

    it('should accept partial social network fields', () => {
        const data = {
            ...baseCreatePayload,
            facebook: 'https://facebook.com/test'
        };

        const result = AccommodationCreateHttpSchema.safeParse(data);
        expect(result.success).toBe(true);
    });

    it('should accept no social network fields', () => {
        const result = AccommodationCreateHttpSchema.safeParse(baseCreatePayload);
        expect(result.success).toBe(true);
    });

    it('should reject invalid social network URLs', () => {
        const data = {
            ...baseCreatePayload,
            facebook: 'not-a-url'
        };

        const result = AccommodationCreateHttpSchema.safeParse(data);
        expect(result.success).toBe(false);
    });
});

describe('AccommodationUpdateHttpSchema — socialNetworks', () => {
    it('should accept flat social network fields in partial update', () => {
        const data = {
            twitter: 'https://twitter.com/test'
        };

        const result = AccommodationUpdateHttpSchema.safeParse(data);
        expect(result.success).toBe(true);
    });
});

// ---------------------------------------------------------------------------
// contactInfo — HTTP schema parsing
// ---------------------------------------------------------------------------

describe('AccommodationCreateHttpSchema — contactInfo', () => {
    it('should accept contact fields (phone, email, website)', () => {
        const data = {
            ...baseCreatePayload,
            phone: '+5493435551234',
            email: 'contact@test.com',
            website: 'https://test.com'
        };

        const result = AccommodationCreateHttpSchema.safeParse(data);
        expect(result.success).toBe(true);
    });

    it('should accept partial contact fields', () => {
        const data = {
            ...baseCreatePayload,
            phone: '+5493435551234'
        };

        const result = AccommodationCreateHttpSchema.safeParse(data);
        expect(result.success).toBe(true);
    });

    it('should accept no contact fields', () => {
        const result = AccommodationCreateHttpSchema.safeParse(baseCreatePayload);
        expect(result.success).toBe(true);
    });

    it('should reject invalid email', () => {
        const data = {
            ...baseCreatePayload,
            email: 'not-an-email'
        };

        const result = AccommodationCreateHttpSchema.safeParse(data);
        expect(result.success).toBe(false);
    });
});

// ---------------------------------------------------------------------------
// httpToDomainAccommodationCreate — socialNetworks conversion
// ---------------------------------------------------------------------------

describe('httpToDomainAccommodationCreate — socialNetworks', () => {
    it('should map flat social fields to nested socialNetworks object', () => {
        const httpData = {
            ...baseCreatePayload,
            twitter: 'https://twitter.com/test',
            facebook: 'https://facebook.com/test',
            instagram: 'https://instagram.com/test',
            linkedin: 'https://linkedin.com/company/test',
            tiktok: 'https://tiktok.com/@test',
            youtube: 'https://youtube.com/@test'
        };

        const result = httpToDomainAccommodationCreate(httpData);

        expect(result.socialNetworks).toEqual({
            twitter: 'https://twitter.com/test',
            facebook: 'https://facebook.com/test',
            instagram: 'https://instagram.com/test',
            linkedIn: 'https://linkedin.com/company/test',
            tiktok: 'https://tiktok.com/@test',
            youtube: 'https://youtube.com/@test'
        });
    });

    it('should set socialNetworks to undefined when no social fields provided', () => {
        const result = httpToDomainAccommodationCreate(baseCreatePayload);

        expect(result.socialNetworks).toBeUndefined();
    });

    it('should map partial social fields correctly', () => {
        const httpData = {
            ...baseCreatePayload,
            facebook: 'https://facebook.com/test',
            instagram: 'https://instagram.com/test'
        };

        const result = httpToDomainAccommodationCreate(httpData);

        expect(result.socialNetworks).toEqual({
            facebook: 'https://facebook.com/test',
            instagram: 'https://instagram.com/test'
        });
    });
});

// ---------------------------------------------------------------------------
// httpToDomainAccommodationCreate — contactInfo conversion
// ---------------------------------------------------------------------------

describe('httpToDomainAccommodationCreate — contactInfo', () => {
    it('should map flat contact fields to nested contactInfo object', () => {
        const httpData = {
            ...baseCreatePayload,
            phone: '+5493435551234',
            email: 'contact@test.com',
            website: 'https://test.com'
        };

        const result = httpToDomainAccommodationCreate(httpData);

        expect(result.contactInfo).toEqual({
            mobilePhone: '+5493435551234',
            personalEmail: 'contact@test.com',
            website: 'https://test.com'
        });
    });

    it('should set contactInfo to undefined when no contact fields provided', () => {
        const result = httpToDomainAccommodationCreate(baseCreatePayload);

        expect(result.contactInfo).toBeUndefined();
    });

    it('should map phone to mobilePhone and email to personalEmail', () => {
        const httpData = {
            ...baseCreatePayload,
            phone: '+5493435551234',
            email: 'host@test.com'
        };

        const result = httpToDomainAccommodationCreate(httpData);

        expect(result.contactInfo?.mobilePhone).toBe('+5493435551234');
        expect(result.contactInfo?.personalEmail).toBe('host@test.com');
    });

    it('should map whatsapp to contactInfo.whatsapp (BETA-151)', () => {
        const httpData = {
            ...baseCreatePayload,
            phone: '+5493435551234',
            whatsapp: '+5493435559999'
        };

        const result = httpToDomainAccommodationCreate(httpData);

        expect(result.contactInfo?.whatsapp).toBe('+5493435559999');
    });
});

// ---------------------------------------------------------------------------
// httpToDomainAccommodationUpdate — socialNetworks conversion
// ---------------------------------------------------------------------------

describe('httpToDomainAccommodationUpdate — socialNetworks', () => {
    it('should map flat social fields to nested socialNetworks on update', () => {
        const httpData = {
            twitter: 'https://twitter.com/test',
            facebook: 'https://facebook.com/test'
        };

        const result = httpToDomainAccommodationUpdate(httpData);

        expect(result.socialNetworks).toEqual({
            twitter: 'https://twitter.com/test',
            facebook: 'https://facebook.com/test'
        });
    });

    it('should not include socialNetworks when no social fields provided', () => {
        const result = httpToDomainAccommodationUpdate({ name: 'Updated Hotel' });

        expect(result.socialNetworks).toBeUndefined();
    });
});

// ---------------------------------------------------------------------------
// httpToDomainAccommodationUpdate — contactInfo conversion
// ---------------------------------------------------------------------------

describe('httpToDomainAccommodationUpdate — contactInfo', () => {
    it('should map flat contact fields to nested contactInfo on update', () => {
        const httpData = {
            phone: '+5493435551234',
            email: 'contact@test.com',
            website: 'https://test.com'
        };

        const result = httpToDomainAccommodationUpdate(httpData);

        expect(result.contactInfo).toEqual({
            mobilePhone: '+5493435551234',
            personalEmail: 'contact@test.com',
            website: 'https://test.com'
        });
    });

    it('should map whatsapp to contactInfo.whatsapp on update (BETA-151)', () => {
        const result = httpToDomainAccommodationUpdate({ whatsapp: '+5493435559999' });

        expect(result.contactInfo).toEqual({ whatsapp: '+5493435559999' });
    });

    it('should not inject whatsapp when only phone changes (SPEC-229 merge safety)', () => {
        const result = httpToDomainAccommodationUpdate({ phone: '+5493435551234' });

        expect(result.contactInfo).toEqual({ mobilePhone: '+5493435551234' });
        expect(result.contactInfo).not.toHaveProperty('whatsapp');
    });

    it('should not include contactInfo when no contact fields provided', () => {
        const result = httpToDomainAccommodationUpdate({ name: 'Updated Hotel' });

        expect(result.contactInfo).toBeUndefined();
    });

    it('should map phone to mobilePhone on update', () => {
        const httpData = {
            phone: '+5493435551234'
        };

        const result = httpToDomainAccommodationUpdate(httpData);

        expect(result.contactInfo?.mobilePhone).toBe('+5493435551234');
    });
});

// ---------------------------------------------------------------------------
// SPEC-208: summary, amenityIds, featureIds, media fields (new)
// ---------------------------------------------------------------------------

// Valid UUID v4 strings for SPEC-208 tests (Zod v4 requires version nibble in [1-8])
const AMENITY_UUID_1 = 'a1a1a1a1-a1a1-4a1a-8a1a-a1a1a1a1a1a1';
const AMENITY_UUID_2 = 'b2b2b2b2-b2b2-4b2b-8b2b-b2b2b2b2b2b2';
const FEATURE_UUID_1 = 'c3c3c3c3-c3c3-4c3c-8c3c-c3c3c3c3c3c3';

describe('AccommodationUpdateHttpSchema — summary, amenityIds, featureIds, media (SPEC-208)', () => {
    it('should accept summary field in update schema', () => {
        const result = AccommodationUpdateHttpSchema.safeParse({
            summary: 'A short but valid summary here'
        });
        expect(result.success).toBe(true);
    });

    it('should accept amenityIds array in update schema', () => {
        const result = AccommodationUpdateHttpSchema.safeParse({
            amenityIds: [AMENITY_UUID_1, AMENITY_UUID_2]
        });
        expect(result.success).toBe(true);
    });

    it('should reject amenityIds with non-uuid strings', () => {
        const result = AccommodationUpdateHttpSchema.safeParse({
            amenityIds: ['not-a-uuid']
        });
        expect(result.success).toBe(false);
    });

    it('should accept featureIds array in update schema', () => {
        const result = AccommodationUpdateHttpSchema.safeParse({
            featureIds: [FEATURE_UUID_1]
        });
        expect(result.success).toBe(true);
    });

    // ── HOS-372: photos are rejected on update, not silently discarded ──
    //
    // These previously asserted `success: true`. The payload parsed, the route
    // answered 200, and `AccommodationService.update` stripped every photo
    // field before writing — so the API reported success for work it never did.
    // Photos belong to `accommodation_media` and are managed through the
    // granular media endpoints.

    it('should reject media.featuredImage in update schema', () => {
        const result = AccommodationUpdateHttpSchema.safeParse({
            media: {
                featuredImage: { url: 'https://example.com/img.jpg' }
            }
        });
        expect(result.success).toBe(false);
        expect(result.error?.issues[0]?.message).toBe(
            'zodError.accommodation.media.photosNotUpdatable'
        );
    });

    it('should reject media.gallery in update schema', () => {
        const result = AccommodationUpdateHttpSchema.safeParse({
            media: {
                gallery: [
                    { url: 'https://example.com/g1.jpg' },
                    { url: 'https://example.com/g2.jpg', moderationState: 'APPROVED' }
                ]
            }
        });
        expect(result.success).toBe(false);
        expect(result.error?.issues[0]?.message).toBe(
            'zodError.accommodation.media.photosNotUpdatable'
        );
    });

    it('should reject media.archivedGallery in update schema', () => {
        // Never declared on the HTTP schema, but the service strips it too —
        // `.strict()` is what stops it from arriving unnoticed.
        const result = AccommodationUpdateHttpSchema.safeParse({
            media: { archivedGallery: [{ url: 'https://example.com/a1.jpg' }] }
        });
        expect(result.success).toBe(false);
    });

    it('should still accept media.videos in update schema', () => {
        // Videos are NOT relational (HOS-372 decision): they are external
        // YouTube/Vimeo URLs, so the bulk update path remains their write path.
        const result = AccommodationUpdateHttpSchema.safeParse({
            media: { videos: [{ url: 'https://youtube.com/watch?v=abc' }] }
        });
        expect(result.success).toBe(true);
    });

    it('should accept an update payload with no media key at all', () => {
        const result = AccommodationUpdateHttpSchema.safeParse({
            summary: 'A short but valid summary here'
        });
        expect(result.success).toBe(true);
    });

    it('should still reject photos after .partial(), as the PATCH route applies it', () => {
        // `protected/patch.ts` registers `AccommodationUpdateHttpSchema.partial()`.
        // `.partial()` only wraps the OUTER object's members in optional, so the
        // inner refinement must survive — if it did not, PATCH would keep the
        // silent-discard behavior PUT just lost.
        const result = AccommodationUpdateHttpSchema.partial().safeParse({
            media: { gallery: [{ url: 'https://example.com/g1.jpg' }] }
        });
        expect(result.success).toBe(false);
        expect(result.error?.issues[0]?.message).toBe(
            'zodError.accommodation.media.photosNotUpdatable'
        );
    });
});

describe('AccommodationCreateHttpSchema — summary, amenityIds, featureIds, media (SPEC-208)', () => {
    it('should accept amenityIds array in create schema', () => {
        const result = AccommodationCreateHttpSchema.safeParse({
            ...baseCreatePayload,
            amenityIds: [AMENITY_UUID_1]
        });
        expect(result.success).toBe(true);
    });

    it('should accept featureIds array in create schema', () => {
        const result = AccommodationCreateHttpSchema.safeParse({
            ...baseCreatePayload,
            featureIds: [FEATURE_UUID_1]
        });
        expect(result.success).toBe(true);
    });

    // ── HOS-3160: photos are rejected on CREATE too ──
    //
    // This previously asserted `success: true`: `_afterCreate` fanned the
    // photos out into `accommodation_media` with the caller's `moderationState`
    // (or the default APPROVED), so any caller could register an arbitrary URL
    // as a public, approved photo and skip image moderation entirely. See the
    // HOS-3160 describe block below for the full create-media contract.

    it('should reject media.featuredImage in create schema', () => {
        const result = AccommodationCreateHttpSchema.safeParse({
            ...baseCreatePayload,
            media: { featuredImage: { url: 'https://example.com/img.jpg' } }
        });
        expect(result.success).toBe(false);
        const issue = result.error?.issues[0];
        expect(issue?.message).toBe('zodError.accommodation.media.photosNotCreatable');
        expect(issue?.path).toEqual(['media', 'featuredImage']);
    });
});

// ---------------------------------------------------------------------------
// HOS-3160: the CREATE media boundary — photos rejected, videos accepted.
//
// At CREATE there is no listing id yet, so no URL can live inside the future
// listing's Cloudinary folder (`buildEntityFolder(entityType, entityId)`);
// `_afterCreate` used to fan any photo out into `accommodation_media` with the
// caller's `moderationState` or the default APPROVED. The whole
// photo-carrying media object is now refused with the same mechanics the
// UPDATE boundary has used since HOS-372 (declared keys + whole-object
// `superRefine`), with its own message key.
// ---------------------------------------------------------------------------

describe('AccommodationCreateHttpSchema — create media rejects photos (HOS-3160)', () => {
    const createWithMedia = (media: Record<string, unknown> | null) =>
        AccommodationCreateHttpSchema.safeParse({ ...baseCreatePayload, media });

    it('rejects media.featuredImage at path [media, featuredImage] with the create key', () => {
        const result = createWithMedia({
            featuredImage: { url: 'https://example.com/hero.jpg', moderationState: 'APPROVED' }
        });
        expect(result.success).toBe(false);
        const issue = result.error?.issues.find((i) => i.message.includes('photosNotCreatable'));
        expect(issue?.message).toBe('zodError.accommodation.media.photosNotCreatable');
        expect(issue?.path).toEqual(['media', 'featuredImage']);
    });

    it('rejects media.gallery at path [media, gallery] with the create key', () => {
        const result = createWithMedia({
            gallery: [{ url: 'https://example.com/g1.jpg', moderationState: 'APPROVED' }]
        });
        expect(result.success).toBe(false);
        const issue = result.error?.issues.find((i) => i.message.includes('photosNotCreatable'));
        expect(issue?.message).toBe('zodError.accommodation.media.photosNotCreatable');
        expect(issue?.path).toEqual(['media', 'gallery']);
    });

    it('rejects an own-looking Cloudinary URL just the same (no listing id at create)', () => {
        const result = createWithMedia({
            featuredImage: {
                url: 'https://res.cloudinary.com/hospeda/image/upload/v1/hospeda/test/accommodations/x/gallery/a.jpg',
                moderationState: 'APPROVED'
            }
        });
        expect(result.success).toBe(false);
        expect(result.error?.issues[0]?.message).toBe(
            'zodError.accommodation.media.photosNotCreatable'
        );
    });

    it('rejects an explicit clear (featuredImage: null) — this boundary writes no media at all', () => {
        const result = createWithMedia({ featuredImage: null });
        expect(result.success).toBe(false);
        expect(result.error?.issues[0]?.path).toEqual(['media', 'featuredImage']);
    });

    it('rejects an empty gallery array the same way, mirroring the update boundary', () => {
        const result = createWithMedia({ gallery: [] });
        expect(result.success).toBe(false);
        expect(result.error?.issues[0]?.path).toEqual(['media', 'gallery']);
    });

    it('accepts a videos-only media object', () => {
        const result = createWithMedia({ videos: [{ url: 'https://youtu.be/abc' }] });
        expect(result.success).toBe(true);
    });

    it('accepts media: {} (no keys at all)', () => {
        const result = createWithMedia({});
        expect(result.success).toBe(true);
    });

    it('accepts media: null (kept nullable, as before)', () => {
        const result = createWithMedia(null);
        expect(result.success).toBe(true);
    });

    it('accepts a create payload with no media key at all', () => {
        const result = AccommodationCreateHttpSchema.safeParse(baseCreatePayload);
        expect(result.success).toBe(true);
    });

    it('rejects an undeclared media key (archivedGallery) via .strict(), like update', () => {
        const result = createWithMedia({ archivedGallery: [{ url: 'https://example.com/a.jpg' }] });
        expect(result.success).toBe(false);
    });

    it('leaves the UPDATE schema unchanged: photos still rejected with the update key', () => {
        const result = AccommodationUpdateHttpSchema.safeParse({
            media: { featuredImage: { url: 'https://example.com/img.jpg' } }
        });
        expect(result.success).toBe(false);
        expect(result.error?.issues[0]?.message).toBe(
            'zodError.accommodation.media.photosNotUpdatable'
        );
    });

    it('keeps videos accepted on UPDATE (guard against a cross-boundary drift)', () => {
        const result = AccommodationUpdateHttpSchema.safeParse({
            media: { videos: [{ url: 'https://youtu.be/abc' }] }
        });
        expect(result.success).toBe(true);
    });
});

// ---------------------------------------------------------------------------
// SPEC-208: httpToDomainAccommodationUpdate — summary, amenityIds, featureIds, media
// ---------------------------------------------------------------------------

describe('httpToDomainAccommodationUpdate — summary field (SPEC-208)', () => {
    it('should pass summary through to domain', () => {
        const result = httpToDomainAccommodationUpdate({ summary: 'Great place to stay' });
        expect(result.summary).toBe('Great place to stay');
    });

    it('should leave summary undefined when not provided', () => {
        const result = httpToDomainAccommodationUpdate({ name: 'Hotel' });
        expect(result.summary).toBeUndefined();
    });
});

describe('httpToDomainAccommodationUpdate — amenityIds, featureIds (SPEC-208)', () => {
    it('should pass amenityIds through to domain', () => {
        const ids = [AMENITY_UUID_1, AMENITY_UUID_2];
        const result = httpToDomainAccommodationUpdate({ amenityIds: ids });
        expect(result.amenityIds).toEqual(ids);
    });

    it('should leave amenityIds undefined when not provided', () => {
        const result = httpToDomainAccommodationUpdate({ name: 'Hotel' });
        expect(result.amenityIds).toBeUndefined();
    });

    it('should pass featureIds through to domain', () => {
        const ids = [FEATURE_UUID_1];
        const result = httpToDomainAccommodationUpdate({ featureIds: ids });
        expect(result.featureIds).toEqual(ids);
    });
});

// ---------------------------------------------------------------------------
// HOS-372: the UPDATE converter maps the HTTP `media` object onto the domain's
// top-level `videos` field. The domain update surface has no `media` field at
// all — the JSONB column is gone, photos live in `accommodation_media`, and the
// photo keys are already rejected at the edge by `HttpMediaUpdateSchema`.
//
// HOS-3160: CREATE no longer accepts photos either (`HttpMediaCreateSchema`),
// and its converter strips them defensively — coverage lives above.
// ---------------------------------------------------------------------------

describe('httpToDomainAccommodationUpdate — media maps to top-level videos (HOS-372)', () => {
    it('maps media.videos onto the videos field with APPROVED defaulted', () => {
        const result = httpToDomainAccommodationUpdate({
            media: { videos: [{ url: 'https://youtu.be/abc' }] }
        });

        expect(result.videos).toHaveLength(1);
        expect(result.videos?.[0]?.url).toBe('https://youtu.be/abc');
        expect(result.videos?.[0]?.moderationState).toBe('APPROVED');
    });

    it('ignores a client-supplied moderationState on a video (HOS-3168: the server sets it)', () => {
        // A hand-built input (not a parsed body) that still carries the key:
        // the converter must not read it. Built as a variable so the excess
        // property is not a type error.
        const handBuiltVideo = { url: 'https://youtu.be/abc', moderationState: 'PENDING' };
        const result = httpToDomainAccommodationUpdate({ media: { videos: [handBuiltVideo] } });

        expect(result.videos?.[0]?.moderationState).toBe('APPROVED');
    });

    it('never emits a media field', () => {
        const result = httpToDomainAccommodationUpdate({
            media: { videos: [{ url: 'https://youtu.be/abc' }] }
        });

        expect(result).not.toHaveProperty('media');
    });

    it('leaves videos undefined when media is not provided', () => {
        const result = httpToDomainAccommodationUpdate({ name: 'Hotel' });
        expect(result.videos).toBeUndefined();
        expect(result).not.toHaveProperty('media');
    });

    it('clears videos when the client sends media: null', () => {
        const result = httpToDomainAccommodationUpdate({ media: null });
        // Strictly null — undefined would mean "no change", null means "clear".
        expect(result.videos).toBeNull();
    });

    it('leaves videos untouched when media carries no videos key', () => {
        // A payload that spoke only about photos has nothing to say about videos.
        // Emitting an empty array here would wipe them.
        const result = httpToDomainAccommodationUpdate({ media: {} });
        expect(result.videos).toBeUndefined();
    });

    it('clears videos when the client sends an explicit empty array', () => {
        const result = httpToDomainAccommodationUpdate({ media: { videos: [] } });
        expect(result.videos).toEqual([]);
    });
});

describe('httpToDomainAccommodationCreate — videos reach their own column (HOS-372)', () => {
    const baseCreate = baseCreatePayload;

    it('emits videos alongside media so they survive the insert', () => {
        // `media` is kept on create for the photo shadow-write into
        // `accommodation_media`, but the key is dropped on the way to the INSERT
        // and the shadow-write ignores videos — so the column emission is the
        // only path videos have.
        const result = httpToDomainAccommodationCreate({
            ...baseCreate,
            media: { videos: [{ url: 'https://youtu.be/abc' }] }
        });

        expect(result.videos).toHaveLength(1);
        expect(result.videos?.[0]?.url).toBe('https://youtu.be/abc');
        expect(result.videos?.[0]?.moderationState).toBe('APPROVED');
    });

    it('leaves videos undefined when media carries no videos key', () => {
        const result = httpToDomainAccommodationCreate({
            ...baseCreate,
            media: {}
        });

        expect(result.videos).toBeUndefined();
    });
});

describe('httpToDomainAccommodationCreate — photos dropped defensively (HOS-3160)', () => {
    // Belt and braces: the HTTP boundary rejects photos on create, but the
    // converter is a pure function any future caller can reach with a
    // hand-built input. It must never turn a photo into domain media — before
    // this change `_afterCreate` fanned such a photo out into
    // `accommodation_media` with a caller-chosen moderationState (default
    // APPROVED).

    it('drops featuredImage from the emitted media object', () => {
        const result = httpToDomainAccommodationCreate({
            ...baseCreatePayload,
            media: { featuredImage: { url: 'https://example.com/hero.jpg' } }
        });

        const media = result.media as Record<string, unknown> | undefined;
        expect(media).toBeDefined();
        expect(media).not.toHaveProperty('featuredImage');
        expect(media).not.toHaveProperty('gallery');
    });

    it('drops gallery from the emitted media object', () => {
        const result = httpToDomainAccommodationCreate({
            ...baseCreatePayload,
            media: {
                gallery: [{ url: 'https://example.com/g1.jpg', moderationState: 'APPROVED' }]
            }
        });

        const media = result.media as Record<string, unknown> | undefined;
        expect(media).not.toHaveProperty('gallery');
        expect(media).not.toHaveProperty('featuredImage');
    });

    it('keeps videos inside the media object and on the top-level column', () => {
        const result = httpToDomainAccommodationCreate({
            ...baseCreatePayload,
            media: { videos: [{ url: 'https://youtu.be/abc' }] }
        });

        const media = result.media as { videos?: Array<{ url: string }> } | undefined;
        expect(media?.videos?.[0]?.url).toBe('https://youtu.be/abc');
        expect(result.videos?.[0]?.url).toBe('https://youtu.be/abc');
    });

    it('passes media: null through as the explicit clear-signal', () => {
        const result = httpToDomainAccommodationCreate({
            ...baseCreatePayload,
            media: null
        });
        expect(result.media).toBeNull();
    });

    it('emits no media key at all when none was sent', () => {
        const result = httpToDomainAccommodationCreate(baseCreatePayload);
        expect(result).not.toHaveProperty('media');
    });
});

// ---------------------------------------------------------------------------
// SPEC-229: partial grouped-object emission (no default injection)
//
// The converter must emit a grouped object built from ONLY the fields the
// client sent, with no synthetic defaults. Combined with the DB shallow-merge,
// this preserves sibling keys the client did not touch. The previous behaviour
// dropped lone fields (a bare `currency`) or injected defaults (`minNights: 1`,
// `smokingAllowed: false`, `mobilePhone: ''`) that clobbered stored values.
//
// H-167 is the ONE deliberate exception to "no synthetic defaults": a lone
// `basePrice` now gets a `currency: 'ARS'` default injected alongside it,
// because emitting `{ price: N }` with no currency is exactly the write path
// that produced 2 currency-less rows in prod (verified: `{"price": 45000}`
// with no `currency` key). A lone `currency` (no `basePrice`) still gets no
// default — it only re-labels an existing stored price.
// ---------------------------------------------------------------------------

describe('httpToDomainAccommodationUpdate — partial price (SPEC-229)', () => {
    it('emits a partial price with only currency when basePrice is absent', () => {
        const result = httpToDomainAccommodationUpdate({ currency: PriceCurrencyEnum.USD });
        expect(result.price).toEqual({ currency: PriceCurrencyEnum.USD });
        expect(result.price && 'price' in result.price).toBe(false);
    });

    it('defaults currency to ARS when basePrice is sent alone (H-167)', () => {
        const result = httpToDomainAccommodationUpdate({ basePrice: 50000 });
        expect(result.price).toEqual({ price: 50000, currency: PriceCurrencyEnum.ARS });
    });

    it('emits the full price when both are sent', () => {
        const result = httpToDomainAccommodationUpdate({
            basePrice: 50000,
            currency: PriceCurrencyEnum.USD
        });
        expect(result.price).toEqual({ price: 50000, currency: PriceCurrencyEnum.USD });
    });

    it('leaves price undefined when neither field is sent', () => {
        const result = httpToDomainAccommodationUpdate({ name: 'Hotel' });
        expect(result.price).toBeUndefined();
    });
});

describe('httpToDomainAccommodationUpdate — partial extraInfo (SPEC-229)', () => {
    it('emits only bedrooms (no minNights/smokingAllowed defaults) when sent alone', () => {
        const result = httpToDomainAccommodationUpdate({ bedrooms: 8 });
        expect(result.extraInfo).toEqual({ bedrooms: 8 });
    });

    it('maps maxGuests → capacity without injecting siblings', () => {
        const result = httpToDomainAccommodationUpdate({ maxGuests: 6 });
        expect(result.extraInfo).toEqual({ capacity: 6 });
    });

    it('emits the present subset when several capacity fields are sent', () => {
        const result = httpToDomainAccommodationUpdate({
            maxGuests: 6,
            bedrooms: 4,
            bathrooms: 2
        });
        expect(result.extraInfo).toEqual({ capacity: 6, bedrooms: 4, bathrooms: 2 });
        // No injected minNights / smokingAllowed defaults.
        expect(result.extraInfo && 'minNights' in result.extraInfo).toBe(false);
        expect(result.extraInfo && 'smokingAllowed' in result.extraInfo).toBe(false);
    });

    it('leaves extraInfo undefined when no capacity field is sent', () => {
        const result = httpToDomainAccommodationUpdate({ name: 'Hotel' });
        expect(result.extraInfo).toBeUndefined();
    });
});

describe('httpToDomainAccommodationCreateDraft — extraInfo minNights default (HOS-152)', () => {
    const baseDraft = {
        name: 'Draft Hotel',
        summary: 'A short summary for the onboarding draft.',
        type: AccommodationTypeEnum.HOUSE,
        destinationId: 'b2c3d4e5-f6a7-4b8c-9d0e-1f2a3b4c5d6e'
    };
    const ownerId = 'c3d4e5f6-a7b8-4c9d-ae1f-2a3b4c5d6e7f';

    it('always emits policies with minNights: 1 even when no capacity field is sent', () => {
        // The draft defaults the minimum stay to 1 server-side; without this the
        // publish guard is unsatisfiable. HOS-2060 moved it into policies.
        const result = httpToDomainAccommodationCreateDraft(baseDraft, ownerId);
        expect(result.policies).toEqual({ minNights: 1 });
        expect(result.extraInfo).toEqual({});
    });

    it('adds only the present capacity fields to extraInfo', () => {
        const result = httpToDomainAccommodationCreateDraft(
            { ...baseDraft, maxGuests: 4, bedrooms: 2, bathrooms: 1 },
            ownerId
        );
        expect(result.extraInfo).toEqual({
            capacity: 4,
            bedrooms: 2,
            bathrooms: 1
        });
    });
});

describe('httpToDomainAccommodationCreateDraft — price currency default (H-167)', () => {
    const baseDraft = {
        name: 'Draft Hotel',
        summary: 'A short summary for the onboarding draft.',
        type: AccommodationTypeEnum.HOUSE,
        destinationId: 'b2c3d4e5-f6a7-4b8c-9d0e-1f2a3b4c5d6e'
    };
    const ownerId = 'c3d4e5f6-a7b8-4c9d-ae1f-2a3b4c5d6e7f';

    it('defaults currency to ARS when basePrice is sent without one', () => {
        const result = httpToDomainAccommodationCreateDraft(
            { ...baseDraft, basePrice: 30000 },
            ownerId
        );
        expect(result.price).toEqual({ price: 30000, currency: PriceCurrencyEnum.ARS });
    });

    it('keeps an explicit currency when both are sent', () => {
        const result = httpToDomainAccommodationCreateDraft(
            { ...baseDraft, basePrice: 30000, currency: PriceCurrencyEnum.USD },
            ownerId
        );
        expect(result.price).toEqual({ price: 30000, currency: PriceCurrencyEnum.USD });
    });

    it('leaves price undefined when neither basePrice nor currency is sent', () => {
        const result = httpToDomainAccommodationCreateDraft(baseDraft, ownerId);
        expect(result.price).toBeUndefined();
    });
});

describe('httpToDomainAccommodationUpdate — partial contactInfo (SPEC-229)', () => {
    it('does NOT inject an empty mobilePhone when only website is sent', () => {
        const result = httpToDomainAccommodationUpdate({ website: 'https://example.com' });
        expect(result.contactInfo).toEqual({ website: 'https://example.com' });
        expect(result.contactInfo && 'mobilePhone' in result.contactInfo).toBe(false);
    });

    it('emits only mobilePhone when only phone is sent', () => {
        const result = httpToDomainAccommodationUpdate({ phone: '+5491112345678' });
        expect(result.contactInfo).toEqual({ mobilePhone: '+5491112345678' });
    });
});

describe('httpToDomainAccommodationUpdate — partial socialNetworks (SPEC-229)', () => {
    it('emits only the provided handle', () => {
        const result = httpToDomainAccommodationUpdate({
            instagram: 'https://instagram.com/test'
        });
        expect(result.socialNetworks).toEqual({ instagram: 'https://instagram.com/test' });
    });
});

// ---------------------------------------------------------------------------
// HOS-113: poiId / poiSlug — HTTP schema parsing + search wiring
// ---------------------------------------------------------------------------

describe('AccommodationSearchHttpSchema — poiId/poiSlug (HOS-113)', () => {
    it('should accept a poiId query param', () => {
        const result = AccommodationSearchHttpSchema.safeParse({
            poiId: 'a1a1a1a1-a1a1-4a1a-8a1a-a1a1a1a1a1a1'
        });
        expect(result.success).toBe(true);
    });

    it('should accept a poiSlug query param', () => {
        const result = AccommodationSearchHttpSchema.safeParse({ poiSlug: 'autodromo-cdu' });
        expect(result.success).toBe(true);
    });
});

describe('httpToDomainAccommodationSearch — poiId/poiSlug (HOS-113)', () => {
    it('should map poiId through to the domain search object', () => {
        const httpParams = AccommodationSearchHttpSchema.parse({
            poiId: 'a1a1a1a1-a1a1-4a1a-8a1a-a1a1a1a1a1a1'
        });

        const result = httpToDomainAccommodationSearch(httpParams);

        expect(result.poiId).toBe('a1a1a1a1-a1a1-4a1a-8a1a-a1a1a1a1a1a1');
        expect(result.poiSlug).toBeUndefined();
    });

    it('should map poiSlug through to the domain search object', () => {
        const httpParams = AccommodationSearchHttpSchema.parse({ poiSlug: 'autodromo-cdu' });

        const result = httpToDomainAccommodationSearch(httpParams);

        expect(result.poiSlug).toBe('autodromo-cdu');
        expect(result.poiId).toBeUndefined();
    });

    it('should leave poiId and poiSlug undefined when neither is sent', () => {
        const httpParams = AccommodationSearchHttpSchema.parse({});

        const result = httpToDomainAccommodationSearch(httpParams);

        expect(result.poiId).toBeUndefined();
        expect(result.poiSlug).toBeUndefined();
    });
});

describe('accommodation search creation date filters (HOS-1987)', () => {
    it('parses and maps inclusive creation bounds from HTTP query params', () => {
        // Arrange
        const params = AccommodationSearchHttpSchema.parse({
            createdAfter: '2026-01-01T00:00:00.000Z',
            createdBefore: '2026-02-01T00:00:00.000Z'
        });

        // Act
        const domain = httpToDomainAccommodationSearch(params);

        // Assert
        expect(domain.createdAfter).toEqual(new Date('2026-01-01T00:00:00.000Z'));
        expect(domain.createdBefore).toEqual(new Date('2026-02-01T00:00:00.000Z'));
    });
});

// ---------------------------------------------------------------------------
// G7 smoke (H-112 / H-117 / H-121): minNights, exact address, SEO override.
//
// Every case here asserts the value reaches the DOMAIN object the mapper
// produces — not just that AccommodationUpdateHttpSchema.safeParse succeeds.
// A 200 from schema validation proves nothing about persistence; the mapper
// output is what the route hands to AccommodationService.update.
// ---------------------------------------------------------------------------

describe('AccommodationUpdateHttpSchema — minimum stay is a policy (H-112, HOS-2060)', () => {
    it('accepts policies.minNights and rejects values outside 1..365', () => {
        const parse = (minNights: number) =>
            AccommodationUpdateHttpSchema.partial().strict().safeParse({ policies: { minNights } })
                .success;
        expect(parse(3)).toBe(true);
        expect(parse(0)).toBe(false);
        expect(parse(400)).toBe(false);
    });

    it('no longer accepts the flat minNights field', () => {
        const result = AccommodationUpdateHttpSchema.partial().strict().safeParse({ minNights: 2 });
        expect(result.success).toBe(false);
    });

    it('passes policies.minNights through to the domain, never into extraInfo', () => {
        const result = httpToDomainAccommodationUpdate({ policies: { minNights: 2 }, bedrooms: 3 });
        expect(result.policies).toEqual({ minNights: 2 });
        expect(result.extraInfo).toEqual({ bedrooms: 3 });
    });
});

describe('AccommodationUpdateHttpSchema — exact address street/number/floor/apartment (H-117)', () => {
    it('accepts all four address fields', () => {
        const result = AccommodationUpdateHttpSchema.safeParse({
            street: 'Av. Belgrano',
            number: '123',
            floor: '4',
            apartment: 'B'
        });
        expect(result.success).toBe(true);
    });
});

describe('httpToDomainAccommodationUpdate — exact address reaches location (H-117)', () => {
    it('maps street/number/floor/apartment into location with no coordinates', () => {
        const result = httpToDomainAccommodationUpdate({
            street: 'Av. Belgrano',
            number: '123',
            floor: '4',
            apartment: 'B'
        });
        expect(result.location).toEqual({
            street: 'Av. Belgrano',
            number: '123',
            floor: '4',
            apartment: 'B'
        });
    });

    it('maps a lone street without requiring the other three', () => {
        const result = httpToDomainAccommodationUpdate({ street: 'Av. Belgrano' });
        expect(result.location).toEqual({ street: 'Av. Belgrano' });
    });

    it('still emits coordinates together with address fields when both are sent', () => {
        const result = httpToDomainAccommodationUpdate({
            latitude: -32.0,
            longitude: -58.0,
            street: 'Av. Belgrano'
        });
        expect(result.location).toEqual({
            coordinates: { lat: '-32', long: '-58' },
            street: 'Av. Belgrano'
        });
    });

    it('omits location entirely when no address or coordinate field is sent', () => {
        const result = httpToDomainAccommodationUpdate({ name: 'Hotel' });
        expect(result.location).toBeUndefined();
    });
});

describe('AccommodationUpdateHttpSchema — seoTitle/seoDescription (H-121)', () => {
    it('accepts valid seoTitle and seoDescription', () => {
        const result = AccommodationUpdateHttpSchema.safeParse({
            seoTitle: 'A'.repeat(30),
            seoDescription: 'B'.repeat(70)
        });
        expect(result.success).toBe(true);
    });

    it('rejects a seoTitle shorter than 30 chars', () => {
        const result = AccommodationUpdateHttpSchema.safeParse({ seoTitle: 'too short' });
        expect(result.success).toBe(false);
    });

    it('rejects a seoDescription shorter than 70 chars', () => {
        const result = AccommodationUpdateHttpSchema.safeParse({ seoDescription: 'too short' });
        expect(result.success).toBe(false);
    });

    // HOS-792: `''` is how the host editor clears a saved override. It is not a
    // short title — it is the absence of one — and rejecting it left a stored
    // value unremovable from every write surface there is.
    it('accepts an empty seoTitle as "clear the override"', () => {
        const result = AccommodationUpdateHttpSchema.safeParse({ seoTitle: '' });
        expect(result.success).toBe(true);
    });

    it('accepts an empty seoDescription as "clear the override"', () => {
        const result = AccommodationUpdateHttpSchema.safeParse({ seoDescription: '' });
        expect(result.success).toBe(true);
    });
});

describe('httpToDomainAccommodationUpdate — SEO override reaches seo (H-121)', () => {
    it('maps seoTitle alone into seo, without an emitted description', () => {
        const title = 'A'.repeat(30);
        const result = httpToDomainAccommodationUpdate({ seoTitle: title });
        expect(result.seo).toEqual({ title });
    });

    it('maps seoTitle and seoDescription together', () => {
        const title = 'A'.repeat(30);
        const description = 'B'.repeat(70);
        const result = httpToDomainAccommodationUpdate({
            seoTitle: title,
            seoDescription: description
        });
        expect(result.seo).toEqual({ title, description });
    });

    it('omits seo entirely when neither seoTitle nor seoDescription is sent', () => {
        const result = httpToDomainAccommodationUpdate({ name: 'Hotel' });
        expect(result.seo).toBeUndefined();
    });

    // The distinction the whole clearing path rests on: an ABSENT key leaves the
    // stored group untouched (`seo` is shallow-merged JSONB), while `''` must
    // travel all the way through as a value so it overwrites what is stored.
    it('carries an empty seoTitle through as a value, not as an omission', () => {
        const result = httpToDomainAccommodationUpdate({ seoTitle: '' });
        expect(result.seo).toEqual({ title: '' });
    });

    it('clears one field without disturbing the other', () => {
        const description = 'B'.repeat(70);
        const result = httpToDomainAccommodationUpdate({
            seoTitle: '',
            seoDescription: description
        });
        expect(result.seo).toEqual({ title: '', description });
    });
});

describe('AccommodationUpdateHttpSchema — undeclared fields still silently dropped (regression guard)', () => {
    it('strips a field the schema never declared instead of erroring', () => {
        // Guards the project-wide mapper-bypass trap this G7 change fixed for four
        // real fields: a key NOT declared on AccommodationUpdateHttpSchema must
        // still parse away silently (200, field discarded) — that pre-existing
        // behavior for genuinely undeclared keys must not change.
        const result = AccommodationUpdateHttpSchema.safeParse({
            name: 'Hotel',
            thisFieldWasNeverDeclared: 'should be dropped'
        });
        expect(result.success).toBe(true);
        expect(result.data && 'thisFieldWasNeverDeclared' in result.data).toBe(false);
    });
});

// ---------------------------------------------------------------------------
// HOS-3168: owner videos accept only YouTube / Vimeo / Dailymotion
// ---------------------------------------------------------------------------
describe('Accommodation owner videos — provider allowlist (HOS-3168)', () => {
    const FOREIGN_VIDEO = 'https://evil.example.com/video.mp4';
    const ALLOWED = [
        'https://www.youtube.com/watch?v=dQw4w9WgXcQ',
        'https://youtu.be/dQw4w9WgXcQ',
        'https://vimeo.com/123456789',
        'https://www.dailymotion.com/video/x7tgad0'
    ];

    const createWith = (media: unknown) =>
        AccommodationCreateHttpSchema.safeParse({ ...baseCreatePayload, media });
    const updateWith = (media: unknown) => AccommodationUpdateHttpSchema.safeParse({ media });

    it.each(ALLOWED)('accepts %s on create and update', (url) => {
        expect(createWith({ videos: [{ url }] }).success).toBe(true);
        expect(updateWith({ videos: [{ url }] }).success).toBe(true);
    });

    it('rejects a foreign video URL on CREATE with the provider message key', () => {
        const result = createWith({ videos: [{ url: FOREIGN_VIDEO }] });

        expect(result.success).toBe(false);
        expect(result.error?.issues[0]?.path).toEqual(['media', 'videos', 0, 'url']);
        expect(result.error?.issues[0]?.message).toBe(
            'zodError.common.media.video.url.providerNotAllowed'
        );
    });

    it('rejects a foreign video URL on UPDATE', () => {
        const result = updateWith({ videos: [{ url: FOREIGN_VIDEO }] });

        expect(result.success).toBe(false);
        expect(result.error?.issues[0]?.message).toBe(
            'zodError.common.media.video.url.providerNotAllowed'
        );
    });

    it('keeps serving a video already stored with a foreign URL, but rejects re-saving it (AC-3)', () => {
        // The allowlist governs WRITES only (owner decision D4: stored videos are
        // not deleted). The public read shape must still accept the legacy row,
        // otherwise the public detail would fail response validation or drop it.
        const stored = [{ url: FOREIGN_VIDEO, moderationState: 'APPROVED' }];

        const read = AccommodationPublicSchema.shape.videos.safeParse(stored);
        const resave = updateWith({ videos: [{ url: FOREIGN_VIDEO }] });

        expect(read.success).toBe(true);
        expect(read.data).toEqual(stored);
        expect(resave.success).toBe(false);
        expect(resave.error?.issues[0]?.message).toBe(
            'zodError.common.media.video.url.providerNotAllowed'
        );
    });

    it('rejects a non-http(s) video URL with the generic invalid key', () => {
        const result = updateWith({ videos: [{ url: 'javascript:alert(1)' }] });

        expect(result.success).toBe(false);
        expect(result.error?.issues[0]?.message).toBe('zodError.common.media.video.url.invalid');
    });

    it('drops a caller moderationState and the converter stamps APPROVED', () => {
        const parsed = AccommodationUpdateHttpSchema.parse({
            media: { videos: [{ url: ALLOWED[0], moderationState: 'REJECTED' }] }
        });

        expect(parsed.media?.videos?.[0]).not.toHaveProperty('moderationState');
        expect(httpToDomainAccommodationUpdate(parsed).videos?.[0]?.moderationState).toBe(
            'APPROVED'
        );
    });
});
