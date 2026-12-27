/**
 * @file experience-consolidated.config.ts
 * Consolidated section configuration for the experience entity (SPEC-240 T-028).
 *
 * Assembles the shared listing sections (identity + operational) and injects
 * an experience-specific section in between that covers:
 *   - type (ExperienceTypeEnum SELECT)
 *   - priceFrom (NUMBER, optional — base price in centavos)
 *   - priceUnit (SELECT, optional — per_day | per_hour | per_person | per_group)
 *   - isPriceOnRequest (BOOLEAN, optional)
 *
 * plus a meeting-point section (HOS-1048) covering where the experience starts:
 *   - meetingPoint (TEXT, optional — address or landmark)
 *   - meetingPointLat / meetingPointLong (NUMBER, optional — WGS84 degrees)
 *
 * plus a practical-details section (HOS-898 / HOS-1047 / HOS-1056):
 *   - durationMinutes (NUMBER, optional — total minutes)
 *   (cancellation and private groups moved to the house-rules section,
 *   `policies.cancellation` / `policies.privateGroups`, HOS-2060)
 *
 * The two HOS-1046 checklists (`whatToBring` / `requirements`) are absent on
 * purpose — see {@link createPracticalDetailsSection} for why a `text[]` has no
 * safe control here.
 *
 * Used by both the view/edit flow (`EntityPageBase`) and the create flow
 * (`EntityCreatePageBase`).
 */

import type { useTranslations } from '@repo/i18n';
import {
    EXPERIENCE_MAX_ADDITIONAL_DESTINATIONS,
    ExperienceTypeEnum,
    MAX_EXPERIENCE_DURATION_MINUTES,
    PermissionEnum
} from '@repo/schemas';
import { FieldTypeEnum, LayoutTypeEnum } from '@/components/entity-form/enums/form-config.enums';
import type {
    ConsolidatedEntityConfig,
    ConsolidatedSectionConfig
} from '@/features/accommodations/types/consolidated-config.types';
import {
    createListingIdentitySection,
    createListingOperationalSection,
    createListingPoliciesSection
} from '@/features/listing';
import { createListingAddressFields } from '@/features/listing/config/listingAddressFields';

// ---------------------------------------------------------------------------
// Experience-specific field options
// ---------------------------------------------------------------------------

/** SELECT options for the experience type field. */
const EXPERIENCE_TYPE_OPTIONS = [
    { value: ExperienceTypeEnum.CAR_RENTAL, label: 'Alquiler de autos' },
    { value: ExperienceTypeEnum.BIKE_RENTAL, label: 'Alquiler de bicicletas' },
    { value: ExperienceTypeEnum.KAYAK_RENTAL, label: 'Alquiler de kayak' },
    { value: ExperienceTypeEnum.QUAD_RENTAL, label: 'Alquiler de cuadriciclos' },
    { value: ExperienceTypeEnum.TOUR_GUIDE, label: 'Guía turístico' },
    { value: ExperienceTypeEnum.GUIDED_VISIT, label: 'Visita guiada' },
    { value: ExperienceTypeEnum.EXCURSION, label: 'Excursión' },
    { value: ExperienceTypeEnum.BOAT_TRIP, label: 'Paseo en lancha' },
    { value: ExperienceTypeEnum.FISHING_CHARTER, label: 'Pesca deportiva' },
    { value: ExperienceTypeEnum.BIRD_WATCHING, label: 'Avistamiento de aves' },
    { value: ExperienceTypeEnum.CULTURAL_TOUR, label: 'Tour cultural' },
    { value: ExperienceTypeEnum.WINE_TASTING, label: 'Degustación de vinos' },
    { value: ExperienceTypeEnum.OUTDOOR_ADVENTURE, label: 'Aventura al aire libre' },
    { value: ExperienceTypeEnum.OTHER, label: 'Otro' }
] as const;

/** SELECT options for the price unit field. */
const PRICE_UNIT_OPTIONS = [
    { value: 'per_day', label: 'Por día' },
    { value: 'per_hour', label: 'Por hora' },
    { value: 'per_person', label: 'Por persona' },
    { value: 'per_group', label: 'Por grupo' }
] as const;

// ---------------------------------------------------------------------------
// Experience-specific section
// ---------------------------------------------------------------------------

/**
 * Builds the experience-specific section that sits between the shared
 * identity and operational sections.
 *
 * Fields:
 *  - `type`             — Experience sub-category (SELECT, required).
 *  - `priceFrom`        — Base price in centavos (NUMBER, optional).
 *  - `priceUnit`        — Billing unit (SELECT, optional).
 *  - `isPriceOnRequest` — Shows "Consultar precio" instead of amount (BOOLEAN, optional).
 *  - `additionalDestinationIds` — Extra destinations besides the primary one
 *    (DESTINATION_SELECT multiple, optional, max {@link EXPERIENCE_MAX_ADDITIONAL_DESTINATIONS}, HOS-2640).
 *
 * @param t - Translation function.
 * @returns A `ConsolidatedSectionConfig` for experience-specific fields.
 */
function createExperienceSpecificSection(
    t: ReturnType<typeof useTranslations>['t']
): ConsolidatedSectionConfig {
    return {
        id: 'experience-specific',
        title: 'Detalles de Experiencia',
        description: 'Tipo de actividad y precios',
        layout: LayoutTypeEnum.GRID,
        modes: ['view', 'edit', 'create'],
        permissions: {
            view: [PermissionEnum.EXPERIENCE_VIEW_ALL],
            edit: [PermissionEnum.EXPERIENCE_EDIT_ALL]
        },
        fields: [
            {
                id: 'type',
                type: FieldTypeEnum.SELECT,
                required: true,
                modes: ['view', 'edit', 'create'],
                label: 'Tipo de Experiencia',
                description: 'Categoría de la actividad turística',
                placeholder: 'Seleccioná el tipo…',
                permissions: {
                    view: [PermissionEnum.EXPERIENCE_VIEW_ALL],
                    edit: [PermissionEnum.EXPERIENCE_EDIT_ALL]
                },
                typeConfig: {
                    // TYPE-WORKAROUND: option constant is a readonly tuple; SelectFieldConfig expects a mutable array.
                    options: EXPERIENCE_TYPE_OPTIONS as unknown as {
                        value: string;
                        label: string;
                    }[]
                }
            },
            {
                id: 'priceUnit',
                type: FieldTypeEnum.SELECT,
                required: false,
                modes: ['view', 'edit', 'create'],
                label: 'Unidad de Precio',
                description: 'Cómo se cobra la experiencia',
                placeholder: 'Seleccioná la unidad…',
                permissions: {
                    view: [PermissionEnum.EXPERIENCE_VIEW_ALL],
                    edit: [PermissionEnum.EXPERIENCE_EDIT_ALL]
                },
                typeConfig: {
                    // TYPE-WORKAROUND: option constant is a readonly tuple; SelectFieldConfig expects a mutable array.
                    options: PRICE_UNIT_OPTIONS as unknown as {
                        value: string;
                        label: string;
                    }[]
                }
            },
            {
                id: 'priceFrom',
                type: FieldTypeEnum.NUMBER,
                required: false,
                modes: ['view', 'edit', 'create'],
                label: 'Precio Base (centavos)',
                description:
                    'Precio en centavos (ej: 150000 = $1500,00). Ignorado si "Consultar precio" está activo.',
                placeholder: '0',
                permissions: {
                    view: [PermissionEnum.EXPERIENCE_VIEW_ALL],
                    edit: [PermissionEnum.EXPERIENCE_EDIT_ALL]
                },
                typeConfig: {
                    min: 0,
                    step: 100
                }
            },
            {
                id: 'isPriceOnRequest',
                type: FieldTypeEnum.SWITCH,
                required: false,
                modes: ['view', 'edit', 'create'],
                label: 'Consultar precio',
                description: 'Cuando está activo muestra "Consultar precio" en lugar del monto.',
                permissions: {
                    view: [PermissionEnum.EXPERIENCE_VIEW_ALL],
                    edit: [PermissionEnum.EXPERIENCE_EDIT_ALL]
                },
                typeConfig: {}
            },
            {
                // HOS-2640: extra destinations besides the primary `destinationId`.
                // The read API exposes `additionalDestinations[{ id, name, slug }]`;
                // `useExperiencePage` maps it to this id array before the form opens.
                id: 'additionalDestinationIds',
                type: FieldTypeEnum.DESTINATION_SELECT,
                required: false,
                modes: ['view', 'edit', 'create'],
                label: t('fields.experienceAdditionalDestinationIds.label'),
                description: t('fields.experienceAdditionalDestinationIds.description').replace(
                    '{max}',
                    String(EXPERIENCE_MAX_ADDITIONAL_DESTINATIONS)
                ),
                placeholder: t('fields.experienceAdditionalDestinationIds.placeholder'),
                permissions: {
                    view: [PermissionEnum.EXPERIENCE_VIEW_ALL],
                    edit: [PermissionEnum.EXPERIENCE_EDIT_ALL]
                },
                typeConfig: {
                    multiple: true,
                    searchMode: 'client',
                    minCharToSearch: 1,
                    showAvatar: false,
                    clearable: true,
                    maxItems: EXPERIENCE_MAX_ADDITIONAL_DESTINATIONS
                }
            }
        ]
    };
}

// ---------------------------------------------------------------------------
// Meeting-point section (HOS-1048)
// ---------------------------------------------------------------------------

/**
 * Builds the meeting-point section (HOS-1048, map and address since HOS-806):
 *
 *  - `meetingPoint`     — where the experience starts, free text.
 *  - `location.*`       — optional postal address (street, number, floor,
 *                         apartment); no coordinates of its own.
 *  - `meetingPointLat`  — the COORDINATES field, which reads and writes the two
 *                         number columns `meetingPointLat`/`meetingPointLong`.
 *
 * All are optional and independent; clearing the map leaves no pin.
 *
 * The permissions are the ordinary listing ones. There is NO entitlement gate
 * here and there must not be one: the owner decided (2026-09-01) that the
 * meeting point is ficha data available from the basic tier. Only the public
 * map that draws these coordinates is paid (HOS-1049).
 *
 * @param t - Translation function.
 * @returns A `ConsolidatedSectionConfig` for the meeting-point fields.
 */
function createMeetingPointSection(
    t: ReturnType<typeof useTranslations>['t']
): ConsolidatedSectionConfig {
    const permissions = {
        view: [PermissionEnum.EXPERIENCE_VIEW_ALL],
        edit: [PermissionEnum.EXPERIENCE_EDIT_ALL]
    };
    return {
        id: 'experience-meeting-point',
        title: t('admin-entities.fields.experienceMeetingPoint.title'),
        description: t('admin-entities.fields.experienceMeetingPoint.description'),
        layout: LayoutTypeEnum.GRID,
        modes: ['view', 'edit', 'create'],
        permissions,
        fields: [
            {
                id: 'meetingPoint',
                type: FieldTypeEnum.TEXT,
                required: false,
                modes: ['view', 'edit', 'create'],
                label: t('admin-entities.fields.experienceMeetingPoint.meetingPoint.label'),
                description: t(
                    'admin-entities.fields.experienceMeetingPoint.meetingPoint.description'
                ),
                placeholder: t(
                    'admin-entities.fields.experienceMeetingPoint.meetingPoint.placeholder'
                ),
                permissions,
                typeConfig: {}
            },
            ...createListingAddressFields({ t, permissions }).fields,
            {
                id: 'meetingPointLat',
                type: FieldTypeEnum.COORDINATES,
                required: false,
                modes: ['view', 'edit', 'create'],
                label: t('admin-entities.fields.listingCoordinates.label'),
                description: t('admin-entities.fields.listingCoordinates.description'),
                permissions,
                typeConfig: {
                    type: 'COORDINATES',
                    valueMapping: { lat: 'meetingPointLat', long: 'meetingPointLong' },
                    addressFields: {
                        street: 'location.street',
                        number: 'location.number',
                        destinationId: 'destinationId'
                    },
                    geocodingCountryCodes: ['ar'],
                    // An experience's public map is exact, not an approximate area.
                    hidePrivacyNotice: true
                }
            }
        ]
    };
}

// ---------------------------------------------------------------------------
// Practical-details section (HOS-898 / HOS-1047 / HOS-1056)
// ---------------------------------------------------------------------------

/**
 * Builds the practical-details section — how long it lasts, what happens when
 * it does not run, and whether the provider takes private groups.
 *
 * ## What is deliberately NOT here
 *
 * `whatToBring` and `requirements` (HOS-1046) are `text[]` columns, and this
 * form system has no string-list control: its closest field type is `TEXTAREA`,
 * which binds a STRING. Wiring one to a `string[]` would submit a string the
 * owner-update schema rejects, so staff would get a validation error on a field
 * that looks like it should work. Both checklists are therefore edited from the
 * OWNER editor (`PracticalInfoSection.client.tsx`), which converts lines to
 * items on both sides — and the owner is the person who knows what to pack
 * anyway. Adding a `STRING_LIST` field type is the prerequisite for putting
 * them here, not a tweak to this file.
 *
 * ## Duration is stored in MINUTES
 *
 * One integer column, so one NUMBER input — no hours/minutes pair as in the
 * owner editor, because staff correcting a value are reading the stored number
 * and a split control would hide it. The hint says so.
 *
 * The permissions are the ordinary listing ones. There is NO entitlement gate
 * here and there must not be one: the owner decided (2026-09-01) that all of
 * this is ficha data available from the basic tier.
 *
 * @returns A `ConsolidatedSectionConfig` for the practical-details fields.
 */
function createPracticalDetailsSection(): ConsolidatedSectionConfig {
    return {
        id: 'experience-practical-details',
        title: 'Datos Prácticos',
        description: 'Duración de la experiencia',
        layout: LayoutTypeEnum.GRID,
        modes: ['view', 'edit', 'create'],
        permissions: {
            view: [PermissionEnum.EXPERIENCE_VIEW_ALL],
            edit: [PermissionEnum.EXPERIENCE_EDIT_ALL]
        },
        fields: [
            {
                id: 'durationMinutes',
                type: FieldTypeEnum.NUMBER,
                required: false,
                modes: ['view', 'edit', 'create'],
                label: 'Duración (minutos)',
                description:
                    'Cuánto dura la experiencia, en minutos. 150 son dos horas y media. Vacío = sin declarar.',
                placeholder: '150',
                permissions: {
                    view: [PermissionEnum.EXPERIENCE_VIEW_ALL],
                    edit: [PermissionEnum.EXPERIENCE_EDIT_ALL]
                },
                typeConfig: {
                    min: 1,
                    max: MAX_EXPERIENCE_DURATION_MINUTES,
                    step: 1
                }
            }
        ]
    };
}

// ---------------------------------------------------------------------------
// Public factory
// ---------------------------------------------------------------------------

/**
 * Creates the complete consolidated configuration for the experience entity.
 *
 * Section order:
 *  1. Listing identity section (shared — name, slug, summary, description, …)
 *  2. Experience-specific section (type, priceUnit, priceFrom, isPriceOnRequest)
 *  3. Meeting-point section (HOS-1048, HOS-806 — text, address and map)
 *  4. Practical-details section (HOS-898 / HOS-1047 / HOS-1056)
 *  5. Listing operational section (shared — contact, social, media, hours, …)
 *
 * Used by `EntityCreatePageBase` (create flow) and `EntityPageBase`
 * (view/edit flow).
 *
 * @param t - Translation function from `useTranslations()`
 * @returns Consolidated entity configuration for the experience entity.
 */
export const createExperienceConsolidatedConfig = (
    t: ReturnType<typeof useTranslations>['t']
): ConsolidatedEntityConfig => ({
    sections: [
        createListingIdentitySection('experience', t),
        createExperienceSpecificSection(t),
        createMeetingPointSection(t),
        createPracticalDetailsSection(),
        createListingPoliciesSection({ vertical: 'experience', t }).section,
        createListingOperationalSection('experience')
    ],
    metadata: {
        title: t('admin-entities.entities.experience.singular'),
        description: t('admin-entities.entities.experience.description'),
        entityName: t('admin-entities.entities.experience.singular'),
        entityNamePlural: t('admin-entities.entities.experience.plural')
    }
});
