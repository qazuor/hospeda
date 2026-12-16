/**
 * @file promotions-vertical.ts
 * @description What differs between the verticals whose owner manages promotions from
 * the editor (HOS-2705): the API client, the create-request schema and whether the
 * promotion carries a weekly window.
 */
import {
    ExperiencePromotionCreateRequestSchema,
    VenuePromotionCreateRequestSchema
} from '@repo/schemas';
import { experiencePromotionsApi, venuePromotionsApi } from '@/lib/api/endpoints-protected';

/** The verticals whose owner can manage promotions from the editor. */
export type PromotionsVertical = 'venue' | 'experience';

/**
 * Per-vertical promotion editor configuration. The API is a thunk so the other
 * vertical's client is never touched; only venue promotions carry a weekly window.
 */
export const VERTICAL_PROMOTIONS = {
    venue: {
        api: () => venuePromotionsApi,
        schema: VenuePromotionCreateRequestSchema,
        hasWindow: true
    },
    experience: {
        api: () => experiencePromotionsApi,
        schema: ExperiencePromotionCreateRequestSchema,
        hasWindow: false
    }
} as const;

/** A weekly recurring window of a venue promotion. */
export interface PromotionWindowBody {
    readonly weekdays: readonly number[];
    readonly startTime: string;
    readonly endTime: string;
}

/**
 * The `window` part of a promotion body. Experience promotions have no weekly window
 * and their create schema is strict, so the key is left out entirely; a venue sends
 * the window, or `null` when the owner turned it off.
 *
 * @param hasWindow - Whether the vertical carries a weekly window.
 * @param window - The window the owner configured, or `null` when it is off.
 * @returns `{}` or `{ window }`.
 */
export function windowFields(
    hasWindow: boolean,
    window: PromotionWindowBody | null
): { readonly window?: PromotionWindowBody | null } {
    return hasWindow ? { window } : {};
}

/** The update body without its audience (the create schema defaults it to `plus`). */
export function omitAudience<T extends { readonly touristAudience?: unknown }>(
    body: T
): Omit<T, 'touristAudience'> {
    const { touristAudience: _omitted, ...rest } = body;
    return rest;
}
