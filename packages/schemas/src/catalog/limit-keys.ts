import type { CatalogKeyDefinition } from './key-attributes.js';
import { type KeyRow, toDefinitions } from './key-row.js';

/**
 * Every limit (numeric) key the new design keeps.
 *
 * Names and declared attributes ONLY (scope, aggregation, enforcement, class).
 * No value, price or plan assignment lives here (INV:15, INV:16). Some keys have
 * no gate in code today because the old billing gates were removed; later units
 * re-gate them, so they stay in the catalog. Row shape: `[key, scope, aggregation, enforcement, class]`.
 */
const ROWS: readonly KeyRow[] = [
    ['max_accommodations', 'vertical', 'SUM', 'UNPUBLISH', 'COMMERCIAL'],
    ['max_venues', 'vertical', 'SUM', 'UNPUBLISH', 'COMMERCIAL'],
    ['max_experiences', 'vertical', 'SUM', 'UNPUBLISH', 'COMMERCIAL'],
    ['max_properties', 'vertical', 'SUM', 'UNPUBLISH', 'COMMERCIAL'],
    ['max_photos_per_accommodation', 'vertical', 'SUM', 'ARCHIVE', 'COMMERCIAL'],
    ['max_photos_per_venue', 'vertical', 'SUM', 'ARCHIVE', 'COMMERCIAL'],
    ['max_photos_per_experience', 'vertical', 'SUM', 'ARCHIVE', 'COMMERCIAL'],
    ['max_active_promotions', 'vertical', 'SUM', 'ARCHIVE', 'COMMERCIAL'],
    ['max_active_private_galleries', 'vertical', 'SUM', 'ARCHIVE', 'COMMERCIAL'],
    ['max_favorites', 'vertical', 'SUM', 'ARCHIVE', 'COMMERCIAL'],
    ['max_collections', 'vertical', 'SUM', 'ARCHIVE', 'COMMERCIAL'],
    ['max_search_history_entries', 'vertical', 'MAX', 'ARCHIVE', 'COMMERCIAL'],
    ['max_staff_accounts', 'vertical', 'SUM', 'DISABLE', 'COMMERCIAL'],
    ['max_active_alerts', 'vertical', 'SUM', 'DISABLE', 'COMMERCIAL'],
    ['max_compare_items', 'vertical', 'MAX', 'NONE', 'COMMERCIAL'],
    ['max_ai_text_improve_per_month', 'vertical', 'SUM', 'DISABLE', 'COMMERCIAL'],
    ['max_ai_chat_per_month', 'vertical', 'SUM', 'DISABLE', 'COMMERCIAL'],
    ['max_ai_chat_consumer_per_month', 'vertical', 'SUM', 'DISABLE', 'COMMERCIAL'],
    ['max_ai_chat_venue_per_month', 'vertical', 'SUM', 'DISABLE', 'COMMERCIAL'],
    ['max_ai_chat_experience_per_month', 'vertical', 'SUM', 'DISABLE', 'COMMERCIAL'],
    ['max_ai_search_per_month', 'vertical', 'SUM', 'DISABLE', 'COMMERCIAL'],
    ['max_ai_support_per_month', 'vertical', 'SUM', 'DISABLE', 'COMMERCIAL'],
    ['max_ai_translate_per_month', 'vertical', 'SUM', 'DISABLE', 'COMMERCIAL'],
    ['max_ai_accommodation_import_per_month', 'vertical', 'SUM', 'DISABLE', 'COMMERCIAL'],
    ['max_ai_faq_draft_per_month', 'vertical', 'SUM', 'DISABLE', 'COMMERCIAL'],
    // HOS-2185: WhatsApp assistant interactions per month (metered, vertical-scoped).
    ['max_whatsapp_interactions_per_month', 'vertical', 'SUM', 'DISABLE', 'COMMERCIAL'],
    // HOS-2589 M-4: how many «para todos» promotions a non-VIP tourist sees in full
    // per page. A value on the TOURIST floor plan, never a code constant.
    ['max_free_visible_promotions', 'vertical', 'MAX', 'NONE', 'COMMERCIAL']
];

/** Every limit (numeric) key the new design keeps. */
export const LIMIT_KEY_DEFINITIONS: readonly CatalogKeyDefinition[] = toDefinitions({
    kind: 'limit',
    rows: ROWS
});
