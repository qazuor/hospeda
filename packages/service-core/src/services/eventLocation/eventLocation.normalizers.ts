import type { EventLocationCreateInput, EventLocationUpdateInput } from '@repo/schemas';
import type { Actor } from '../../types';
import { normalizeAdminInfo } from '../../utils';

/**
 * Normalizes the input data for creating an event location (SPEC-095).
 * Trims and cleans postal-address strings; normalizes adminInfo. Geographic
 * context is owned by the destination relation, so no city/state/country here.
 *
 * @param data The original input data for creation.
 * @param _actor The actor performing the action (unused in this normalization).
 * @returns The normalized data.
 */
export const normalizeCreateInput = (
    data: EventLocationCreateInput,
    _actor: Actor
): EventLocationCreateInput => {
    const adminInfo = normalizeAdminInfo(data.adminInfo);

    return {
        ...(adminInfo ? { adminInfo } : {}),
        // Required fields
        slug: data.slug?.trim().toLowerCase() || '',
        destinationId: data.destinationId,
        // Postal address fields
        street: data.street?.trim(),
        number: data.number?.trim(),
        floor: data.floor?.trim(),
        apartment: data.apartment?.trim(),
        placeName: data.placeName?.trim(),
        // Lifecycle fields
        lifecycleState: data.lifecycleState,
        // Coordinates validation
        coordinates:
            data.coordinates?.lat &&
            data.coordinates?.long &&
            typeof data.coordinates.lat === 'string' &&
            typeof data.coordinates.long === 'string' &&
            data.coordinates.lat.trim().length > 0 &&
            data.coordinates.long.trim().length > 0
                ? { lat: data.coordinates.lat.trim(), long: data.coordinates.long.trim() }
                : undefined
    };
};

/**
 * Normalizes one optional postal-address text for an update payload.
 * HOS-4493: an absent field (`undefined`) does not travel and is left untouched, while an
 * explicit `null` — or a text that is empty once trimmed — clears the datum by storing `null`.
 *
 * @param value The raw value of the field in the update payload.
 * @returns `undefined` when the field must not change, otherwise the trimmed text or `null`.
 */
const trimClearedOrNull = (value: string | null | undefined): string | null | undefined => {
    if (value == null) return value === undefined ? undefined : null;
    const trimmed = value.trim();
    return trimmed === '' ? null : trimmed;
};

/**
 * Normalizes the input data for updating an event location.
 * Trims and cleans postal-address strings. `null` (or a blank text) clears the field, an
 * absent field leaves it untouched (HOS-4493).
 *
 * @param data The original input data for update.
 * @param _actor The actor performing the action (unused in this normalization).
 * @returns The normalized data.
 */
export const normalizeUpdateInput = (
    data: EventLocationUpdateInput,
    _actor: Actor
): EventLocationUpdateInput => {
    const adminInfo = normalizeAdminInfo(data.adminInfo);

    const result: EventLocationUpdateInput = {
        ...(adminInfo ? { adminInfo } : {})
    };

    // Identifiers / FKs: both are required fields, they cannot be cleared.
    if (data.slug) result.slug = data.slug.trim().toLowerCase();
    if (data.destinationId) result.destinationId = data.destinationId;

    // Postal address fields: absent = untouched, null/blank = cleared.
    const street = trimClearedOrNull(data.street);
    if (street !== undefined) result.street = street;
    const number = trimClearedOrNull(data.number);
    if (number !== undefined) result.number = number;
    const floor = trimClearedOrNull(data.floor);
    if (floor !== undefined) result.floor = floor;
    const apartment = trimClearedOrNull(data.apartment);
    if (apartment !== undefined) result.apartment = apartment;
    const placeName = trimClearedOrNull(data.placeName);
    if (placeName !== undefined) result.placeName = placeName;

    // Lifecycle fields
    if (data.lifecycleState) result.lifecycleState = data.lifecycleState;

    // Coordinates: absent = untouched, null = cleared, otherwise only a fully valid
    // pair is kept (a partial payload leaves the stored value untouched).
    if (data.coordinates === null) {
        result.coordinates = null;
    } else if (data.coordinates) {
        const { lat, long } = data.coordinates;
        if (
            typeof lat === 'string' &&
            typeof long === 'string' &&
            lat.trim().length > 0 &&
            long.trim().length > 0
        ) {
            result.coordinates = { lat: lat.trim(), long: long.trim() };
        }
    }

    return result;
};
