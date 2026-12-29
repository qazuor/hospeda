import { EntitlementKeyEnum as K } from './key-enums.js';
import type { ListingSectionDefinitionBase } from './listing-catalog.base-types.js';

/** All listing sections, grouped by vertical and ordered as in the editor. */
export const LISTING_SECTIONS = {
    venue: [
        {
            id: 'basicInfo',
            vertical: 'venue',
            common: true,
            fields: [
                'name',
                'slug',
                'summary',
                'description',
                'richDescription',
                'type',
                'destinationId',
                'refreshSlugFromName',
                'adminInfo',
                'tags',
                'rating'
            ],
            // HOS-2729: the formatted description is a Professional and Premium perk in the
            // three verticals, as in accommodation (field traits, HOS-1809): `richDescription`
            // and its i18n sibling are one gate, never two.
            traits: [
                {
                    id: 'richDescription',
                    entitlementKey: K.CAN_USE_RICH_DESCRIPTION,
                    fields: ['richDescription', 'richDescriptionI18n']
                },
                // HOS-3048: `isVerified` is read-only for the owner (an admin sets it) but its
                // public exposure is gated by the owner's key, as for accommodation (Q-1).
                {
                    id: 'verification',
                    entitlementKey: K.HAS_VERIFICATION_BADGE,
                    fields: ['isVerified']
                }
            ],
            order: 1,
            group: 'property'
        },
        {
            // HOS-2189: the venue's structured postal address (the same
            // `location` JSONB an accommodation has). Common to every business
            // line: a food or nightlife venue is a physical place either way.
            id: 'location',
            vertical: 'venue',
            common: true,
            fields: ['location'],
            order: 2,
            group: 'property'
        },
        {
            id: 'openingHours',
            vertical: 'venue',
            common: true,
            fields: ['openingHours'],
            order: 3,
            group: 'property'
        },
        {
            id: 'price',
            vertical: 'venue',
            common: true,
            fields: ['priceRange'],
            order: 4,
            group: 'property'
        },
        {
            id: 'amenities',
            vertical: 'venue',
            common: true,
            // HOS-2060: the structured `policies` live with the catalog rows
            // they replaced; a section may claim keys inside it (`policyKeys`).
            fields: ['amenityIds', 'featureIds', 'amenityAttributes', 'policies'],
            order: 5,
            group: 'property'
        },
        {
            id: 'media',
            vertical: 'venue',
            common: true,
            fields: ['videos'],
            // HOS-2258: photos stay free; only the linked videos are gated.
            // The key exists in the catalog but no venue plan grants it yet
            // (HOS-2280), so the trait ships OFF: writes answer 403 and the
            // public payload carries no videos.
            traits: [{ id: 'videos', entitlementKey: K.CAN_EMBED_VIDEO, fields: ['videos'] }],
            order: 6,
            group: 'content'
        },
        {
            id: 'contact',
            vertical: 'venue',
            common: true,
            // HOS-2709: `whatsappVisibility` is the LEGACY owner choice. It stays
            // writable so an old client does not 4xx, but the service normalizes
            // every write to LOGGED_IN_ONLY and no reader consults it. `whatsapp`
            // is the derived public block (read-only, number-free marker).
            fields: ['contactInfo', 'socialNetworks', 'whatsappVisibility'],
            readOnlyFields: ['whatsapp'],
            order: 7,
            group: 'content'
        },
        {
            id: 'menu',
            vertical: 'venue',
            common: false,
            entitlementKey: K.MANAGE_VENUE_MENU,
            fields: ['menuUrl'],
            readOnlyFields: ['menuFileUrl', 'menuFileKind', 'menuSections'],
            traits: [
                { id: 'itemPhotos', entitlementKey: K.MENU_ITEM_PHOTOS },
                { id: 'translations', entitlementKey: K.MULTILINGUAL_VENUE_MENU },
                { id: 'qr', entitlementKey: K.MENU_QR_SCAN_METRICS },
                { id: 'qrMetrics', entitlementKey: K.MENU_QR_SCAN_METRICS }
            ],
            order: 8,
            group: 'content'
        },
        {
            id: 'dailySpecials',
            vertical: 'venue',
            common: false,
            entitlementKey: K.MANAGE_VENUE_DAILY_SPECIAL,
            fields: [],
            readOnlyFields: ['dailySpecials'],
            order: 9,
            group: 'content'
        },
        {
            id: 'venueEvents',
            vertical: 'venue',
            common: true,
            entitlementKey: K.MANAGE_VENUE_EVENTS,
            fields: [],
            traits: [{ id: 'recurrence', entitlementKey: K.VENUE_EVENT_RECURRENCE }],
            readOnlyFields: ['venueEvents'],
            order: 10,
            group: 'content'
        },
        {
            // HOS-2270: the venue's promotions. They are NOT part of the venue payload:
            // they have their own routes (`/venues/{id}/promotions`) and their own public
            // read (HOS-2271), so no field is listed. That is deliberate: the public
            // projector therefore never hides them when the section is locked, and they
            // stay in force after a plan downgrade (the owner keeps what they loaded; only
            // creating, editing and re-activating are gated, by `create_promotions`).
            id: 'promotions',
            vertical: 'venue',
            common: true,
            entitlementKey: K.CREATE_PROMOTIONS,
            fields: [],
            readOnlyFields: [],
            order: 11,
            group: 'content'
        },
        {
            id: 'faqs',
            vertical: 'venue',
            common: true,
            fields: ['faqs'],
            order: 12,
            group: 'content'
        },
        {
            id: 'nightInfo',
            vertical: 'venue',
            common: false,
            // HOS-1846 (DEC-FAC-040): the writable fields of the section. Its
            // detection (`sectionsTouchedByBody`) and the public projector's
            // removal of the section both read from here.
            fields: ['entryKind', 'entryNoteI18n', 'entryPriceFrom'],
            // HOS-2060: age and dress code are policies now, still nightInfo's;
            // HOS-2098 adds the age's scope, gated with the age.
            policyKeys: ['minAge', 'minAgeScope', 'dressCode', 'dressCodeNote'],
            // Server-managed: never writable and never counted by sections-touched.
            readOnlyFields: ['entryPriceUpdatedAt'],
            // DEC-FAC-050 / DEC-FAC-068: an i18n key, never the Spanish text.
            // The component resolves it through `t()`.
            headingWhenMultiLineKey: 'venue.detail.nightInfo.headingMultiLine',
            order: 13,
            group: 'property'
        },
        {
            id: 'translations',
            vertical: 'venue',
            common: true,
            fields: ['nameI18n', 'summaryI18n', 'descriptionI18n', 'richDescriptionI18n'],
            order: 14,
            group: 'management'
        },
        {
            id: 'seo',
            vertical: 'venue',
            common: true,
            fields: ['seo'],
            order: 15,
            group: 'management'
        },
        {
            id: 'externalReputation',
            vertical: 'venue',
            common: true,
            fields: [],
            order: 16,
            group: 'management'
        },
        {
            // HOS-2274: the guest list of a nightlife event. Listed ONLY in the
            // `nightlife` business line, so a food-only venue answers
            // `SECTION_ABSENT` (409) by the existing mechanism. It owns no field of
            // the venue payload: the list has its own routes under
            // `/venues/{id}/events/{eventId}/guest-list`.
            id: 'guestList',
            vertical: 'venue',
            common: false,
            entitlementKey: K.VENUE_GUEST_LIST,
            fields: [],
            readOnlyFields: [],
            order: 17,
            group: 'property'
        },
        {
            // HOS-2275: table or VIP reservations. Like the promotions section it has NO
            // venue-payload field: the routes are `/venues/{id}/reservation-settings` and
            // `/venues/{id}/reservations`. It belongs to BOTH public business lines (food
            // offers tables, nightlife offers VIP), so `common` stays false and the lines
            // list it. Only writing the capacity needs the key; the transitions on rows
            // that already exist stay allowed after a plan downgrade (`delete` intent).
            id: 'reservations',
            vertical: 'venue',
            common: false,
            entitlementKey: K.VENUE_RESERVATIONS,
            fields: [],
            readOnlyFields: [],
            order: 18,
            group: 'content'
        },
        {
            // HOS-2277 / HOS-2278: named group reservations and the birthday benefit. Like
            // `reservations` it has NO venue-payload field; the routes are
            // `/venues/{id}/birthday-benefit` and the `allowsGroups` switch of the reservation
            // settings. Its resolved state is also the signal "the owner's plan has the group
            // key" for the public projector and the web editor. Only writing needs the key:
            // groups and benefit snapshots that already exist keep working after a downgrade.
            id: 'birthday',
            vertical: 'venue',
            common: false,
            entitlementKey: K.VENUE_GROUP_RESERVATIONS,
            fields: [],
            readOnlyFields: [],
            order: 19,
            group: 'content'
        }
    ] as const satisfies readonly ListingSectionDefinitionBase<'venue'>[],
    experience: [
        {
            id: 'basicInfo',
            vertical: 'experience',
            common: true,
            fields: [
                'name',
                'slug',
                'summary',
                'description',
                'richDescription',
                'type',
                'destinationId',
                'additionalDestinationIds',
                'refreshSlugFromName',
                'adminInfo',
                'tags',
                'rating'
            ],
            // HOS-2729: the formatted description is a Professional and Premium perk in the
            // three verticals, as in accommodation (field traits, HOS-1809): `richDescription`
            // and its i18n sibling are one gate, never two.
            traits: [
                {
                    id: 'richDescription',
                    entitlementKey: K.CAN_USE_RICH_DESCRIPTION,
                    fields: ['richDescription', 'richDescriptionI18n']
                },
                // HOS-3048: `isVerified` is read-only for the owner (an admin sets it) but its
                // public exposure is gated by the owner's key, as for accommodation (Q-1).
                {
                    id: 'verification',
                    entitlementKey: K.HAS_VERIFICATION_BADGE,
                    fields: ['isVerified']
                }
            ],
            order: 1,
            group: 'property'
        },
        {
            id: 'meetingPoint',
            vertical: 'experience',
            common: true,
            fields: [
                'meetingPoint',
                'meetingPointLat',
                'meetingPointLong',
                'meetingPointDirections',
                // HOS-806: the optional postal address, outside the paid
                // `directions` trait.
                'location'
            ],
            traits: [
                {
                    id: 'directions',
                    entitlementKey: K.MANAGE_EXPERIENCE_DIRECTIONS,
                    fields: ['meetingPointDirections']
                }
            ],
            order: 2,
            group: 'property'
        },
        {
            id: 'practicalInfo',
            vertical: 'experience',
            common: true,
            fields: [
                'durationMinutes',
                'whatToBring',
                'requirements',
                // HOS-1040: the yearly season is basic ficha data.
                'seasonStart',
                'seasonEnd',
                'acceptsReservations'
            ],
            order: 3,
            group: 'property'
        },
        {
            id: 'openingHours',
            vertical: 'experience',
            common: true,
            fields: ['openingHours'],
            order: 4,
            group: 'property'
        },
        {
            id: 'price',
            vertical: 'experience',
            common: true,
            fields: ['priceFrom', 'priceUnit', 'isPriceOnRequest'],
            order: 5,
            group: 'property'
        },
        {
            id: 'amenities',
            vertical: 'experience',
            common: true,
            // HOS-2060: the structured `policies` live with the catalog rows
            // they replaced; a section may claim keys inside it (`policyKeys`).
            fields: ['amenityIds', 'featureIds', 'amenityAttributes', 'policies'],
            order: 6,
            group: 'property'
        },
        {
            id: 'media',
            vertical: 'experience',
            common: true,
            fields: ['videos'],
            traits: [{ id: 'videos', entitlementKey: K.CAN_EMBED_VIDEO, fields: ['videos'] }],
            order: 7,
            group: 'content'
        },
        {
            id: 'contact',
            vertical: 'experience',
            common: true,
            fields: ['contactInfo', 'socialNetworks'],
            order: 8,
            group: 'content'
        },
        {
            // HOS-2705: the experience's promotions. Like the venue ones (HOS-2270) they are
            // NOT part of the experience payload: they have their own routes
            // (`/experiences/{id}/promotions`) and their own public read, so no field is
            // listed. The public projector therefore never hides them when the section is
            // locked, and they stay in force after a plan downgrade (the owner keeps what
            // they loaded; only creating, editing and re-activating are gated, by
            // `create_promotions`).
            id: 'promotions',
            vertical: 'experience',
            common: true,
            entitlementKey: K.CREATE_PROMOTIONS,
            fields: [],
            readOnlyFields: [],
            order: 9,
            group: 'content'
        },
        {
            id: 'faqs',
            vertical: 'experience',
            common: true,
            fields: ['faqs'],
            order: 10,
            group: 'content'
        },
        {
            id: 'departures',
            vertical: 'experience',
            common: true,
            entitlementKey: K.MANAGE_EXPERIENCE_DEPARTURES,
            fields: [],
            order: 10,
            group: 'content'
        },
        {
            id: 'translations',
            vertical: 'experience',
            common: true,
            fields: ['nameI18n', 'summaryI18n', 'descriptionI18n', 'richDescriptionI18n'],
            order: 11,
            group: 'management'
        },
        {
            id: 'seo',
            vertical: 'experience',
            common: true,
            fields: ['seo'],
            order: 12,
            group: 'management'
        },
        {
            id: 'externalReputation',
            vertical: 'experience',
            common: true,
            fields: [],
            order: 12,
            group: 'management'
        }
    ] as const satisfies readonly ListingSectionDefinitionBase<'experience'>[],
    accommodation: [
        {
            id: 'basicInfo',
            vertical: 'accommodation',
            common: true,
            fields: [
                'name',
                'slug',
                'summary',
                'description',
                'richDescription',
                'type',
                'destinationId',
                'refreshSlugFromName',
                'adminInfo',
                'tags',
                'rating',
                'iaData',
                'aiAssistedFields',
                'ownerId',
                'lastWarnedAt',
                'reviewsCount',
                'averageRating'
            ],
            // Field traits (HOS-1809): `richDescription` and its i18n sibling are one
            // gate, never two. `isVerified` is read-only for the owner (an admin sets
            // it) but its public exposure is still gated by the owner's key (Q-1).
            traits: [
                {
                    id: 'richDescription',
                    entitlementKey: K.CAN_USE_RICH_DESCRIPTION,
                    fields: ['richDescription', 'richDescriptionI18n']
                },
                // HOS-3048: `isVerified` is read-only for the owner (an admin sets it) but its
                // public exposure is gated by the owner's key, as for accommodation (Q-1).
                {
                    id: 'verification',
                    entitlementKey: K.HAS_VERIFICATION_BADGE,
                    fields: ['isVerified']
                }
            ],
            order: 1,
            group: 'property'
        },
        {
            id: 'capacityPricing',
            vertical: 'accommodation',
            common: true,
            fields: ['extraInfo', 'price'],
            order: 2,
            group: 'property'
        },
        {
            id: 'location',
            vertical: 'accommodation',
            common: true,
            fields: ['location'],
            order: 3,
            group: 'property'
        },
        {
            id: 'amenities',
            vertical: 'accommodation',
            common: true,
            // HOS-2058: per-amenity scope/availability is written with the
            // amenity selection, from the same editor section.
            // HOS-2060: the structured `policies` live with the catalog rows
            // they replaced; a section may claim keys inside it (`policyKeys`).
            fields: ['amenityIds', 'featureIds', 'amenityAttributes', 'policies'],
            order: 4,
            group: 'property'
        },
        {
            id: 'photos',
            vertical: 'accommodation',
            common: true,
            fields: ['videos'],
            // `media.videos` and the video URLs inside `description` travel with this
            // trait; they are nested, so the public projection handles them apart.
            traits: [{ id: 'videos', entitlementKey: K.CAN_EMBED_VIDEO, fields: ['videos'] }],
            order: 5,
            group: 'content'
        },
        {
            id: 'faqs',
            vertical: 'accommodation',
            common: true,
            fields: ['faqs'],
            order: 6,
            group: 'content'
        },
        {
            id: 'contact',
            vertical: 'accommodation',
            common: true,
            fields: ['contactInfo', 'socialNetworks'],
            order: 7,
            group: 'content'
        },
        {
            id: 'seo',
            vertical: 'accommodation',
            common: true,
            fields: ['seo'],
            order: 8,
            group: 'content'
        },
        {
            id: 'calendar',
            vertical: 'accommodation',
            common: true,
            entitlementKey: K.CAN_USE_CALENDAR,
            fields: [],
            traits: [{ id: 'externalSync', entitlementKey: K.CAN_SYNC_EXTERNAL_CALENDAR }],
            order: 9,
            group: 'management'
        },
        {
            id: 'translations',
            vertical: 'accommodation',
            common: true,
            fields: ['nameI18n', 'summaryI18n', 'descriptionI18n', 'richDescriptionI18n'],
            order: 10,
            group: 'management'
        },
        {
            id: 'externalReputation',
            vertical: 'accommodation',
            common: true,
            fields: [],
            order: 11,
            group: 'management'
        },
        // HOS-55: what only a complex or hotel has. Neither owns a field of the listing: the
        // units and the areas are rows of their own.
        {
            id: 'units',
            vertical: 'accommodation',
            common: true,
            families: ['COMPLEX', 'HOTEL'],
            fields: [],
            order: 12,
            group: 'property'
        },
        {
            id: 'commonAreas',
            vertical: 'accommodation',
            common: true,
            families: ['COMPLEX', 'HOTEL'],
            fields: [],
            order: 13,
            group: 'property'
        }
    ] as const satisfies readonly ListingSectionDefinitionBase<'accommodation'>[]
};
