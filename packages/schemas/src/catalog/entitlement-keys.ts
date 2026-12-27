import type { CatalogKeyDefinition } from './key-attributes.js';
import { type KeyRow, toEntitlementDefinitions } from './key-row.js';

/**
 * Every entitlement (boolean) key the new design keeps.
 *
 * Names and declared attributes ONLY (scope, aggregation, enforcement, class).
 * No value, price or plan assignment lives here (INV:15, INV:16). Some keys have
 * no gate in code today because the old billing gates were removed; later units
 * re-gate them, so they stay in the catalog. Row shape: `[key, scope, aggregation, enforcement, class]`.
 */
const ROWS: readonly KeyRow[] = [
    ['publish_accommodations', 'vertical', 'MAX', 'UNPUBLISH', 'COMMERCIAL'],
    ['publish_venue', 'vertical', 'MAX', 'UNPUBLISH', 'COMMERCIAL'],
    ['publish_experience', 'vertical', 'MAX', 'UNPUBLISH', 'COMMERCIAL'],
    ['edit_accommodation_info', 'vertical', 'MAX', 'NONE', 'COMMERCIAL'],
    ['edit_venue_info', 'vertical', 'MAX', 'NONE', 'COMMERCIAL'],
    ['edit_experience_info', 'vertical', 'MAX', 'NONE', 'COMMERCIAL'],
    ['view_basic_stats', 'vertical', 'MAX', 'NONE', 'COMMERCIAL'],
    ['view_advanced_stats', 'vertical', 'MAX', 'NONE', 'COMMERCIAL'],
    ['respond_reviews', 'vertical', 'MAX', 'NONE', 'COMMERCIAL'],
    ['priority_support', 'global', 'MAX', 'NONE', 'COMMERCIAL'],
    ['featured_listing', 'vertical', 'MAX', 'NONE', 'COMMERCIAL'],
    ['featured_event', 'vertical', 'MAX', 'NONE', 'COMMERCIAL'],
    ['custom_branding', 'vertical', 'MAX', 'NONE', 'COMMERCIAL'],
    ['create_promotions', 'vertical', 'MAX', 'NONE', 'COMMERCIAL'],
    ['manage_experience_departures', 'vertical', 'MAX', 'NONE', 'COMMERCIAL'],
    ['can_use_rich_description', 'vertical', 'MAX', 'NONE', 'COMMERCIAL'],
    ['can_embed_video', 'vertical', 'MAX', 'NONE', 'COMMERCIAL'],
    // HOS-2033: may the owner upload an own MP4 to an accommodation. A separate right from
    // the link (`can_embed_video` is granted to every plan by HOS-2037).
    ['can_upload_accommodation_video', 'vertical', 'MAX', 'NONE', 'COMMERCIAL'],
    // HOS-3066: the same right for a venue and an experience listing. One key per vertical,
    // as `publish_<vertical>` and `edit_<vertical>_info` are: additive, so the accommodation
    // key and its live grants stay untouched.
    ['can_upload_venue_video', 'vertical', 'MAX', 'NONE', 'COMMERCIAL'],
    ['can_upload_experience_video', 'vertical', 'MAX', 'NONE', 'COMMERCIAL'],
    ['can_use_calendar', 'vertical', 'MAX', 'NONE', 'COMMERCIAL'],
    ['can_sync_external_calendar', 'vertical', 'MAX', 'NONE', 'COMMERCIAL'],
    ['can_contact_whatsapp_display', 'vertical', 'MAX', 'NONE', 'COMMERCIAL'],
    ['can_contact_whatsapp_direct', 'vertical', 'MAX', 'NONE', 'COMMERCIAL'],
    ['has_verification_badge', 'global', 'MAX', 'NONE', 'COMMERCIAL'],
    ['download_listing_pdf', 'vertical', 'MAX', 'NONE', 'COMMERCIAL'],
    ['manage_venue_menu', 'vertical', 'MAX', 'NONE', 'COMMERCIAL'],
    ['menu_item_photos', 'vertical', 'MAX', 'NONE', 'COMMERCIAL'],
    ['manage_venue_daily_special', 'vertical', 'MAX', 'NONE', 'COMMERCIAL'],
    ['manage_venue_events', 'vertical', 'MAX', 'NONE', 'COMMERCIAL'],
    // HOS-2259: keys of the «Comer y salir: planes con valor para la noche» epic. Declared first,
    // granted to no plan; the features and their grants arrive in later issues.
    ['venue_event_recurrence', 'vertical', 'MAX', 'NONE', 'COMMERCIAL'],
    ['venue_event_notifications', 'vertical', 'MAX', 'NONE', 'COMMERCIAL'],
    ['venue_event_stats', 'vertical', 'MAX', 'NONE', 'COMMERCIAL'],
    ['venue_guest_list', 'vertical', 'MAX', 'NONE', 'COMMERCIAL'],
    ['venue_reservations', 'vertical', 'MAX', 'NONE', 'COMMERCIAL'],
    ['venue_group_reservations', 'vertical', 'MAX', 'NONE', 'COMMERCIAL'],
    ['multilingual_venue_menu', 'vertical', 'MAX', 'NONE', 'COMMERCIAL'],
    ['menu_qr_scan_metrics', 'vertical', 'MAX', 'NONE', 'COMMERCIAL'],
    ['issue_experience_certificate', 'vertical', 'MAX', 'NONE', 'COMMERCIAL'],
    ['manage_experience_directions', 'vertical', 'MAX', 'NONE', 'COMMERCIAL'],
    ['manage_experience_private_galleries', 'vertical', 'MAX', 'NONE', 'COMMERCIAL'],
    ['multi_property_management', 'vertical', 'MAX', 'NONE', 'COMMERCIAL'],
    ['consolidated_analytics', 'vertical', 'MAX', 'NONE', 'COMMERCIAL'],
    ['centralized_booking', 'vertical', 'MAX', 'NONE', 'COMMERCIAL'],
    ['staff_management', 'vertical', 'MAX', 'NONE', 'COMMERCIAL'],
    ['save_favorites', 'vertical', 'MAX', 'NONE', 'COMMERCIAL'],
    ['write_reviews', 'vertical', 'MAX', 'NONE', 'COMMERCIAL'],
    // Back in the catalog by owner decision (HOS-1626 D-1, 2026-10-19) so the comparison table's reviews row tells the truth.
    ['read_reviews', 'vertical', 'MAX', 'NONE', 'COMMERCIAL'],
    ['price_alerts', 'vertical', 'MAX', 'NONE', 'COMMERCIAL'],
    ['exclusive_deals', 'vertical', 'MAX', 'NONE', 'COMMERCIAL'],
    ['vip_support', 'global', 'MAX', 'NONE', 'COMMERCIAL'],
    ['vip_visibility_access', 'vertical', 'MAX', 'NONE', 'COMMERCIAL'],
    ['vip_promotions_access', 'vertical', 'MAX', 'NONE', 'COMMERCIAL'],
    // HOS-2589 D-4: may an owner publish a «Solo VIP» promotion. One key for the
    // accommodation and venue verticals, read from the owner's own vertical.
    ['vip_only_promotions', 'vertical', 'MAX', 'NONE', 'COMMERCIAL'],
    ['can_compare_accommodations', 'vertical', 'MAX', 'NONE', 'COMMERCIAL'],
    ['can_attach_review_photos', 'vertical', 'MAX', 'NONE', 'COMMERCIAL'],
    ['can_view_search_history', 'vertical', 'MAX', 'NONE', 'COMMERCIAL'],
    ['can_view_recommendations', 'vertical', 'MAX', 'NONE', 'COMMERCIAL'],
    ['can_use_collections', 'vertical', 'MAX', 'NONE', 'COMMERCIAL'],
    ['ai_text_improve', 'vertical', 'MAX', 'NONE', 'COMMERCIAL'],
    ['ai_chat', 'vertical', 'MAX', 'NONE', 'COMMERCIAL'],
    ['ai_search', 'vertical', 'MAX', 'NONE', 'COMMERCIAL'],
    ['ai_support', 'vertical', 'MAX', 'NONE', 'COMMERCIAL'],
    ['ai_translate', 'vertical', 'MAX', 'NONE', 'COMMERCIAL'],
    ['ai_accommodation_import', 'vertical', 'MAX', 'NONE', 'COMMERCIAL'],
    ['ai_faq_draft', 'vertical', 'MAX', 'NONE', 'COMMERCIAL'],
    // HOS-2184 G-6: may the account use the Hospeda AI assistant connector (MCP, from
    // ChatGPT or Claude). Global: one answer per account, granted by any vertical's plan.
    ['ai_assistant_access', 'global', 'MAX', 'NONE', 'COMMERCIAL'],
    // HOS-2185: may the account use the Hospeda WhatsApp assistant. Global: one answer per
    // account, granted by any vertical's plan.
    ['whatsapp_assistant_access', 'global', 'MAX', 'NONE', 'COMMERCIAL'],
    // Two separate keys (HOS-1352 DEC-ENT-006): the public page is granted by Gold only,
    // the carousel presence by Gold and Silver. Who gets which is a plan assignment, not code.
    ['partner_public_page', 'vertical', 'MAX', 'NONE', 'COMMERCIAL'],
    ['partner_carousel_presence', 'vertical', 'MAX', 'NONE', 'COMMERCIAL'],
    ['recover_own_listing', 'vertical', 'MAX', 'NONE', 'BASE'],
    ['subscribe_to_plan', 'vertical', 'MAX', 'NONE', 'BASE'],
    // The activation capability of a vertical (HOS-1436, V2, AC:V2:6/7):
    // granted by the pre-trial version if and only if the vertical declares an
    // activation event AND its trial plan has trial days > 0. BASE class.
    ['activate_trial', 'vertical', 'MAX', 'NONE', 'BASE'],
    // HOS-55: statistics broken down by unit of a complex or hotel.
    ['view_unit_stats', 'vertical', 'MAX', 'NONE', 'COMMERCIAL']
];

/**
 * The key of the vertical's activation capability (HOS-1436, V2).
 *
 * Exported so `V5` and `V4.2` import the literal instead of repeating it. It is
 * the key the `si y sólo si` of `G-R3` half (c) is about.
 */
export const VERTICAL_ACTIVATION_KEY = 'activate_trial';

/** Every entitlement (boolean) key the new design keeps. */
export const ENTITLEMENT_KEY_DEFINITIONS: readonly CatalogKeyDefinition[] =
    toEntitlementDefinitions({
        rows: ROWS
    });
