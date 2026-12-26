/**
 * Enums and constants for the multi-unit accommodation model (HOS-55).
 *
 * A `UnitGroup` describes a set of identical units ("Cabin for 4", with price
 * and capacity); a `Unit` is each real cabin or room; a `CommonArea` is a space
 * every guest shares. These constants are the source of truth for the Zod
 * schemas and, later, for the `CHECK` constraints the migrations build from
 * them.
 *
 * @module enums/accommodation-unit
 */

/** The word the owner picks to call their units. */
export const UNIT_NOUNS = ['CABIN', 'APARTMENT', 'BUNGALOW', 'HOUSE', 'ROOM'] as const;

/** One member of {@link UNIT_NOUNS}. */
export type UnitNoun = (typeof UNIT_NOUNS)[number];

/**
 * Lifecycle of a single unit. `STORED` is written only by billing; hiding a
 * unit returns it to `DRAFT`.
 */
export const UNIT_STATUSES = ['DRAFT', 'PUBLISHED', 'STORED'] as const;

/** One member of {@link UNIT_STATUSES}. */
export type UnitStatus = (typeof UNIT_STATUSES)[number];

/** How a group is sold: the whole unit, or one bed at a time (dorms). */
export const UNIT_SALE_MODES = ['UNIT', 'BED'] as const;

/** One member of {@link UNIT_SALE_MODES}. */
export type UnitSaleMode = (typeof UNIT_SALE_MODES)[number];

/** Whether a unit has its own bathroom or shares one. */
export const UNIT_BATHROOM_KINDS = ['PRIVATE', 'SHARED'] as const;

/** One member of {@link UNIT_BATHROOM_KINDS}. */
export type UnitBathroomKind = (typeof UNIT_BATHROOM_KINDS)[number];

/** The kinds of shared space a listing may declare. */
export const COMMON_AREA_KINDS = [
    'POOL',
    'BARBECUE',
    'GARDEN',
    'PLAYGROUND',
    'KITCHEN',
    'DINING_ROOM',
    'LIVING_ROOM',
    'BATHROOM',
    'LAUNDRY',
    'PARKING',
    'GYM',
    'SPA',
    'GAMES_ROOM',
    'COWORKING',
    'BEACH',
    'OTHER'
] as const;

/** One member of {@link COMMON_AREA_KINDS}. */
export type CommonAreaKind = (typeof COMMON_AREA_KINDS)[number];

/**
 * The kinds of bed a unit may declare. The spec leaves this open; this is the
 * working list for the beds repeater in the group editor.
 */
export const BED_KINDS = ['SINGLE', 'DOUBLE', 'QUEEN', 'KING', 'BUNK', 'SOFA_BED'] as const;

/** One member of {@link BED_KINDS}. */
export type BedKind = (typeof BED_KINDS)[number];
