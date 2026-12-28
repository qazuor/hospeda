/**
 * Which contact channels a listing actually publishes (HOS-2187).
 *
 * The public beacon refuses a tap on a channel the listing does not offer, so a
 * script cannot inflate "WhatsApp taps" of an experience that has no WhatsApp.
 * The check reads `contact_info`, the same source the detail pages render from.
 *
 * @module services/entityInteraction/entityInteraction.channels
 */

import {
    type EntityInteractionKind,
    EntityInteractionKindEnum,
    type VenueMapLinkLocation,
    venueHasMapLink
} from '@repo/schemas';

/** `contact_info` keys that hold a dialable number. */
const PHONE_KEYS = ['mobilePhone', 'workPhone', 'homePhone', 'phone', 'landlinePhone'] as const;

/** `contact_info` keys that hold the website. */
const WEBSITE_KEYS = ['website'] as const;

/** `contact_info` keys that hold the WhatsApp number. */
const WHATSAPP_KEYS = ['whatsapp'] as const;

/**
 * Flattens a stored postal address (`coordinates: { lat, long }`) to the flat
 * fields the public payload and {@link venueHasMapLink} use.
 */
const flattenLocation = (location: unknown): VenueMapLinkLocation | null => {
    if (typeof location !== 'object' || location === null) return null;
    const value = location as {
        street?: unknown;
        coordinates?: { lat?: unknown; long?: unknown } | null;
    };
    // Match the public detail transform: only trimmed strings reach its map rule.
    const read = (field: unknown): string => (typeof field === 'string' ? field.trim() : '');
    return {
        street: read(value.street),
        lat: read(value.coordinates?.lat),
        long: read(value.coordinates?.long)
    };
};

const hasText = (value: unknown): boolean => typeof value === 'string' && value.trim().length > 0;

const anyKey = (info: Readonly<Record<string, unknown>>, keys: readonly string[]): boolean =>
    keys.some((key) => hasText(info[key]));

/**
 * Whether the listing publishes the channel an interaction kind refers to.
 *
 * Phone, website and WhatsApp read `contact_info` (a venue website may also be its
 * `social_networks.website`); Instagram reads `social_networks.instagram` and the
 * map link needs what the page needs (`venueHasMapLink`: street plus usable pin;
 * HOS-2187: venue channels are checked too). Ticket taps are validated against the
 * event itself in the service (it must belong to the venue and carry a safe ticket
 * URL), and so are unit group views against the group (HOS-4128), so both answer `true`
 * here; the per-vertical kind allow-list of the schema bounds the rest.
 *
 * @param input.kind - Interaction kind.
 * @param input.contactInfo - The listing's `contact_info`, or nullish.
 * @param input.socialNetworks - The listing's `social_networks` (venues), or nullish.
 * @param input.location - The listing's `location` (venues), or nullish.
 * @returns `true` when the channel is offered.
 */
export function listingOffersChannel(input: {
    readonly kind: EntityInteractionKind;
    readonly contactInfo: Readonly<Record<string, unknown>> | null | undefined;
    readonly socialNetworks?: Readonly<Record<string, unknown>> | null | undefined;
    readonly location?: unknown;
}): boolean {
    const info = input.contactInfo ?? {};
    switch (input.kind) {
        case EntityInteractionKindEnum.PHONE_CLICK:
            return anyKey(info, PHONE_KEYS);
        case EntityInteractionKindEnum.WEBSITE_CLICK:
            return anyKey(info, WEBSITE_KEYS) || anyKey(input.socialNetworks ?? {}, WEBSITE_KEYS);
        case EntityInteractionKindEnum.INSTAGRAM_CLICK:
            return anyKey(input.socialNetworks ?? {}, ['instagram']);
        case EntityInteractionKindEnum.MAP_CLICK:
            // The page renders the map link only with a street line AND a usable pin.
            return venueHasMapLink({ location: flattenLocation(input.location) });
        case EntityInteractionKindEnum.WHATSAPP_CLICK:
            return anyKey(info, WHATSAPP_KEYS);
        default:
            return true;
    }
}
