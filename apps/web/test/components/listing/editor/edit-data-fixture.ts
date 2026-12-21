/**
 * @file edit-data-fixture.ts
 * @description Shared `ListingEditData` builder for the listing editor
 * section tests (HOS-258).
 *
 * Every section receives the WHOLE form-state object and reads only its own
 * slice, mirroring the accommodation editor's contract. A single builder keeps
 * each section test focused on its own fields instead of restating eighteen
 * unrelated ones.
 *
 * @module test/components/listing/editor/edit-data-fixture
 */
import type { ListingEditData } from '../../../../src/components/listing/editor/listing-edit-data';

const blankI18n = () => ({ es: '', en: '', pt: '' });

/**
 * Build a `ListingEditData` with sensible empty defaults.
 *
 * @param overrides - Fields to override on top of the empty baseline
 * @returns A complete, type-checked form-state object
 */
export function buildEditData(overrides: Partial<ListingEditData> = {}): ListingEditData {
    return {
        name: '',
        destinationId: '',
        additionalDestinationIds: [],
        description: '',
        listingType: 'RESTAURANT',
        businessLines: ['food'],
        summary: '',
        richDescription: '',
        contact: { mobilePhone: '', workPhone: '', workEmail: '', website: '' },
        location: { street: '', number: '', floor: '', apartment: '', lat: '', long: '' },
        social: {
            facebook: '',
            instagram: '',
            twitter: '',
            tiktok: '',
            youtube: '',
            linkedIn: ''
        },
        openingHours: null,
        priceRange: '',
        isPriceOnRequest: false,
        priceFrom: null,
        priceUnit: '',
        entryKind: '',
        entryNoteI18n: blankI18n(),
        entryPriceFrom: null,
        entryPriceUpdatedAt: null,
        // HOS-2060: every house rule, night ones included, lives here.
        policies: {},
        amenityIds: new Set<string>(),
        featureIds: new Set<string>(),
        refreshSlugFromName: false,
        ...overrides
    };
}
