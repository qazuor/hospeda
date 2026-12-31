/**
 * @file venue-consolidated.config.test.ts
 * Unit tests for the venue consolidated entity config (SPEC-239 T-059).
 *
 * Covers:
 *  - createVenueConsolidatedConfig returns at least 3 sections
 *  - Includes a venue-specific section with the type, businessLines and priceRange fields
 *  - The online-menu link is absent from view, edit and create (HOS-1874)
 *  - No nightlife-section field is exposed by the form (HOS-1874)
 *  - listing-identity section is present
 *  - listing-operational section is present
 *  - Metadata has entityName / entityNamePlural
 *  - All sections have an id, title, modes, fields
 *  - type field is marked required
 *  - priceRange field is optional
 */

import { LISTING_SECTIONS, PermissionEnum, VenueTypeEnum } from '@repo/schemas';
import { describe, expect, it } from 'vitest';
import { FieldTypeEnum } from '@/components/entity-form/enums/form-config.enums';
import { filterSectionsByMode } from '@/components/entity-form/utils/section-filter.utils';
import { createVenueConsolidatedConfig } from '../config/venue-consolidated.config';

// ---------------------------------------------------------------------------
// Helpers
// ---------------------------------------------------------------------------

const t = (key: string) => key;

// ---------------------------------------------------------------------------
// Tests
// ---------------------------------------------------------------------------

describe('createVenueConsolidatedConfig', () => {
    it('should return at least 3 sections', () => {
        const config = createVenueConsolidatedConfig(t);
        expect(config.sections.length).toBeGreaterThanOrEqual(3);
    });

    it('should include a venue-specific section', () => {
        const config = createVenueConsolidatedConfig(t);
        const specificSection = config.sections.find((s) => s.id === 'venue-specific');
        expect(specificSection).toBeDefined();
    });

    it('venue-specific section should include a "type" field', () => {
        const config = createVenueConsolidatedConfig(t);
        const section = config.sections.find((s) => s.id === 'venue-specific');
        const typeField = section?.fields.find((f) => f.id === 'type');
        expect(typeField).toBeDefined();
    });

    it('"type" field should be required', () => {
        const config = createVenueConsolidatedConfig(t);
        const section = config.sections.find((s) => s.id === 'venue-specific');
        const typeField = section?.fields.find((f) => f.id === 'type');
        expect(typeField?.required).toBe(true);
    });

    it('venue-specific section should include a "priceRange" field', () => {
        const config = createVenueConsolidatedConfig(t);
        const section = config.sections.find((s) => s.id === 'venue-specific');
        const field = section?.fields.find((f) => f.id === 'priceRange');
        expect(field).toBeDefined();
    });

    it('"priceRange" field should NOT be required', () => {
        const config = createVenueConsolidatedConfig(t);
        const section = config.sections.find((s) => s.id === 'venue-specific');
        const field = section?.fields.find((f) => f.id === 'priceRange');
        expect(field?.required).toBeFalsy();
    });

    it('does not expose an online-menu field in any mode (HOS-1874)', () => {
        const config = createVenueConsolidatedConfig(t);
        for (const mode of ['view', 'edit', 'create'] as const) {
            const ids = filterSectionsByMode(config.sections, mode).flatMap((section) =>
                section.fields.map((field) => field.id)
            );
            expect(ids).not.toContain('menuUrl');
        }
    });

    it('does not expose any field of the nightlife section (HOS-1874)', () => {
        const config = createVenueConsolidatedConfig(t);
        const nightInfo = LISTING_SECTIONS.venue.find((entry) => entry.id === 'nightInfo');
        const nightInfoFields: readonly string[] = nightInfo ? [...nightInfo.fields] : [];
        expect(nightInfoFields.length).toBeGreaterThan(0);

        const configuredIds = config.sections.flatMap((section) =>
            section.fields.map((field) => field.id)
        );
        for (const id of configuredIds) {
            expect(nightInfoFields).not.toContain(id);
        }
    });

    it('exposes the postal address in every mode with the accommodation bounds (HOS-2189)', () => {
        const config = createVenueConsolidatedConfig(t);
        const section = config.sections.find((s) => s.id === 'venue-location');
        expect(section).toBeDefined();
        expect(section?.modes).toEqual(['view', 'edit', 'create']);
        expect(section?.fields.map((field) => field.id)).toEqual([
            'location.street',
            'location.number',
            'location.floor',
            'location.apartment',
            'location.coordinates'
        ]);
        const street = section?.fields.find((field) => field.id === 'location.street');
        expect(street?.typeConfig).toMatchObject({ minLength: 2, maxLength: 50 });
        for (const field of section?.fields ?? []) {
            expect(field.required).toBeFalsy();
        }
    });

    it('geocodes with the city of the selected destination, on create too (HOS-806)', () => {
        const config = createVenueConsolidatedConfig(t);
        const map = config.sections
            .find((s) => s.id === 'venue-location')
            ?.fields.find((field) => field.id === 'location.coordinates');

        expect(map?.typeConfig).toMatchObject({
            addressFields: { destinationId: 'destinationId' }
        });
    });

    it('hides the «only an approximate area is shown» notice: the public map is exact (HOS-4511)', () => {
        const config = createVenueConsolidatedConfig(t);
        const map = config.sections
            .find((s) => s.id === 'venue-location')
            ?.fields.find((field) => field.id === 'location.coordinates');

        expect(map?.typeConfig).toMatchObject({ hidePrivacyNotice: true });
    });

    it('takes every location label from i18n (HOS-806)', () => {
        const config = createVenueConsolidatedConfig(t);
        const section = config.sections.find((s) => s.id === 'venue-location');

        for (const text of [
            section?.title,
            section?.description,
            ...(section?.fields ?? []).flatMap((field) => [field.label, field.description])
        ]) {
            expect(text).toMatch(/^admin-entities\.fields\./);
        }
    });

    it('should include metadata with entityName and entityNamePlural', () => {
        const config = createVenueConsolidatedConfig(t);
        expect(config.metadata?.entityName).toBeTruthy();
        expect(config.metadata?.entityNamePlural).toBeTruthy();
    });

    it('all sections should have a non-empty id', () => {
        const config = createVenueConsolidatedConfig(t);
        for (const section of config.sections) {
            expect(section.id).toBeTruthy();
        }
    });

    it('all sections should have at least one mode', () => {
        const config = createVenueConsolidatedConfig(t);
        for (const section of config.sections) {
            expect(section.modes?.length).toBeGreaterThan(0);
        }
    });

    it('all sections should have at least one field', () => {
        const config = createVenueConsolidatedConfig(t);
        for (const section of config.sections) {
            expect(section.fields.length).toBeGreaterThan(0);
        }
    });

    it('type field should have select options for all venue types', () => {
        const config = createVenueConsolidatedConfig(t);
        const section = config.sections.find((s) => s.id === 'venue-specific');
        const typeField = section?.fields.find((f) => f.id === 'type');
        const options = (typeField?.typeConfig as { options?: { value: string }[] })?.options ?? [];
        const values = options.map((o) => o.value);
        expect(values).toHaveLength(Object.values(VenueTypeEnum).length);
        expect([...values].sort()).toEqual([...Object.values(VenueTypeEnum)].sort());
    });

    it('priceRange field should have select options for all price ranges', () => {
        const config = createVenueConsolidatedConfig(t);
        const section = config.sections.find((s) => s.id === 'venue-specific');
        const field = section?.fields.find((f) => f.id === 'priceRange');
        const options = (field?.typeConfig as { options?: { value: string }[] })?.options ?? [];
        const values = options.map((o) => o.value);
        expect(values).toContain('BUDGET');
        expect(values).toContain('MID');
        expect(values).toContain('HIGH');
        expect(values).toContain('PREMIUM');
    });
});

describe('createVenueConsolidatedConfig — business lines (HOS-1873)', () => {
    const venueSpecific = () =>
        createVenueConsolidatedConfig(t).sections.find((s) => s.id === 'venue-specific');

    it('declares the businessLines field in the venue-specific section', () => {
        const field = venueSpecific()?.fields.find((f) => f.id === 'businessLines');
        expect(field).toBeDefined();
        expect(field?.type).toBe(FieldTypeEnum.BUSINESS_LINES);
        expect(field?.required).toBe(true);
        expect(field?.typeConfig).toEqual({ vertical: 'venue', typeFieldId: 'type' });
    });

    it('renders BUSINESS_LINES in edit and create, and SELECT_MULTIPLE in view', () => {
        const config = createVenueConsolidatedConfig(t);

        const editField = filterSectionsByMode(config.sections, 'edit')
            .find((s) => s.id === 'venue-specific')
            ?.fields.find((f) => f.id === 'businessLines');
        expect(editField?.type).toBe(FieldTypeEnum.BUSINESS_LINES);

        const createField = filterSectionsByMode(config.sections, 'create')
            .find((s) => s.id === 'venue-specific')
            ?.fields.find((f) => f.id === 'businessLines');
        expect(createField?.type).toBe(FieldTypeEnum.BUSINESS_LINES);

        const viewField = filterSectionsByMode(config.sections, 'view')
            .find((s) => s.id === 'venue-specific')
            ?.fields.find((f) => f.id === 'businessLines');
        expect(viewField?.type).toBe(FieldTypeEnum.SELECT_MULTIPLE);
        const options =
            (viewField?.typeConfig as { options?: { value: string }[] } | undefined)?.options ?? [];
        expect(options).toHaveLength(2);
    });

    it('gates editing on VENUE_EDIT_ALL, like the type field', () => {
        const field = venueSpecific()?.fields.find((f) => f.id === 'businessLines');
        expect(field?.permissions?.edit).toEqual([PermissionEnum.VENUE_EDIT_ALL]);
    });
});

describe('createVenueConsolidatedConfig — owner field (HOS-1385)', () => {
    it('ownerId is required and offered in create mode, so the create form can be submitted', () => {
        const config = createVenueConsolidatedConfig(t);
        const ownerField = config.sections
            .find((s) => s.id === 'listing-identity')
            ?.fields.find((f) => f.id === 'ownerId');
        expect(ownerField?.required).toBe(true);
        expect(ownerField?.modes).toEqual(expect.arrayContaining(['view', 'edit', 'create']));
    });

    it('ownerId copy comes from i18n keys, not hardcoded text, so create mode is localized', () => {
        const config = createVenueConsolidatedConfig(t);
        const ownerField = config.sections
            .find((s) => s.id === 'listing-identity')
            ?.fields.find((f) => f.id === 'ownerId');
        expect(ownerField?.label).toBe('fields.listingOwnerId.label');
        expect(ownerField?.description).toBe('fields.listingOwnerId.description');
        expect(ownerField?.placeholder).toBe('fields.listingOwnerId.placeholder');
    });

    it('the create-mode form renders the ownerId field', () => {
        const config = createVenueConsolidatedConfig(t);
        const createSections = filterSectionsByMode(config.sections, 'create');
        const ids = createSections.flatMap((s) => s.fields.map((f) => f.id));
        expect(ids).toContain('ownerId');
    });
});

describe('createVenueConsolidatedConfig — contact keys (HOS-3881)', () => {
    const operational = () =>
        createVenueConsolidatedConfig(t).sections.find((s) => s.id === 'listing-operational');

    it('phone and email use the schema keys mobilePhone and workEmail', () => {
        const section = operational();
        expect(section).toBeDefined();
        const phone = section?.fields.find((f) => f.id === 'contactInfo.mobilePhone');
        const email = section?.fields.find((f) => f.id === 'contactInfo.workEmail');
        expect(phone).toBeDefined();
        expect(email).toBeDefined();
        expect(phone?.label).toBe('Teléfono');
        expect(email?.label).toBe('Email');
    });

    it('the obsolete keys contactInfo.phone and contactInfo.email are gone', () => {
        const ids = operational()?.fields.map((f) => f.id) ?? [];
        expect(ids).not.toContain('contactInfo.phone');
        expect(ids).not.toContain('contactInfo.email');
    });

    it('both fields are offered in view, edit and create so the save reaches the API', () => {
        const config = createVenueConsolidatedConfig(t);
        for (const mode of ['view', 'edit', 'create'] as const) {
            const ids = filterSectionsByMode(config.sections, mode)
                .find((s) => s.id === 'listing-operational')
                ?.fields.map((f) => f.id);
            expect(ids).toContain('contactInfo.mobilePhone');
            expect(ids).toContain('contactInfo.workEmail');
        }
    });
});

describe('createVenueConsolidatedConfig — amenity and feature write keys (HOS-3884)', () => {
    const operational = () =>
        createVenueConsolidatedConfig(t).sections.find((s) => s.id === 'listing-operational');

    it('uses the junction write keys amenityIds and featureIds, like accommodations', () => {
        const section = operational();
        const amenities = section?.fields.find((f) => f.id === 'amenityIds');
        const features = section?.fields.find((f) => f.id === 'featureIds');
        expect(amenities).toBeDefined();
        expect(features).toBeDefined();
        expect(amenities?.type).toBe(FieldTypeEnum.AMENITY_SELECT);
        expect(features?.type).toBe(FieldTypeEnum.FEATURE_SELECT);
    });

    it('the non-write keys amenities and features are gone', () => {
        const ids = operational()?.fields.map((f) => f.id) ?? [];
        expect(ids).not.toContain('amenities');
        expect(ids).not.toContain('features');
    });

    it('both are offered in edit and create so the save reaches the API', () => {
        const config = createVenueConsolidatedConfig(t);
        for (const mode of ['edit', 'create'] as const) {
            const ids = filterSectionsByMode(config.sections, mode)
                .find((s) => s.id === 'listing-operational')
                ?.fields.map((f) => f.id);
            expect(ids).toContain('amenityIds');
            expect(ids).toContain('featureIds');
        }
    });
});
