/**
 * Where a promoted place lives on the public site (HOS-2705).
 *
 * One mapping from the promotion's `entityType` to the public URL section and the
 * «view place» label key, so no caller keeps its own `venue ? a : b` branch.
 *
 * @module lib/promotions/promotion-place
 */

/** The places an owner promotion can belong to. */
export type PromotionPlaceEntityType = 'accommodation' | 'venue' | 'experience';

const PLACE_PRESENTATION = {
    accommodation: { section: 'alojamientos', viewLabelKey: 'common.promotions.viewAccommodation' },
    venue: { section: 'comer-y-salir', viewLabelKey: 'common.promotions.viewVenue' },
    experience: { section: 'experiencias', viewLabelKey: 'common.promotions.viewExperience' }
} as const satisfies Record<
    PromotionPlaceEntityType,
    { readonly section: string; readonly viewLabelKey: string }
>;

/**
 * Resolves the public path section and link label of a promoted place.
 *
 * @param input - The promotion's `entityType`.
 * @returns The URL `section` (no slashes) and the i18n key of the «view» link.
 */
export function resolvePromotionPlace(input: { readonly entityType: PromotionPlaceEntityType }): {
    readonly section: string;
    readonly viewLabelKey: string;
} {
    return PLACE_PRESENTATION[input.entityType];
}
