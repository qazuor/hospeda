/**
 * @file venue-consolidated.config.ts
 * Consolidated section configuration for the venue entity.
 *
 * Assembles the shared listing sections (identity + operational) and injects
 * a venue-specific section in between that covers:
 *   - type (VenueTypeEnum SELECT)
 *   - businessLines (catalog-driven, required when the vertical offers a choice)
 *   - priceRange (PriceRangeEnum SELECT, optional)
 *
 * The online-menu link is NOT part of this form (HOS-1874): it belongs to the
 * paid menu section and is managed through the owner surface, not the admin.
 * Nor does the form expose the nightlife section, whose fields the owner edits.
 *
 * Used by both the view/edit flow (`EntityPageBase`) and the create flow
 * (`EntityCreatePageBase`).
 */

import type { useTranslations } from '@repo/i18n';
import { PermissionEnum, PriceRangeEnum, VenueTypeEnum } from '@repo/schemas';
import { FieldTypeEnum, LayoutTypeEnum } from '@/components/entity-form/enums/form-config.enums';
import type {
    ConsolidatedEntityConfig,
    ConsolidatedFieldConfig,
    ConsolidatedSectionConfig
} from '@/features/accommodations/types/consolidated-config.types';
import {
    createListingIdentitySection,
    createListingOperationalSection,
    createListingPoliciesSection
} from '@/features/listing';
import { createListingAddressFields } from '@/features/listing/config/listingAddressFields';
import { getVenueBusinessLineOptions, hasBusinessLineChoice } from './venue-business-lines';

// ---------------------------------------------------------------------------
// Venue-specific field options
// ---------------------------------------------------------------------------

/** SELECT options for the venue type field. */
const VENUE_TYPE_OPTIONS = Object.values(VenueTypeEnum).map((value) => ({
    value,
    labelKey: `admin-entities.venue.types.${value}`
}));

/** SELECT options for the price-range tier field. */
const PRICE_RANGE_OPTIONS = [
    { value: PriceRangeEnum.BUDGET, label: 'Económico ($)' },
    { value: PriceRangeEnum.MID, label: 'Intermedio ($$)' },
    { value: PriceRangeEnum.HIGH, label: 'Elevado ($$$)' },
    { value: PriceRangeEnum.PREMIUM, label: 'Premium ($$$$)' }
] as const;

// ---------------------------------------------------------------------------
// Venue-specific section
// ---------------------------------------------------------------------------

/**
 * Builds the venue-specific section that sits between the shared
 * identity and operational sections.
 *
 * Fields:
 *  - `type`         — Venue sub-category (SELECT, required).
 *  - `businessLines` — Catalog-driven lines (required when offered).
 *  - `priceRange`   — Price-range tier (SELECT, optional).
 *
 * @returns A `ConsolidatedSectionConfig` for venue-specific fields.
 */
function createVenueSpecificSection(
    t: ReturnType<typeof useTranslations>['t']
): ConsolidatedSectionConfig {
    const businessLineOptions = getVenueBusinessLineOptions({ t });
    // The catalog decides whether the venue vertical offers a choice at all.
    const businessLinesFields: ConsolidatedFieldConfig[] = hasBusinessLineChoice({
        options: businessLineOptions
    })
        ? [
              {
                  id: 'businessLines',
                  type: FieldTypeEnum.BUSINESS_LINES,
                  required: true,
                  modes: ['view', 'edit', 'create'],
                  label: t('venue.owner.businessLines.legend'),
                  permissions: {
                      view: [PermissionEnum.VENUE_VIEW_ALL],
                      edit: [PermissionEnum.VENUE_EDIT_ALL]
                  },
                  typeConfig: {
                      vertical: 'venue',
                      typeFieldId: 'type'
                  },
                  // View mode reuses the generic multi-select renderer, which
                  // joins the selected labels; the catalog options carry them.
                  modeConfig: {
                      view: {
                          type: FieldTypeEnum.SELECT_MULTIPLE,
                          typeConfig: { options: businessLineOptions }
                      }
                  }
              }
          ]
        : [];
    return {
        id: 'venue-specific',
        title: 'Detalles de Gastronomía',
        description: 'Tipo de establecimiento y rango de precios',
        layout: LayoutTypeEnum.GRID,
        modes: ['view', 'edit', 'create'],
        permissions: {
            view: [PermissionEnum.VENUE_VIEW_ALL],
            edit: [PermissionEnum.VENUE_EDIT_ALL]
        },
        fields: [
            {
                id: 'type',
                type: FieldTypeEnum.SELECT,
                required: true,
                modes: ['view', 'edit', 'create'],
                label: 'Tipo de Establecimiento',
                descriptionForValue: (value) =>
                    typeof value === 'string' &&
                    Object.values(VenueTypeEnum).includes(value as VenueTypeEnum)
                        ? t(`admin-entities.venue.typeDescriptions.${value as VenueTypeEnum}`)
                        : undefined,
                placeholder: 'Seleccioná el tipo…',
                permissions: {
                    view: [PermissionEnum.VENUE_VIEW_ALL],
                    edit: [PermissionEnum.VENUE_EDIT_ALL]
                },
                typeConfig: {
                    // TYPE-WORKAROUND: option constant is a readonly tuple; SelectFieldConfig expects a mutable array.
                    options: VENUE_TYPE_OPTIONS.map(({ value, labelKey }) => ({
                        value,
                        label: t(labelKey as `admin-entities.venue.types.${VenueTypeEnum}`)
                    }))
                }
            },
            ...businessLinesFields,
            {
                id: 'priceRange',
                type: FieldTypeEnum.SELECT,
                required: false,
                modes: ['view', 'edit', 'create'],
                label: 'Rango de Precios',
                description: 'Nivel de precios del establecimiento',
                placeholder: 'Seleccioná el rango…',
                permissions: {
                    view: [PermissionEnum.VENUE_VIEW_ALL],
                    edit: [PermissionEnum.VENUE_EDIT_ALL]
                },
                typeConfig: {
                    // TYPE-WORKAROUND: option constant is a readonly tuple; SelectFieldConfig expects a mutable array.
                    options: PRICE_RANGE_OPTIONS as unknown as {
                        value: string;
                        label: string;
                    }[]
                }
            }
        ]
    };
}

// ---------------------------------------------------------------------------
// Venue location section (HOS-2189)
// ---------------------------------------------------------------------------

const VENUE_LOCATION_PERMISSIONS: {
    view: PermissionEnum[];
    edit: PermissionEnum[];
} = {
    view: [PermissionEnum.VENUE_VIEW_ALL],
    edit: [PermissionEnum.VENUE_EDIT_ALL]
};

/**
 * Builds the venue postal-address section: the same `location` shape and field
 * bounds as an accommodation (`@repo/schemas` `PostalAddressSchema`).
 *
 * The geographic context (city, department) is NOT a field: it comes from the
 * destination chosen in the identity section, exactly as for accommodations.
 *
 * @returns A `ConsolidatedSectionConfig` for the address fields.
 */
function createVenueLocationSection(
    t: ReturnType<typeof useTranslations>['t']
): ConsolidatedSectionConfig {
    return {
        id: 'venue-location',
        title: t('admin-entities.fields.venueLocation.title'),
        description: t('admin-entities.fields.venueLocation.description'),
        layout: LayoutTypeEnum.GRID,
        modes: ['view', 'edit', 'create'],
        permissions: VENUE_LOCATION_PERMISSIONS,
        fields: [
            ...createListingAddressFields({ t, permissions: VENUE_LOCATION_PERMISSIONS }).fields,
            {
                id: 'location.coordinates',
                type: FieldTypeEnum.COORDINATES,
                required: false,
                modes: ['view', 'edit', 'create'],
                label: t('admin-entities.fields.listingCoordinates.label'),
                description: t('admin-entities.fields.listingCoordinates.description'),
                permissions: VENUE_LOCATION_PERMISSIONS,
                typeConfig: {
                    type: 'COORDINATES',
                    // HOS-806: the city comes from the selected destination, so
                    // the search cannot land in another town.
                    addressFields: {
                        street: 'location.street',
                        number: 'location.number',
                        destinationId: 'destinationId'
                    },
                    geocodingCountryCodes: ['ar'],
                    // HOS-4511: a venue's public map is exact (HOS-2189), not
                    // an approximate area.
                    hidePrivacyNotice: true
                }
            }
        ]
    };
}

// ---------------------------------------------------------------------------
// Public factory
// ---------------------------------------------------------------------------

/**
 * Creates the complete consolidated configuration for the venue entity.
 *
 * Section order:
 *  1. Listing identity section (shared — name, slug, summary, description, …)
 *  2. Venue-specific section (type, businessLines, priceRange)
 *  3. Venue location section (street, number, floor, apartment, coordinates)
 *  4. Listing policies and operational sections (shared — contact, social, media, hours, …)
 *
 * Used by `EntityCreatePageBase` (create flow) and `EntityPageBase`
 * (view/edit flow).
 *
 * @param t - Translation function from `useTranslations()`
 * @returns Consolidated entity configuration for the venue entity.
 */
export const createVenueConsolidatedConfig = (
    t: ReturnType<typeof useTranslations>['t']
): ConsolidatedEntityConfig => ({
    sections: [
        createListingIdentitySection('venue', t),
        createVenueSpecificSection(t),
        createVenueLocationSection(t),
        createListingPoliciesSection({ vertical: 'venue', t }).section,
        createListingOperationalSection('venue')
    ],
    metadata: {
        title: t('admin-entities.entities.venue.singular'),
        description: t('admin-entities.entities.venue.description'),
        entityName: t('admin-entities.entities.venue.singular'),
        entityNamePlural: t('admin-entities.entities.venue.plural')
    }
});
