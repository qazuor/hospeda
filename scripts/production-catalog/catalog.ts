import { createHash } from 'node:crypto';

/** Largest PostgreSQL int4 value; Coord-41 represents the measured unlimited limits with it. */
export const UNLIMITED_LIMIT_VALUE = 2147483647;

export interface PlanCatalogDefinition {
    readonly vertical: 'accommodation' | 'venue' | 'experience' | 'tourist' | 'partner';
    readonly slug: string;
    readonly name: string;
    readonly pricingOrder: number;
    readonly role: 'trial' | 'pre_trial' | 'floor' | null;
    /**
     * `plan.family` (HOS-55): set on an ordinary accommodation plan, `null` on any
     * other. Absent only in the projection of a migration older than the column.
     */
    readonly family?: 'SINGLE' | 'COMPLEX' | 'HOTEL' | null;
    readonly version: {
        readonly rank: number;
        readonly sellable: boolean;
        readonly current: boolean;
        readonly graceDays: number;
        readonly trialDays: number;
        readonly allowsPause: boolean;
        readonly inheritsTouristVip: boolean;
        readonly entitlements: readonly {
            readonly key: string;
            readonly planQuota?: number;
            readonly trialQuota?: number;
        }[];
        readonly limits: readonly { readonly key: string; readonly value: number }[];
    };
}

export const PRODUCTION_PLAN_CATALOG = [
    {
        vertical: 'accommodation',
        slug: 'owner-basico',
        name: 'Alojamiento Básico',
        pricingOrder: 1,
        role: null,
        family: 'SINGLE',
        version: {
            rank: 10,
            sellable: true,
            current: true,
            graceDays: 10,
            trialDays: 30,
            allowsPause: true,
            inheritsTouristVip: true,
            entitlements: [
                {
                    key: 'save_favorites'
                },
                {
                    key: 'write_reviews'
                },
                {
                    key: 'read_reviews'
                },
                {
                    key: 'price_alerts'
                },
                {
                    key: 'exclusive_deals'
                },
                {
                    key: 'vip_support'
                },
                {
                    key: 'vip_visibility_access'
                },
                {
                    key: 'vip_promotions_access'
                },
                {
                    key: 'can_compare_accommodations'
                },
                {
                    key: 'can_attach_review_photos'
                },
                {
                    key: 'can_view_search_history'
                },
                {
                    key: 'can_view_recommendations'
                },
                {
                    key: 'can_contact_whatsapp_display'
                },
                {
                    key: 'can_contact_whatsapp_direct'
                },
                {
                    key: 'can_use_collections'
                },
                {
                    key: 'publish_accommodations'
                },
                {
                    key: 'edit_accommodation_info'
                },
                {
                    key: 'view_basic_stats'
                },
                {
                    key: 'respond_reviews'
                },
                {
                    key: 'can_use_calendar'
                },
                {
                    key: 'create_promotions'
                },
                {
                    key: 'ai_text_improve',
                    planQuota: 50,
                    trialQuota: 50
                },
                {
                    key: 'ai_chat',
                    planQuota: 50,
                    trialQuota: 50
                },
                {
                    key: 'ai_faq_draft'
                },
                {
                    key: 'ai_translate',
                    planQuota: 200,
                    trialQuota: 200
                },
                {
                    key: 'ai_accommodation_import',
                    planQuota: 10,
                    trialQuota: 10
                }
            ],
            limits: [
                {
                    key: 'max_favorites',
                    value: UNLIMITED_LIMIT_VALUE
                },
                {
                    key: 'max_active_alerts',
                    value: UNLIMITED_LIMIT_VALUE
                },
                {
                    key: 'max_compare_items',
                    value: 5
                },
                {
                    key: 'max_ai_search_per_month',
                    value: 200
                },
                {
                    key: 'max_ai_chat_consumer_per_month',
                    value: 200
                },
                {
                    key: 'max_search_history_entries',
                    value: 200
                },
                {
                    key: 'max_collections',
                    value: 25
                },
                {
                    key: 'max_accommodations',
                    value: 1
                },
                {
                    key: 'max_photos_per_accommodation',
                    value: 15
                },
                {
                    key: 'max_active_promotions',
                    value: 2
                },
                {
                    key: 'max_ai_text_improve_per_month',
                    value: 50
                },
                {
                    key: 'max_ai_faq_draft_per_month',
                    value: 50
                },
                {
                    key: 'max_ai_chat_per_month',
                    value: 50
                },
                {
                    key: 'max_ai_translate_per_month',
                    value: 200
                },
                {
                    key: 'max_ai_accommodation_import_per_month',
                    value: 10
                }
            ]
        }
    },
    {
        vertical: 'accommodation',
        slug: 'owner-pro',
        name: 'Alojamiento Profesional',
        pricingOrder: 2,
        role: null,
        family: 'SINGLE',
        version: {
            rank: 20,
            sellable: true,
            current: true,
            graceDays: 10,
            trialDays: 30,
            allowsPause: true,
            inheritsTouristVip: true,
            entitlements: [
                {
                    key: 'save_favorites'
                },
                {
                    key: 'write_reviews'
                },
                {
                    key: 'read_reviews'
                },
                {
                    key: 'price_alerts'
                },
                {
                    key: 'exclusive_deals'
                },
                {
                    key: 'vip_support'
                },
                {
                    key: 'vip_visibility_access'
                },
                {
                    key: 'vip_promotions_access'
                },
                {
                    key: 'can_compare_accommodations'
                },
                {
                    key: 'can_attach_review_photos'
                },
                {
                    key: 'can_view_search_history'
                },
                {
                    key: 'can_view_recommendations'
                },
                {
                    key: 'can_contact_whatsapp_display'
                },
                {
                    key: 'can_contact_whatsapp_direct'
                },
                {
                    key: 'can_use_collections'
                },
                {
                    key: 'publish_accommodations'
                },
                {
                    key: 'edit_accommodation_info'
                },
                {
                    key: 'view_basic_stats'
                },
                {
                    key: 'respond_reviews'
                },
                {
                    key: 'priority_support'
                },
                {
                    key: 'featured_listing'
                },
                {
                    key: 'create_promotions'
                },
                {
                    key: 'can_use_rich_description'
                },
                {
                    key: 'can_embed_video'
                },
                {
                    key: 'can_use_calendar'
                },
                {
                    key: 'can_sync_external_calendar'
                },
                {
                    key: 'ai_text_improve',
                    planQuota: 250,
                    trialQuota: 50
                },
                {
                    key: 'ai_chat',
                    planQuota: 250,
                    trialQuota: 50
                },
                {
                    key: 'ai_faq_draft'
                },
                {
                    key: 'ai_translate',
                    planQuota: 1000,
                    trialQuota: 200
                },
                {
                    key: 'ai_accommodation_import',
                    planQuota: 50,
                    trialQuota: 10
                }
            ],
            limits: [
                {
                    key: 'max_favorites',
                    value: UNLIMITED_LIMIT_VALUE
                },
                {
                    key: 'max_active_alerts',
                    value: UNLIMITED_LIMIT_VALUE
                },
                {
                    key: 'max_compare_items',
                    value: 5
                },
                {
                    key: 'max_ai_search_per_month',
                    value: 200
                },
                {
                    key: 'max_ai_chat_consumer_per_month',
                    value: 200
                },
                {
                    key: 'max_search_history_entries',
                    value: 200
                },
                {
                    key: 'max_collections',
                    value: 25
                },
                {
                    key: 'max_accommodations',
                    value: 3
                },
                {
                    key: 'max_photos_per_accommodation',
                    value: 30
                },
                {
                    key: 'max_active_promotions',
                    value: 5
                },
                {
                    key: 'max_ai_text_improve_per_month',
                    value: 250
                },
                {
                    key: 'max_ai_faq_draft_per_month',
                    value: 250
                },
                {
                    key: 'max_ai_chat_per_month',
                    value: 250
                },
                {
                    key: 'max_ai_translate_per_month',
                    value: 1000
                },
                {
                    key: 'max_ai_accommodation_import_per_month',
                    value: 50
                }
            ]
        }
    },
    {
        vertical: 'accommodation',
        slug: 'owner-premium',
        name: 'Alojamiento Premium',
        pricingOrder: 3,
        role: null,
        family: 'SINGLE',
        version: {
            rank: 30,
            sellable: true,
            current: true,
            graceDays: 10,
            trialDays: 30,
            allowsPause: true,
            inheritsTouristVip: true,
            entitlements: [
                {
                    key: 'save_favorites'
                },
                {
                    key: 'write_reviews'
                },
                {
                    key: 'read_reviews'
                },
                {
                    key: 'price_alerts'
                },
                {
                    key: 'exclusive_deals'
                },
                {
                    key: 'vip_support'
                },
                {
                    key: 'vip_visibility_access'
                },
                {
                    key: 'vip_promotions_access'
                },
                {
                    key: 'can_compare_accommodations'
                },
                {
                    key: 'can_attach_review_photos'
                },
                {
                    key: 'can_view_search_history'
                },
                {
                    key: 'can_view_recommendations'
                },
                {
                    key: 'can_contact_whatsapp_display'
                },
                {
                    key: 'can_contact_whatsapp_direct'
                },
                {
                    key: 'can_use_collections'
                },
                {
                    key: 'publish_accommodations'
                },
                {
                    key: 'edit_accommodation_info'
                },
                {
                    key: 'view_basic_stats'
                },
                {
                    key: 'view_advanced_stats'
                },
                {
                    key: 'respond_reviews'
                },
                {
                    key: 'priority_support'
                },
                {
                    key: 'featured_listing'
                },
                {
                    key: 'custom_branding'
                },
                {
                    key: 'create_promotions'
                },
                {
                    key: 'can_use_rich_description'
                },
                {
                    key: 'can_embed_video'
                },
                {
                    key: 'can_use_calendar'
                },
                {
                    key: 'can_sync_external_calendar'
                },
                {
                    key: 'has_verification_badge'
                },
                {
                    key: 'ai_text_improve',
                    planQuota: 1250,
                    trialQuota: 50
                },
                {
                    key: 'ai_chat',
                    planQuota: 1250,
                    trialQuota: 50
                },
                {
                    key: 'ai_faq_draft'
                },
                {
                    key: 'ai_translate',
                    planQuota: 5000,
                    trialQuota: 200
                },
                {
                    key: 'ai_accommodation_import',
                    planQuota: 250,
                    trialQuota: 10
                }
            ],
            limits: [
                {
                    key: 'max_favorites',
                    value: UNLIMITED_LIMIT_VALUE
                },
                {
                    key: 'max_active_alerts',
                    value: UNLIMITED_LIMIT_VALUE
                },
                {
                    key: 'max_compare_items',
                    value: 5
                },
                {
                    key: 'max_ai_search_per_month',
                    value: 200
                },
                {
                    key: 'max_ai_chat_consumer_per_month',
                    value: 200
                },
                {
                    key: 'max_search_history_entries',
                    value: 200
                },
                {
                    key: 'max_collections',
                    value: 25
                },
                {
                    key: 'max_accommodations',
                    value: 10
                },
                {
                    key: 'max_photos_per_accommodation',
                    value: 50
                },
                {
                    key: 'max_active_promotions',
                    value: UNLIMITED_LIMIT_VALUE
                },
                {
                    key: 'max_ai_text_improve_per_month',
                    value: 1250
                },
                {
                    key: 'max_ai_faq_draft_per_month',
                    value: 1250
                },
                {
                    key: 'max_ai_chat_per_month',
                    value: 1250
                },
                {
                    key: 'max_ai_translate_per_month',
                    value: 5000
                },
                {
                    key: 'max_ai_accommodation_import_per_month',
                    value: 250
                }
            ]
        }
    },
    {
        vertical: 'venue',
        slug: 'venue-basico',
        name: 'Comer y salir Básico',
        pricingOrder: 1,
        role: null,
        family: null,
        version: {
            rank: 10,
            sellable: true,
            current: true,
            graceDays: 10,
            trialDays: 30,
            allowsPause: true,
            inheritsTouristVip: true,
            entitlements: [
                {
                    key: 'save_favorites'
                },
                {
                    key: 'write_reviews'
                },
                {
                    key: 'read_reviews'
                },
                {
                    key: 'price_alerts'
                },
                {
                    key: 'exclusive_deals'
                },
                {
                    key: 'vip_support'
                },
                {
                    key: 'vip_visibility_access'
                },
                {
                    key: 'vip_promotions_access'
                },
                {
                    key: 'can_compare_accommodations'
                },
                {
                    key: 'can_attach_review_photos'
                },
                {
                    key: 'can_view_search_history'
                },
                {
                    key: 'can_view_recommendations'
                },
                {
                    key: 'can_contact_whatsapp_display'
                },
                {
                    key: 'can_contact_whatsapp_direct'
                },
                {
                    key: 'can_use_collections'
                },
                {
                    key: 'edit_venue_info'
                },
                {
                    key: 'publish_venue'
                },
                {
                    key: 'view_basic_stats'
                }
            ],
            limits: [
                {
                    key: 'max_favorites',
                    value: UNLIMITED_LIMIT_VALUE
                },
                {
                    key: 'max_active_alerts',
                    value: UNLIMITED_LIMIT_VALUE
                },
                {
                    key: 'max_compare_items',
                    value: 5
                },
                {
                    key: 'max_ai_search_per_month',
                    value: 200
                },
                {
                    key: 'max_ai_chat_consumer_per_month',
                    value: 200
                },
                {
                    key: 'max_search_history_entries',
                    value: 200
                },
                {
                    key: 'max_collections',
                    value: 25
                },
                {
                    key: 'max_venues',
                    value: 1
                },
                {
                    key: 'max_ai_chat_venue_per_month',
                    value: 0
                },
                {
                    key: 'max_ai_faq_draft_per_month',
                    value: 0
                },
                {
                    key: 'max_active_private_galleries',
                    value: 0
                }
            ]
        }
    },
    {
        vertical: 'venue',
        slug: 'venue-pro',
        name: 'Comer y salir Profesional',
        pricingOrder: 2,
        role: null,
        family: null,
        version: {
            rank: 20,
            sellable: true,
            current: true,
            graceDays: 10,
            trialDays: 30,
            allowsPause: true,
            inheritsTouristVip: true,
            entitlements: [
                {
                    key: 'save_favorites'
                },
                {
                    key: 'write_reviews'
                },
                {
                    key: 'read_reviews'
                },
                {
                    key: 'price_alerts'
                },
                {
                    key: 'exclusive_deals'
                },
                {
                    key: 'vip_support'
                },
                {
                    key: 'vip_visibility_access'
                },
                {
                    key: 'vip_promotions_access'
                },
                {
                    key: 'can_compare_accommodations'
                },
                {
                    key: 'can_attach_review_photos'
                },
                {
                    key: 'can_view_search_history'
                },
                {
                    key: 'can_view_recommendations'
                },
                {
                    key: 'can_contact_whatsapp_display'
                },
                {
                    key: 'can_contact_whatsapp_direct'
                },
                {
                    key: 'can_use_collections'
                },
                {
                    key: 'edit_venue_info'
                },
                {
                    key: 'publish_venue'
                },
                {
                    key: 'view_basic_stats'
                },
                {
                    key: 'manage_venue_menu'
                },
                {
                    key: 'manage_venue_daily_special'
                },
                {
                    key: 'manage_venue_events'
                }
            ],
            limits: [
                {
                    key: 'max_favorites',
                    value: UNLIMITED_LIMIT_VALUE
                },
                {
                    key: 'max_active_alerts',
                    value: UNLIMITED_LIMIT_VALUE
                },
                {
                    key: 'max_compare_items',
                    value: 5
                },
                {
                    key: 'max_ai_search_per_month',
                    value: 200
                },
                {
                    key: 'max_ai_chat_consumer_per_month',
                    value: 200
                },
                {
                    key: 'max_search_history_entries',
                    value: 200
                },
                {
                    key: 'max_collections',
                    value: 25
                },
                {
                    key: 'max_venues',
                    value: 3
                },
                {
                    key: 'max_ai_chat_venue_per_month',
                    value: 0
                },
                {
                    key: 'max_ai_faq_draft_per_month',
                    value: 0
                },
                {
                    key: 'max_active_private_galleries',
                    value: 0
                }
            ]
        }
    },
    {
        vertical: 'venue',
        slug: 'venue-premium',
        name: 'Comer y salir Premium',
        pricingOrder: 3,
        role: null,
        family: null,
        version: {
            rank: 30,
            sellable: true,
            current: true,
            graceDays: 10,
            trialDays: 30,
            allowsPause: true,
            inheritsTouristVip: true,
            entitlements: [
                {
                    key: 'save_favorites'
                },
                {
                    key: 'write_reviews'
                },
                {
                    key: 'read_reviews'
                },
                {
                    key: 'price_alerts'
                },
                {
                    key: 'exclusive_deals'
                },
                {
                    key: 'vip_support'
                },
                {
                    key: 'vip_visibility_access'
                },
                {
                    key: 'vip_promotions_access'
                },
                {
                    key: 'can_compare_accommodations'
                },
                {
                    key: 'can_attach_review_photos'
                },
                {
                    key: 'can_view_search_history'
                },
                {
                    key: 'can_view_recommendations'
                },
                {
                    key: 'can_contact_whatsapp_display'
                },
                {
                    key: 'can_contact_whatsapp_direct'
                },
                {
                    key: 'can_use_collections'
                },
                {
                    key: 'edit_venue_info'
                },
                {
                    key: 'publish_venue'
                },
                {
                    key: 'view_basic_stats'
                },
                {
                    key: 'download_listing_pdf'
                },
                {
                    key: 'manage_venue_menu'
                },
                {
                    key: 'manage_venue_daily_special'
                },
                {
                    key: 'manage_venue_events'
                },
                {
                    key: 'menu_item_photos'
                },
                {
                    key: 'ai_chat',
                    planQuota: 1250,
                    trialQuota: 50
                },
                {
                    key: 'ai_faq_draft'
                },
                {
                    key: 'multilingual_venue_menu'
                },
                {
                    key: 'menu_qr_scan_metrics'
                }
            ],
            limits: [
                {
                    key: 'max_favorites',
                    value: UNLIMITED_LIMIT_VALUE
                },
                {
                    key: 'max_active_alerts',
                    value: UNLIMITED_LIMIT_VALUE
                },
                {
                    key: 'max_compare_items',
                    value: 5
                },
                {
                    key: 'max_ai_search_per_month',
                    value: 200
                },
                {
                    key: 'max_ai_chat_consumer_per_month',
                    value: 200
                },
                {
                    key: 'max_search_history_entries',
                    value: 200
                },
                {
                    key: 'max_collections',
                    value: 25
                },
                {
                    key: 'max_venues',
                    value: 5
                },
                {
                    key: 'max_ai_faq_draft_per_month',
                    value: 1250
                },
                {
                    key: 'max_ai_chat_venue_per_month',
                    value: 1250
                },
                {
                    key: 'max_active_private_galleries',
                    value: 0
                }
            ]
        }
    },
    {
        vertical: 'experience',
        slug: 'experience-basico',
        name: 'Experiencias Básico',
        pricingOrder: 1,
        role: null,
        family: null,
        version: {
            rank: 10,
            sellable: true,
            current: true,
            graceDays: 10,
            trialDays: 30,
            allowsPause: true,
            inheritsTouristVip: true,
            entitlements: [
                {
                    key: 'save_favorites'
                },
                {
                    key: 'write_reviews'
                },
                {
                    key: 'read_reviews'
                },
                {
                    key: 'price_alerts'
                },
                {
                    key: 'exclusive_deals'
                },
                {
                    key: 'vip_support'
                },
                {
                    key: 'vip_visibility_access'
                },
                {
                    key: 'vip_promotions_access'
                },
                {
                    key: 'can_compare_accommodations'
                },
                {
                    key: 'can_attach_review_photos'
                },
                {
                    key: 'can_view_search_history'
                },
                {
                    key: 'can_view_recommendations'
                },
                {
                    key: 'can_contact_whatsapp_display'
                },
                {
                    key: 'can_contact_whatsapp_direct'
                },
                {
                    key: 'can_use_collections'
                },
                {
                    key: 'edit_experience_info'
                },
                {
                    key: 'publish_experience'
                },
                {
                    key: 'view_basic_stats'
                }
            ],
            limits: [
                {
                    key: 'max_favorites',
                    value: UNLIMITED_LIMIT_VALUE
                },
                {
                    key: 'max_active_alerts',
                    value: UNLIMITED_LIMIT_VALUE
                },
                {
                    key: 'max_compare_items',
                    value: 5
                },
                {
                    key: 'max_ai_search_per_month',
                    value: 200
                },
                {
                    key: 'max_ai_chat_consumer_per_month',
                    value: 200
                },
                {
                    key: 'max_search_history_entries',
                    value: 200
                },
                {
                    key: 'max_collections',
                    value: 25
                },
                {
                    key: 'max_experiences',
                    value: 1
                },
                {
                    key: 'max_ai_chat_experience_per_month',
                    value: 0
                },
                {
                    key: 'max_ai_faq_draft_per_month',
                    value: 0
                },
                {
                    key: 'max_active_private_galleries',
                    value: 0
                }
            ]
        }
    },
    {
        vertical: 'experience',
        slug: 'experience-pro',
        name: 'Experiencias Profesional',
        pricingOrder: 2,
        role: null,
        family: null,
        version: {
            rank: 20,
            sellable: true,
            current: true,
            graceDays: 10,
            trialDays: 30,
            allowsPause: true,
            inheritsTouristVip: true,
            entitlements: [
                {
                    key: 'save_favorites'
                },
                {
                    key: 'write_reviews'
                },
                {
                    key: 'read_reviews'
                },
                {
                    key: 'price_alerts'
                },
                {
                    key: 'exclusive_deals'
                },
                {
                    key: 'vip_support'
                },
                {
                    key: 'vip_visibility_access'
                },
                {
                    key: 'vip_promotions_access'
                },
                {
                    key: 'can_compare_accommodations'
                },
                {
                    key: 'can_attach_review_photos'
                },
                {
                    key: 'can_view_search_history'
                },
                {
                    key: 'can_view_recommendations'
                },
                {
                    key: 'can_contact_whatsapp_display'
                },
                {
                    key: 'can_contact_whatsapp_direct'
                },
                {
                    key: 'can_use_collections'
                },
                {
                    key: 'edit_experience_info'
                },
                {
                    key: 'publish_experience'
                },
                {
                    key: 'view_basic_stats'
                },
                {
                    key: 'manage_experience_directions'
                },
                {
                    key: 'issue_experience_certificate'
                }
            ],
            limits: [
                {
                    key: 'max_favorites',
                    value: UNLIMITED_LIMIT_VALUE
                },
                {
                    key: 'max_active_alerts',
                    value: UNLIMITED_LIMIT_VALUE
                },
                {
                    key: 'max_compare_items',
                    value: 5
                },
                {
                    key: 'max_ai_search_per_month',
                    value: 200
                },
                {
                    key: 'max_ai_chat_consumer_per_month',
                    value: 200
                },
                {
                    key: 'max_search_history_entries',
                    value: 200
                },
                {
                    key: 'max_collections',
                    value: 25
                },
                {
                    key: 'max_experiences',
                    value: 5
                },
                {
                    key: 'max_ai_chat_experience_per_month',
                    value: 0
                },
                {
                    key: 'max_ai_faq_draft_per_month',
                    value: 0
                },
                {
                    key: 'max_active_private_galleries',
                    value: 0
                }
            ]
        }
    },
    {
        vertical: 'experience',
        slug: 'experience-premium',
        name: 'Experiencias Premium',
        pricingOrder: 3,
        role: null,
        family: null,
        version: {
            rank: 30,
            sellable: true,
            current: true,
            graceDays: 10,
            trialDays: 30,
            allowsPause: true,
            inheritsTouristVip: true,
            entitlements: [
                {
                    key: 'save_favorites'
                },
                {
                    key: 'write_reviews'
                },
                {
                    key: 'read_reviews'
                },
                {
                    key: 'price_alerts'
                },
                {
                    key: 'exclusive_deals'
                },
                {
                    key: 'vip_support'
                },
                {
                    key: 'vip_visibility_access'
                },
                {
                    key: 'vip_promotions_access'
                },
                {
                    key: 'can_compare_accommodations'
                },
                {
                    key: 'can_attach_review_photos'
                },
                {
                    key: 'can_view_search_history'
                },
                {
                    key: 'can_view_recommendations'
                },
                {
                    key: 'can_contact_whatsapp_display'
                },
                {
                    key: 'can_contact_whatsapp_direct'
                },
                {
                    key: 'can_use_collections'
                },
                {
                    key: 'edit_experience_info'
                },
                {
                    key: 'publish_experience'
                },
                {
                    key: 'view_basic_stats'
                },
                {
                    key: 'download_listing_pdf'
                },
                {
                    key: 'manage_experience_directions'
                },
                {
                    key: 'issue_experience_certificate'
                },
                {
                    key: 'ai_chat',
                    planQuota: 1250,
                    trialQuota: 50
                },
                {
                    key: 'ai_faq_draft'
                },
                {
                    key: 'manage_experience_private_galleries'
                }
            ],
            limits: [
                {
                    key: 'max_favorites',
                    value: UNLIMITED_LIMIT_VALUE
                },
                {
                    key: 'max_active_alerts',
                    value: UNLIMITED_LIMIT_VALUE
                },
                {
                    key: 'max_compare_items',
                    value: 5
                },
                {
                    key: 'max_ai_search_per_month',
                    value: 200
                },
                {
                    key: 'max_ai_chat_consumer_per_month',
                    value: 200
                },
                {
                    key: 'max_search_history_entries',
                    value: 200
                },
                {
                    key: 'max_collections',
                    value: 25
                },
                {
                    key: 'max_experiences',
                    value: 10
                },
                {
                    key: 'max_ai_faq_draft_per_month',
                    value: 1250
                },
                {
                    key: 'max_ai_chat_experience_per_month',
                    value: 1250
                },
                {
                    key: 'max_active_private_galleries',
                    value: 20
                }
            ]
        }
    },
    {
        vertical: 'tourist',
        slug: 'tourist-vip',
        name: 'Turista VIP',
        pricingOrder: 3,
        role: null,
        family: null,
        version: {
            rank: 10,
            sellable: true,
            current: true,
            graceDays: 10,
            trialDays: 30,
            allowsPause: true,
            inheritsTouristVip: false,
            entitlements: [
                {
                    key: 'save_favorites'
                },
                {
                    key: 'write_reviews'
                },
                {
                    key: 'read_reviews'
                },
                {
                    key: 'price_alerts'
                },
                {
                    key: 'exclusive_deals'
                },
                {
                    key: 'vip_support'
                },
                {
                    key: 'vip_visibility_access'
                },
                {
                    key: 'vip_promotions_access'
                },
                {
                    key: 'can_compare_accommodations'
                },
                {
                    key: 'can_attach_review_photos'
                },
                {
                    key: 'can_view_search_history'
                },
                {
                    key: 'can_view_recommendations'
                },
                {
                    key: 'can_contact_whatsapp_display'
                },
                {
                    key: 'can_contact_whatsapp_direct'
                },
                {
                    key: 'can_use_collections'
                },
                {
                    key: 'ai_search',
                    planQuota: 200,
                    trialQuota: 200
                },
                {
                    key: 'ai_chat',
                    planQuota: 200,
                    trialQuota: 200
                }
            ],
            limits: [
                {
                    key: 'max_favorites',
                    value: UNLIMITED_LIMIT_VALUE
                },
                {
                    key: 'max_active_alerts',
                    value: UNLIMITED_LIMIT_VALUE
                },
                {
                    key: 'max_compare_items',
                    value: 5
                },
                {
                    key: 'max_ai_search_per_month',
                    value: 200
                },
                {
                    key: 'max_ai_chat_consumer_per_month',
                    value: 200
                },
                {
                    key: 'max_search_history_entries',
                    value: 200
                },
                {
                    key: 'max_collections',
                    value: 25
                }
            ]
        }
    },
    {
        vertical: 'partner',
        slug: 'partner-silver',
        name: 'Partner Plata',
        pricingOrder: 2,
        role: null,
        family: null,
        version: {
            rank: 10,
            sellable: true,
            current: true,
            graceDays: 10,
            trialDays: 0,
            allowsPause: true,
            inheritsTouristVip: false,
            entitlements: [
                {
                    key: 'partner_carousel_presence'
                }
            ],
            limits: []
        }
    },
    {
        vertical: 'partner',
        slug: 'partner-gold',
        name: 'Partner Oro',
        pricingOrder: 3,
        role: null,
        family: null,
        version: {
            rank: 20,
            sellable: true,
            current: true,
            graceDays: 10,
            trialDays: 0,
            allowsPause: true,
            inheritsTouristVip: false,
            entitlements: [
                {
                    key: 'partner_public_page'
                },
                {
                    key: 'partner_carousel_presence'
                }
            ],
            limits: []
        }
    },
    {
        vertical: 'accommodation',
        slug: 'trial',
        name: 'Alojamiento Prueba',
        pricingOrder: 0,
        role: 'trial',
        family: null,
        version: {
            rank: 0,
            sellable: false,
            current: true,
            graceDays: 10,
            trialDays: 30,
            allowsPause: false,
            inheritsTouristVip: false,
            entitlements: [],
            limits: [
                {
                    key: 'max_accommodations',
                    value: 1
                }
            ]
        }
    },
    {
        vertical: 'accommodation',
        slug: 'pre-trial',
        name: 'Alojamiento Antes de la prueba',
        pricingOrder: 0,
        role: 'pre_trial',
        family: null,
        version: {
            rank: 0,
            sellable: false,
            current: true,
            graceDays: 10,
            trialDays: 0,
            allowsPause: false,
            inheritsTouristVip: false,
            entitlements: [
                {
                    key: 'subscribe_to_plan'
                },
                {
                    key: 'activate_trial'
                }
            ],
            limits: []
        }
    },
    {
        vertical: 'accommodation',
        slug: 'floor',
        name: 'Alojamiento Gratis',
        pricingOrder: 0,
        role: 'floor',
        family: null,
        version: {
            rank: 0,
            sellable: false,
            current: true,
            graceDays: 10,
            trialDays: 0,
            allowsPause: false,
            inheritsTouristVip: false,
            entitlements: [
                {
                    key: 'subscribe_to_plan'
                },
                {
                    key: 'recover_own_listing'
                }
            ],
            limits: []
        }
    },
    {
        vertical: 'venue',
        slug: 'trial',
        name: 'Comer y salir Prueba',
        pricingOrder: 0,
        role: 'trial',
        family: null,
        version: {
            rank: 0,
            sellable: false,
            current: true,
            graceDays: 10,
            trialDays: 30,
            allowsPause: false,
            inheritsTouristVip: false,
            entitlements: [],
            limits: [
                {
                    key: 'max_venues',
                    value: 1
                }
            ]
        }
    },
    {
        vertical: 'venue',
        slug: 'pre-trial',
        name: 'Comer y salir Antes de la prueba',
        pricingOrder: 0,
        role: 'pre_trial',
        family: null,
        version: {
            rank: 0,
            sellable: false,
            current: true,
            graceDays: 10,
            trialDays: 0,
            allowsPause: false,
            inheritsTouristVip: false,
            entitlements: [
                {
                    key: 'subscribe_to_plan'
                },
                {
                    key: 'activate_trial'
                }
            ],
            limits: []
        }
    },
    {
        vertical: 'venue',
        slug: 'floor',
        name: 'Comer y salir Gratis',
        pricingOrder: 0,
        role: 'floor',
        family: null,
        version: {
            rank: 0,
            sellable: false,
            current: true,
            graceDays: 10,
            trialDays: 0,
            allowsPause: false,
            inheritsTouristVip: false,
            entitlements: [
                {
                    key: 'subscribe_to_plan'
                },
                {
                    key: 'recover_own_listing'
                }
            ],
            limits: []
        }
    },
    {
        vertical: 'experience',
        slug: 'trial',
        name: 'Experiencias Prueba',
        pricingOrder: 0,
        role: 'trial',
        family: null,
        version: {
            rank: 0,
            sellable: false,
            current: true,
            graceDays: 10,
            trialDays: 30,
            allowsPause: false,
            inheritsTouristVip: false,
            entitlements: [],
            limits: [
                {
                    key: 'max_experiences',
                    value: 1
                }
            ]
        }
    },
    {
        vertical: 'experience',
        slug: 'pre-trial',
        name: 'Experiencias Antes de la prueba',
        pricingOrder: 0,
        role: 'pre_trial',
        family: null,
        version: {
            rank: 0,
            sellable: false,
            current: true,
            graceDays: 10,
            trialDays: 0,
            allowsPause: false,
            inheritsTouristVip: false,
            entitlements: [
                {
                    key: 'subscribe_to_plan'
                },
                {
                    key: 'activate_trial'
                }
            ],
            limits: []
        }
    },
    {
        vertical: 'experience',
        slug: 'floor',
        name: 'Experiencias Gratis',
        pricingOrder: 0,
        role: 'floor',
        family: null,
        version: {
            rank: 0,
            sellable: false,
            current: true,
            graceDays: 10,
            trialDays: 0,
            allowsPause: false,
            inheritsTouristVip: false,
            entitlements: [
                {
                    key: 'subscribe_to_plan'
                },
                {
                    key: 'recover_own_listing'
                }
            ],
            limits: []
        }
    },
    {
        vertical: 'tourist',
        slug: 'trial',
        name: 'Turista Prueba',
        pricingOrder: 0,
        role: 'trial',
        family: null,
        version: {
            rank: 0,
            sellable: false,
            current: true,
            graceDays: 10,
            trialDays: 30,
            allowsPause: false,
            inheritsTouristVip: false,
            entitlements: [],
            limits: []
        }
    },
    {
        vertical: 'tourist',
        slug: 'pre-trial',
        name: 'Turista Antes de la prueba',
        pricingOrder: 0,
        role: 'pre_trial',
        family: null,
        version: {
            rank: 0,
            sellable: false,
            current: true,
            graceDays: 10,
            trialDays: 0,
            allowsPause: false,
            inheritsTouristVip: false,
            entitlements: [
                {
                    key: 'subscribe_to_plan'
                },
                {
                    key: 'activate_trial'
                }
            ],
            limits: []
        }
    },
    {
        vertical: 'tourist',
        slug: 'floor',
        name: 'Turista Gratis',
        pricingOrder: 0,
        role: 'floor',
        family: null,
        version: {
            rank: 0,
            sellable: false,
            current: true,
            graceDays: 10,
            trialDays: 0,
            allowsPause: false,
            inheritsTouristVip: false,
            entitlements: [
                {
                    key: 'subscribe_to_plan'
                },
                {
                    key: 'recover_own_listing'
                },
                {
                    key: 'save_favorites'
                },
                {
                    key: 'write_reviews'
                },
                {
                    key: 'read_reviews'
                },
                {
                    key: 'ai_search',
                    planQuota: 10,
                    trialQuota: 10
                },
                {
                    key: 'ai_chat',
                    planQuota: 10,
                    trialQuota: 10
                }
            ],
            limits: [
                {
                    key: 'max_favorites',
                    value: 5
                },
                {
                    key: 'max_ai_search_per_month',
                    value: 10
                },
                {
                    key: 'max_ai_chat_consumer_per_month',
                    value: 10
                }
            ]
        }
    },
    {
        vertical: 'partner',
        slug: 'trial',
        name: 'Partner Prueba',
        pricingOrder: 0,
        role: 'trial',
        family: null,
        version: {
            rank: 0,
            sellable: false,
            current: true,
            graceDays: 10,
            trialDays: 0,
            allowsPause: false,
            inheritsTouristVip: false,
            entitlements: [],
            limits: []
        }
    },
    {
        vertical: 'partner',
        slug: 'pre-trial',
        name: 'Partner Antes de la prueba',
        pricingOrder: 0,
        role: 'pre_trial',
        family: null,
        version: {
            rank: 0,
            sellable: false,
            current: true,
            graceDays: 10,
            trialDays: 0,
            allowsPause: false,
            inheritsTouristVip: false,
            entitlements: [
                {
                    key: 'subscribe_to_plan'
                }
            ],
            limits: []
        }
    },
    {
        vertical: 'partner',
        slug: 'floor',
        name: 'Partner Gratis',
        pricingOrder: 0,
        role: 'floor',
        family: null,
        version: {
            rank: 0,
            sellable: false,
            current: true,
            graceDays: 10,
            trialDays: 0,
            allowsPause: false,
            inheritsTouristVip: false,
            entitlements: [
                {
                    key: 'subscribe_to_plan'
                },
                {
                    key: 'recover_own_listing'
                }
            ],
            limits: []
        }
    }
] as const satisfies readonly PlanCatalogDefinition[];

/**
 * Catalog publications after the immutable V2.4b baseline. Owned by the seed
 * package (migration 0133 consumes the entitlement list, HOS-2037; migration 0156
 * the quota-grant list, HOS-2077; migration 0188 the tourist-key removals from the
 * owner plans, HOS-2398; migration 0191 the HOS-2589 promotion grants; migration 0193
 * the HOS-2184 AI assistant grants; migration 0205 the HOS-2709 removal of the WhatsApp perk
 * from Tourist VIP; migration 0194 the HOS-2180 featured-listing
 * grants; migration 0195 the HOS-2658 AI translation grants; migration 0218 the HOS-2707 respond_reviews grants; migration 0212 the HOS-2938
 * advanced-statistics grants to venue and experience Premium; migration 0214 the HOS-2961
 * comparison grant on the Tourist floor; migration 0238 the HOS-2280 venue-event grants; migration 0245 the HOS-2281 follower-notice grants;
 * migration 0242 the HOS-2943 featured-listing removals from Pro;
 * migration 0257 the HOS-55 unit limits of the accommodation trial);
 * re-exported here so the catalog source stays the one place to read the whole catalog. Not part of the
 * generated SQL on purpose: see the constants' own docblock (GUARD:G18).
 */
export {
    OWNER_PLAN_REMOVED_TOURIST_ENTITLEMENT_KEYS,
    OWNER_PLAN_REMOVED_TOURIST_LIMIT_KEYS,
    PRODUCTION_PLAN_ACCOMMODATION_VIDEO_UPLOAD_GRANTS,
    PRODUCTION_PLAN_ADVANCED_STATS_GRANTS,
    PRODUCTION_PLAN_AI_ASSISTANT_ACCESS_GRANTS,
    PRODUCTION_PLAN_AI_CHAT_QUOTA_RAISES,
    PRODUCTION_PLAN_AI_TRANSLATE_GRANTS,
    PRODUCTION_PLAN_FEATURED_LISTING_GRANTS,
    PRODUCTION_PLAN_FEATURED_LISTING_REMOVALS,
    PRODUCTION_PLAN_FREE_TOURIST_COMPARE_GRANT,
    PRODUCTION_PLAN_FREE_VISIBLE_PROMOTIONS_LIMIT,
    PRODUCTION_PLAN_LISTING_PHOTO_LIMIT_GRANTS,
    PRODUCTION_PLAN_NEXT_VERSION_ENTITLEMENTS,
    PRODUCTION_PLAN_NEXT_VERSION_QUOTA_GRANTS,
    PRODUCTION_PLAN_NEXT_VERSION_TOURIST_KEY_REMOVALS,
    PRODUCTION_PLAN_NEXT_VERSION_WHATSAPP_PERK_REMOVALS,
    PRODUCTION_PLAN_RESPOND_REVIEWS_GRANTS,
    PRODUCTION_PLAN_RICH_DESCRIPTION_GRANTS,
    PRODUCTION_PLAN_UNIT_TRIAL_LIMIT_GRANTS,
    PRODUCTION_PLAN_VENUE_EVENT_ENTITLEMENT_GRANTS,
    PRODUCTION_PLAN_VENUE_EVENT_LIMIT_GRANTS,
    PRODUCTION_PLAN_VENUE_NOTIFICATION_ENTITLEMENT_GRANTS,
    PRODUCTION_PLAN_VENUE_NOTIFICATION_LIMIT_GRANTS,
    PRODUCTION_PLAN_VENUE_NOTIFICATION_TRIAL_LIMIT_GRANTS,
    PRODUCTION_PLAN_VENUE_RESERVATION_ENTITLEMENT_GRANTS,
    PRODUCTION_PLAN_VENUE_RESERVATION_LIMIT_GRANTS,
    PRODUCTION_PLAN_VIDEO_LINK_GRANTS,
    PRODUCTION_PLAN_VIP_ONLY_PROMOTIONS_GRANTS,
    PRODUCTION_PLAN_VIP_ONLY_PROMOTIONS_REMOVALS,
    PRODUCTION_PLAN_WHATSAPP_ASSISTANT_GRANTS,
    TOURIST_VIP_RETIRED_WHATSAPP_ENTITLEMENT_KEYS
} from '../../packages/seed/src/catalog/next-version-entitlements.js';

/** V2.4a fixture retained for the mechanism tests. */
export const PLACEHOLDER_CATALOG = [
    {
        vertical: 'experience',
        slug: 'placeholder-trial',
        name: 'Placeholder Trial',
        pricingOrder: 0,
        role: 'trial',
        family: null,
        version: {
            rank: 0,
            sellable: false,
            current: true,
            graceDays: 10,
            trialDays: 14,
            allowsPause: false,
            inheritsTouristVip: false,
            entitlements: [],
            limits: []
        }
    },
    {
        vertical: 'experience',
        slug: 'placeholder-pre-trial',
        name: 'Placeholder Pre Trial',
        pricingOrder: 0,
        role: 'pre_trial',
        family: null,
        version: {
            rank: 0,
            sellable: false,
            current: true,
            graceDays: 10,
            trialDays: 0,
            allowsPause: false,
            inheritsTouristVip: false,
            entitlements: [{ key: 'activate_trial' }, { key: 'subscribe_to_plan' }],
            limits: []
        }
    },
    {
        vertical: 'experience',
        slug: 'placeholder-floor',
        name: 'Placeholder Floor',
        pricingOrder: 0,
        role: 'floor',
        family: null,
        version: {
            rank: 0,
            sellable: false,
            current: true,
            graceDays: 10,
            trialDays: 0,
            allowsPause: false,
            inheritsTouristVip: false,
            entitlements: [{ key: 'subscribe_to_plan' }, { key: 'recover_own_listing' }],
            limits: []
        }
    },
    {
        vertical: 'experience',
        slug: 'placeholder-sellable',
        name: 'Placeholder Sellable',
        pricingOrder: 0,
        role: null,
        family: null,
        version: {
            rank: 900_000,
            sellable: true,
            current: true,
            graceDays: 10,
            trialDays: 14,
            allowsPause: true,
            inheritsTouristVip: false,
            entitlements: [
                { key: 'subscribe_to_plan' },
                { key: 'recover_own_listing' },
                { key: 'publish_experience' }
            ],
            limits: [{ key: 'max_experiences', value: 123 }]
        }
    }
] as const satisfies readonly PlanCatalogDefinition[];

/** UUIDv5 using one fixed namespace and a natural catalog key. */
export function catalogId(key: string): string {
    const namespace = Buffer.from('8cd05b0f6e6352e297d631f5b58cba82', 'hex');
    const bytes = createHash('sha1').update(namespace).update(key, 'utf8').digest().subarray(0, 16);
    bytes[6] = ((bytes[6] as number) & 0x0f) | 0x50;
    bytes[8] = ((bytes[8] as number) & 0x3f) | 0x80;
    const hex = bytes.toString('hex');
    return `${hex.slice(0, 8)}-${hex.slice(8, 12)}-${hex.slice(12, 16)}-${hex.slice(16, 20)}-${hex.slice(20)}`;
}
