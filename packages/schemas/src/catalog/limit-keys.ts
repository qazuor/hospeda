import type { CatalogKeyDefinition, CountingWindow } from './key-attributes.js';
import { type LimitKeyRow, toLimitDefinitions } from './key-row.js';

/**
 * Every limit (numeric) key the new design keeps.
 *
 * Names and declared attributes ONLY (scope, aggregation, enforcement, class).
 * No value, price or plan assignment lives here (INV:15, INV:16). Some keys have
 * no gate in code today because the old billing gates were removed; later units
 * re-gate them, so they stay in the catalog. Row shape: `[key, scope, aggregation, enforcement, class, countingWindow]`;
 * the counting window is written on every row on purpose (HOS-2783 G-1).
 */
const ROWS: readonly LimitKeyRow[] = [
    ['max_accommodations', 'vertical', 'SUM', 'UNPUBLISH', 'COMMERCIAL', 'calendar_month'],
    ['max_venues', 'vertical', 'SUM', 'UNPUBLISH', 'COMMERCIAL', 'calendar_month'],
    ['max_experiences', 'vertical', 'SUM', 'UNPUBLISH', 'COMMERCIAL', 'calendar_month'],
    ['max_properties', 'vertical', 'SUM', 'UNPUBLISH', 'COMMERCIAL', 'calendar_month'],
    ['max_photos_per_accommodation', 'vertical', 'SUM', 'ARCHIVE', 'COMMERCIAL', 'calendar_month'],
    ['max_photos_per_venue', 'vertical', 'SUM', 'ARCHIVE', 'COMMERCIAL', 'calendar_month'],
    ['max_photos_per_experience', 'vertical', 'SUM', 'ARCHIVE', 'COMMERCIAL', 'calendar_month'],
    ['max_active_promotions', 'vertical', 'SUM', 'ARCHIVE', 'COMMERCIAL', 'calendar_month'],
    ['max_experience_departures', 'vertical', 'SUM', 'NONE', 'COMMERCIAL', 'calendar_month'],
    // HOS-2259: current-state cap (NONE enforcement). HOS-2738: addon quotas add
    // to the plan quota with SUM. The closed window list has only calendar_month
    // and trial_period (trial-plan only).
    ['max_venue_active_events', 'vertical', 'SUM', 'NONE', 'COMMERCIAL', 'calendar_month'],
    // HOS-2259: monthly CONSUMPTION cap of follower notices a venue sends (SUM over the calendar month,
    // DISABLE when spent), like the monthly AI quotas.
    [
        'max_venue_event_notifications_per_month',
        'vertical',
        'SUM',
        'DISABLE',
        'COMMERCIAL',
        'calendar_month'
    ],
    // HOS-2286: SUM so the +100 guest-list pack adds to the plan value (MAX(100, 100) = 100 would not).
    ['max_venue_guest_list_size', 'vertical', 'SUM', 'NONE', 'COMMERCIAL', 'calendar_month'],
    ['max_active_private_galleries', 'vertical', 'SUM', 'ARCHIVE', 'COMMERCIAL', 'calendar_month'],
    ['max_favorites', 'vertical', 'SUM', 'ARCHIVE', 'COMMERCIAL', 'calendar_month'],
    ['max_collections', 'vertical', 'SUM', 'ARCHIVE', 'COMMERCIAL', 'calendar_month'],
    ['max_search_history_entries', 'vertical', 'MAX', 'ARCHIVE', 'COMMERCIAL', 'calendar_month'],
    ['max_staff_accounts', 'vertical', 'SUM', 'DISABLE', 'COMMERCIAL', 'calendar_month'],
    ['max_active_alerts', 'vertical', 'SUM', 'DISABLE', 'COMMERCIAL', 'calendar_month'],
    ['max_compare_items', 'vertical', 'MAX', 'NONE', 'COMMERCIAL', 'calendar_month'],
    ['max_ai_text_improve_per_month', 'vertical', 'SUM', 'DISABLE', 'COMMERCIAL', 'calendar_month'],
    ['max_ai_chat_per_month', 'vertical', 'SUM', 'DISABLE', 'COMMERCIAL', 'calendar_month'],
    [
        'max_ai_chat_consumer_per_month',
        'vertical',
        'SUM',
        'DISABLE',
        'COMMERCIAL',
        'calendar_month'
    ],
    ['max_ai_chat_venue_per_month', 'vertical', 'SUM', 'DISABLE', 'COMMERCIAL', 'calendar_month'],
    [
        'max_ai_chat_experience_per_month',
        'vertical',
        'SUM',
        'DISABLE',
        'COMMERCIAL',
        'calendar_month'
    ],
    ['max_ai_search_per_month', 'vertical', 'SUM', 'DISABLE', 'COMMERCIAL', 'calendar_month'],
    ['max_ai_support_per_month', 'vertical', 'SUM', 'DISABLE', 'COMMERCIAL', 'calendar_month'],
    ['max_ai_translate_per_month', 'vertical', 'SUM', 'DISABLE', 'COMMERCIAL', 'calendar_month'],
    [
        'max_ai_accommodation_import_per_month',
        'vertical',
        'SUM',
        'DISABLE',
        'COMMERCIAL',
        'calendar_month'
    ],
    ['max_ai_faq_draft_per_month', 'vertical', 'SUM', 'DISABLE', 'COMMERCIAL', 'calendar_month'],
    // HOS-2185: WhatsApp assistant interactions per month (metered, vertical-scoped).
    [
        'max_whatsapp_interactions_per_month',
        'vertical',
        'SUM',
        'DISABLE',
        'COMMERCIAL',
        'calendar_month'
    ],
    // HOS-2783: WhatsApp assistant interactions for the WHOLE trial (startedAt..endsAt,
    // extensions included). Only valid as a trial-plan override; never reset monthly.
    [
        'max_whatsapp_interactions_per_trial',
        'vertical',
        'SUM',
        'DISABLE',
        'COMMERCIAL',
        'trial_period'
    ],
    // HOS-2589 M-4: how many «para todos» promotions a non-VIP tourist sees in full
    // per page. A value on the TOURIST floor plan, never a code constant.
    ['max_free_visible_promotions', 'vertical', 'MAX', 'NONE', 'COMMERCIAL', 'calendar_month'],
    // HOS-55: published units per plan family (complex units, hotel rooms) and photos per unit.
    ['max_complex_units', 'vertical', 'SUM', 'UNPUBLISH', 'COMMERCIAL', 'calendar_month'],
    ['max_hotel_rooms', 'vertical', 'SUM', 'UNPUBLISH', 'COMMERCIAL', 'calendar_month'],
    ['max_photos_per_unit', 'vertical', 'SUM', 'ARCHIVE', 'COMMERCIAL', 'calendar_month']
];

/** Every limit (numeric) key the new design keeps. */
export const LIMIT_KEY_DEFINITIONS: readonly CatalogKeyDefinition[] = toLimitDefinitions({
    rows: ROWS
});

const LIMIT_BY_KEY: ReadonlyMap<string, CatalogKeyDefinition> = new Map(
    LIMIT_KEY_DEFINITIONS.map((definition) => [definition.key, definition])
);

/** Thrown when a counting window is asked for a key that is not a catalog limit key. */
export class UnknownLimitKeyError extends Error {
    constructor(key: string) {
        super(`Unknown limit key in the catalog: "${key}"`);
        this.name = 'UnknownLimitKeyError';
    }
}

/**
 * Returns the declared counting window of a limit key (HOS-2783).
 *
 * @param input - Lookup input.
 * @param input.key - The limit key name.
 * @returns The key's counting window.
 * @throws {UnknownLimitKeyError} When the key is unknown or is not a limit key.
 */
export function getLimitKeyCountingWindow({ key }: { readonly key: string }): CountingWindow {
    const window = LIMIT_BY_KEY.get(key)?.countingWindow;
    if (!window) throw new UnknownLimitKeyError(key);
    return window;
}
