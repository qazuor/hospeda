import {
    AccessRightScopeEnum,
    AccommodationTypeEnum,
    AmenitiesTypeEnum,
    AmenityAvailabilityEnum,
    AmenityScopeEnum,
    AuthProviderEnum,
    CalendarEventScopeEnum,
    CalendarSyncStatusEnum,
    ClientTypeEnum,
    ConversationStatusEnum,
    DestinationTypeEnum,
    DirectEmailRecipientStatusEnum,
    DirectEmailSuppressionReasonEnum,
    EntityInteractionKindEnum,
    EntityPermissionReasonEnum,
    EntityTypeEnum,
    EventCategoryEnum,
    ExchangeRateSourceEnum,
    ExchangeRateTypeEnum,
    ExperiencePriceUnitEnum,
    ExperienceTypeEnum,
    ExternalPlatformEnum,
    FeatureCategoryEnum,
    HostTradeBenefitTypeEnum,
    HostTradeCategoryEnum,
    HostTradeUsageChannelEnum,
    HostTradeUsageDeclaredByEnum,
    HostTradeUsageStatusEnum,
    LifecycleStatusEnum,
    MessageSenderTypeEnum,
    MessageStatusEnum,
    ModerationStatusEnum,
    NewsletterCampaignLocaleFilterEnum,
    NewsletterCampaignStatusEnum,
    NewsletterChannelEnum,
    NewsletterContentTypeEnum,
    NewsletterDeliveryStatusEnum,
    NewsletterScheduleFrequencyEnum,
    NewsletterScheduleRunStatusEnum,
    NewsletterScheduleSendModeEnum,
    NewsletterScheduleStateEnum,
    NewsletterSoftCapPolicyEnum,
    NewsletterSourceEnum,
    NewsletterSubscriberStatusEnum,
    NotificationRecipientSideEnum,
    OccupancySourceEnum,
    OwnerPromotionDiscountTypeEnum,
    OwnerPromotionEntityTypeEnum,
    PartnerContentReviewStateEnum,
    PartnerLogoClickDestinationEnum,
    PartnerMentionChannelEnum,
    PartnerTypeEnum,
    PermissionCategoryEnum,
    PermissionEffectEnum,
    PermissionEnum,
    PointOfInterestDestinationRelationEnum,
    PointOfInterestTypeEnum,
    PostCategoryEnum,
    PreferredContactEnum,
    PriceCurrencyEnum,
    PriceRangeEnum,
    ProductTypeEnum,
    QrCodePurposeEnum,
    QrCodeSourceEnum,
    QrScanDeviceTypeEnum,
    QrScanOsEnum,
    RecurrenceTypeEnum,
    RoleEnum,
    RoleGrantActionEnum,
    SlugRedirectEntityTypeEnum,
    SocialApprovalStatusEnum,
    SocialAssetSourceEnum,
    SocialMediaTypeEnum,
    SocialPlatformEnum,
    SocialPostStatusEnum,
    SocialPublishFormatEnum,
    SocialPublishResultStatusEnum,
    SocialRecurrenceTypeEnum,
    SocialSourceEnum,
    SponsorshipStatusEnum,
    SponsorshipTargetTypeEnum,
    SponsorshipTierEnum,
    TagColorEnum,
    TagTypeEnum,
    TouristAudienceEnum,
    VenueEntryKindEnum,
    VenueReservationKindEnum,
    VenueReservationMemberStatusEnum,
    VenueReservationStatusEnum,
    VenueTypeEnum,
    VenueWhatsappVisibilityEnum,
    VisibilityEnum
} from '@repo/schemas';
import { pgEnum } from 'drizzle-orm/pg-core';
import { enumToTuple } from '../utils/enum-utils.ts';

export const AccommodationTypePgEnum = pgEnum(
    'accommodation_type_enum',
    enumToTuple(AccommodationTypeEnum)
);

export const AccessRightScopePgEnum = pgEnum(
    'access_right_scope_enum',
    enumToTuple(AccessRightScopeEnum)
);

export const AmenitiesTypePgEnum = pgEnum('amenities_type_enum', enumToTuple(AmenitiesTypeEnum));

/** HOS-2058: category of a catalog feature (`features.category`). */
export const FeatureCategoryPgEnum = pgEnum(
    'feature_category_enum',
    enumToTuple(FeatureCategoryEnum)
);

/** HOS-2058: private/shared attribute of an accommodation-amenity relation. */
export const AmenityScopePgEnum = pgEnum('amenity_scope_enum', enumToTuple(AmenityScopeEnum));

/** HOS-2058: year-round/seasonal attribute of an accommodation-amenity relation. */
export const AmenityAvailabilityPgEnum = pgEnum(
    'amenity_availability_enum',
    enumToTuple(AmenityAvailabilityEnum)
);

export const ClientTypePgEnum = pgEnum('client_type_enum', enumToTuple(ClientTypeEnum));

export const DestinationTypePgEnum = pgEnum(
    'destination_type_enum',
    enumToTuple(DestinationTypeEnum)
);

export const PreferredContactPgEnum = pgEnum(
    'preferred_contact_enum',
    enumToTuple(PreferredContactEnum)
);

export const PriceCurrencyPgEnum = pgEnum('price_currency_enum', enumToTuple(PriceCurrencyEnum));

export const ProductTypePgEnum = pgEnum('product_type_enum', enumToTuple(ProductTypeEnum));

export const EntityTypePgEnum = pgEnum('entity_type_enum', enumToTuple(EntityTypeEnum));

export const EventCategoryPgEnum = pgEnum('event_category_enum', enumToTuple(EventCategoryEnum));

export const HostTradeCategoryPgEnum = pgEnum(
    'host_trade_category_enum',
    enumToTuple(HostTradeCategoryEnum)
);

export const HostTradeBenefitTypePgEnum = pgEnum(
    'host_trade_benefit_type_enum',
    enumToTuple(HostTradeBenefitTypeEnum)
);

/**
 * PostgreSQL enum for the lifecycle of a `host_trade_benefit_usages` row
 * (HOS-376 §6.1). Values: PENDING, CONFIRMED, REJECTED, EXPIRED.
 */
export const HostTradeUsageStatusPgEnum = pgEnum(
    'host_trade_usage_status_enum',
    enumToTuple(HostTradeUsageStatusEnum)
);

/**
 * PostgreSQL enum for which side declared a `host_trade_benefit_usages` row
 * (HOS-376 §6.1). Values: PROVIDER, HOST. Determines who must confirm.
 */
export const HostTradeUsageDeclaredByPgEnum = pgEnum(
    'host_trade_usage_declared_by_enum',
    enumToTuple(HostTradeUsageDeclaredByEnum)
);

/**
 * PostgreSQL enum for how a `host_trade_benefit_usages` row was created
 * (HOS-376 §6.2). Values: QR, LINKED_SELECTOR, EMAIL_LOOKUP.
 */
export const HostTradeUsageChannelPgEnum = pgEnum(
    'host_trade_usage_channel_enum',
    enumToTuple(HostTradeUsageChannelEnum)
);

export const ExchangeRateSourcePgEnum = pgEnum(
    'exchange_rate_source_enum',
    enumToTuple(ExchangeRateSourceEnum)
);

export const ExchangeRateTypePgEnum = pgEnum(
    'exchange_rate_type_enum',
    enumToTuple(ExchangeRateTypeEnum)
);

export const LifecycleStatusPgEnum = pgEnum(
    'lifecycle_status_enum',
    enumToTuple(LifecycleStatusEnum)
);

export const PermissionPgEnum = pgEnum('permission_enum', enumToTuple(PermissionEnum));

export const PermissionEffectPgEnum = pgEnum(
    'permission_effect_enum',
    enumToTuple(PermissionEffectEnum)
);

export const PermissionCategoryPgEnum = pgEnum(
    'permission_category_enum',
    enumToTuple(PermissionCategoryEnum)
);

/**
 * PostgreSQL enum for point-of-interest categorization (HOS-113 OQ-3).
 * Values: BEACH, STADIUM, PARK, MUSEUM, PLAZA, MONUMENT, VIEWPOINT, NATURAL, OTHER.
 */
export const PointOfInterestTypePgEnum = pgEnum(
    'point_of_interest_type_enum',
    enumToTuple(PointOfInterestTypeEnum)
);

/**
 * PostgreSQL enum for the point-of-interest ⇄ destination relation kind (HOS-140).
 * Values: PRIMARY (POI is physically in the destination), NEARBY (cross-referenced
 * from a different destination's page).
 */
export const PointOfInterestDestinationRelationPgEnum = pgEnum(
    'point_of_interest_destination_relation_enum',
    enumToTuple(PointOfInterestDestinationRelationEnum)
);

export const PostCategoryPgEnum = pgEnum('post_category_enum', enumToTuple(PostCategoryEnum));

export const RecurrenceTypePgEnum = pgEnum('recurrence_type_enum', enumToTuple(RecurrenceTypeEnum));

export const RolePgEnum = pgEnum('role_enum', enumToTuple(RoleEnum));

/**
 * PostgreSQL enum for the direction of a role mutation in `user_role_audit`
 * (HOS-296). Values: `grant`, `revoke`. Typed rather than varchar, matching
 * how `permission_effect_enum` backs `user_permission.effect`.
 */
export const RoleGrantActionPgEnum = pgEnum(
    'role_grant_action_enum',
    enumToTuple(RoleGrantActionEnum)
);

export const ModerationStatusPgEnum = pgEnum(
    'moderation_status_enum',
    enumToTuple(ModerationStatusEnum)
);

export const DirectEmailRecipientStatusPgEnum = pgEnum(
    'direct_email_recipient_status_enum',
    enumToTuple(DirectEmailRecipientStatusEnum)
);

export const DirectEmailSuppressionReasonPgEnum = pgEnum(
    'direct_email_suppression_reason_enum',
    enumToTuple(DirectEmailSuppressionReasonEnum)
);

export const NewsletterCampaignLocaleFilterPgEnum = pgEnum(
    'newsletter_campaign_locale_filter_enum',
    enumToTuple(NewsletterCampaignLocaleFilterEnum)
);

export const NewsletterCampaignStatusPgEnum = pgEnum(
    'newsletter_campaign_status_enum',
    enumToTuple(NewsletterCampaignStatusEnum)
);

export const NewsletterChannelPgEnum = pgEnum(
    'newsletter_channel_enum',
    enumToTuple(NewsletterChannelEnum)
);

export const NewsletterContentTypePgEnum = pgEnum(
    'newsletter_content_type_enum',
    enumToTuple(NewsletterContentTypeEnum)
);

/** Recurring newsletter schedule lifecycle. */
export const NewsletterScheduleStatePgEnum = pgEnum(
    'newsletter_schedule_state_enum',
    enumToTuple(NewsletterScheduleStateEnum)
);

/** Run lifecycle including review states. */
export const NewsletterScheduleRunStatusPgEnum = pgEnum(
    'newsletter_schedule_run_status_enum',
    enumToTuple(NewsletterScheduleRunStatusEnum)
);

/** Schedule recurrence frequency. */
export const NewsletterScheduleFrequencyPgEnum = pgEnum(
    'newsletter_schedule_frequency_enum',
    enumToTuple(NewsletterScheduleFrequencyEnum)
);

/** Version dispatch policy. */
export const NewsletterScheduleSendModePgEnum = pgEnum(
    'newsletter_schedule_send_mode_enum',
    enumToTuple(NewsletterScheduleSendModeEnum)
);

/** Version audience soft-cap policy. */
export const NewsletterSoftCapPolicyPgEnum = pgEnum(
    'newsletter_soft_cap_policy_enum',
    enumToTuple(NewsletterSoftCapPolicyEnum)
);

export const NewsletterDeliveryStatusPgEnum = pgEnum(
    'newsletter_delivery_status_enum',
    enumToTuple(NewsletterDeliveryStatusEnum)
);

export const NewsletterSourcePgEnum = pgEnum(
    'newsletter_source_enum',
    enumToTuple(NewsletterSourceEnum)
);

export const NewsletterSubscriberStatusPgEnum = pgEnum(
    'newsletter_subscriber_status_enum',
    enumToTuple(NewsletterSubscriberStatusEnum)
);

export const TagColorPgEnum = pgEnum('tag_color_enum', enumToTuple(TagColorEnum));

export const TagTypePgEnum = pgEnum('tag_type', enumToTuple(TagTypeEnum));

export const VisibilityPgEnum = pgEnum('visibility_enum', enumToTuple(VisibilityEnum));

export const AuthProviderPgEnum = pgEnum('auth_provider_enum', enumToTuple(AuthProviderEnum));

export const EntityPermissionReasonPgEnum = pgEnum(
    'entity_permission_reason_enum',
    enumToTuple(EntityPermissionReasonEnum)
);

export const SponsorshipStatusPgEnum = pgEnum(
    'sponsorship_status_enum',
    enumToTuple(SponsorshipStatusEnum)
);

export const SponsorshipTargetTypePgEnum = pgEnum(
    'sponsorship_target_type_enum',
    enumToTuple(SponsorshipTargetTypeEnum)
);

export const SponsorshipTierPgEnum = pgEnum(
    'sponsorship_tier_enum',
    enumToTuple(SponsorshipTierEnum)
);

export const OwnerPromotionDiscountTypePgEnum = pgEnum(
    'owner_promotion_discount_type_enum',
    enumToTuple(OwnerPromotionDiscountTypeEnum)
);

/** Kind of listing an owner promotion hangs from (HOS-2270). */
export const OwnerPromotionEntityTypePgEnum = pgEnum(
    'owner_promotion_entity_type_enum',
    enumToTuple(OwnerPromotionEntityTypeEnum)
);

export const TouristAudiencePgEnum = pgEnum(
    'tourist_audience_enum',
    enumToTuple(TouristAudienceEnum)
);

// HOS-1416: the legacy qzpay billing pg enums (billing_interval_enum,
// subscription_status_enum, payment_status_enum, invoice_status_enum,
// refund_status_enum) were removed together with the billing tables they typed.

export const ConversationStatusPgEnum = pgEnum(
    'conversation_status_enum',
    enumToTuple(ConversationStatusEnum)
);

export const MessageStatusPgEnum = pgEnum('message_status_enum', enumToTuple(MessageStatusEnum));

export const MessageSenderTypePgEnum = pgEnum(
    'message_sender_type_enum',
    enumToTuple(MessageSenderTypeEnum)
);

export const NotificationRecipientSidePgEnum = pgEnum(
    'notification_recipient_side_enum',
    enumToTuple(NotificationRecipientSideEnum)
);

export const VenueTypePgEnum = pgEnum('venue_type_enum', enumToTuple(VenueTypeEnum));

export const PriceRangePgEnum = pgEnum('price_range_enum', enumToTuple(PriceRangeEnum));

export const VenueEntryKindPgEnum = pgEnum(
    'venue_entry_kind_enum',
    enumToTuple(VenueEntryKindEnum)
);

/** What a venue reservation asks for (HOS-2275). Values: TABLE, VIP. */
export const VenueReservationKindPgEnum = pgEnum(
    'venue_reservation_kind',
    enumToTuple(VenueReservationKindEnum)
);

/** Lifecycle of a venue reservation (HOS-2275). The eight states of HOS-2260 section 6.2. */
export const VenueReservationStatusPgEnum = pgEnum(
    'venue_reservation_status',
    enumToTuple(VenueReservationStatusEnum)
);

/** Lifecycle of a member of a group reservation (HOS-2277). Values: CONFIRMED, LEFT, CANCELLED_BY_VENUE, CANCELLED_BY_ORGANIZER. */
export const VenueReservationMemberStatusPgEnum = pgEnum(
    'venue_reservation_member_status',
    enumToTuple(VenueReservationMemberStatusEnum)
);

/** Who may see a venue's WhatsApp button (HOS-2256). */
export const VenueWhatsappVisibilityPgEnum = pgEnum(
    'venue_whatsapp_visibility_enum',
    enumToTuple(VenueWhatsappVisibilityEnum)
);

export const ExternalPlatformPgEnum = pgEnum(
    'external_platform_enum',
    enumToTuple(ExternalPlatformEnum)
);

/**
 * Fetch status for external reputation data.
 * Defined as a literal tuple (not backed by a TypeScript enum) because
 * these values are internal to the DB layer and do not need Zod nativeEnum.
 * Matches ExternalFetchStatusSchema in @repo/schemas.
 */
export const ExternalReputationFetchStatusPgEnum = pgEnum('external_reputation_fetch_status_enum', [
    'ok',
    'blocked',
    'not_found',
    'error'
]);

/**
 * Async run status for external reputation Apify actor runs.
 * Tracks the lifecycle of an asynchronous Apify run for a given
 * (accommodation, platform) row — separate from fetch_status so the
 * public block builder never sees transient run state.
 * Matches ExternalReputationRunStatusSchema in @repo/schemas.
 */
export const ExternalReputationRunStatusPgEnum = pgEnum('external_reputation_run_status_enum', [
    'idle',
    'pending',
    'running'
]);

/**
 * PostgreSQL enum for experience sub-categories (SPEC-240).
 * Values: CAR_RENTAL, BIKE_RENTAL, KAYAK_RENTAL, QUAD_RENTAL, TOUR_GUIDE,
 * GUIDED_VISIT, EXCURSION, BOAT_TRIP, FISHING_CHARTER, BIRD_WATCHING,
 * CULTURAL_TOUR, WINE_TASTING, OUTDOOR_ADVENTURE, OTHER.
 */
export const ExperienceTypePgEnum = pgEnum('experience_type_enum', enumToTuple(ExperienceTypeEnum));

/**
 * PostgreSQL enum for experience price units (SPEC-240).
 * Values: per_day, per_hour, per_person, per_group.
 */
export const ExperiencePriceUnitPgEnum = pgEnum(
    'experience_price_unit_enum',
    enumToTuple(ExperiencePriceUnitEnum)
);

// Social media publish pgEnums (SPEC-254)
export const SocialApprovalStatusPgEnum = pgEnum(
    'social_approval_status_enum',
    enumToTuple(SocialApprovalStatusEnum)
);

export const SocialAssetSourcePgEnum = pgEnum(
    'social_asset_source_enum',
    enumToTuple(SocialAssetSourceEnum)
);

export const SocialMediaTypePgEnum = pgEnum(
    'social_media_type_enum',
    enumToTuple(SocialMediaTypeEnum)
);

export const SocialPlatformPgEnum = pgEnum('social_platform_enum', enumToTuple(SocialPlatformEnum));

export const SocialPostStatusPgEnum = pgEnum(
    'social_post_status_enum',
    enumToTuple(SocialPostStatusEnum)
);

export const SocialPublishFormatPgEnum = pgEnum(
    'social_publish_format_enum',
    enumToTuple(SocialPublishFormatEnum)
);

export const SocialPublishResultStatusPgEnum = pgEnum(
    'social_publish_result_status_enum',
    enumToTuple(SocialPublishResultStatusEnum)
);

export const SocialRecurrenceTypePgEnum = pgEnum(
    'social_recurrence_type_enum',
    enumToTuple(SocialRecurrenceTypeEnum)
);

export const SocialSourcePgEnum = pgEnum('social_source_enum', enumToTuple(SocialSourceEnum));

// Partner enums (SPEC-271)
export const PartnerTypePgEnum = pgEnum('partner_type_enum', enumToTuple(PartnerTypeEnum));

/**
 * Channels a manual partner promotion can be logged against (HOS-377).
 *
 * Names where a human on the team promoted a partner. The list says `TWITTER`,
 * not `X`, deliberately.
 */
export const PartnerMentionChannelPgEnum = pgEnum(
    'partner_mention_channel_enum',
    enumToTuple(PartnerMentionChannelEnum)
);

/**
 * Where a click on a partner's carousel logo took the visitor (HOS-1063).
 *
 * Mirrors the three-branch resolution in `resolvePartnerLogoLink`, minus the
 * branch that produces no link — that one produces no click either, so it needs
 * no value here.
 */
export const PartnerLogoClickDestinationPgEnum = pgEnum(
    'partner_logo_click_destination_enum',
    enumToTuple(PartnerLogoClickDestinationEnum)
);

/**
 * What a visitor did on a listing page (HOS-2256). Values mirror
 * `EntityInteractionKindEnum`; which of them are contacts is
 * `CONTACT_INTERACTION_KINDS` in `@repo/schemas`.
 */
export const EntityInteractionKindPgEnum = pgEnum(
    'entity_interaction_kind_enum',
    enumToTuple(EntityInteractionKindEnum)
);

/**
 * Review state of a partner's self-authored content (HOS-278 D2).
 *
 * A real Postgres enum rather than the `varchar` its `host_trades` counterpart
 * uses: this table already declares four of them, and the convention that
 * matters is the one of the table being extended.
 */
export const PartnerContentReviewStatePgEnum = pgEnum(
    'partner_content_review_state_enum',
    enumToTuple(PartnerContentReviewStateEnum)
);

/**
 * PostgreSQL enum for the origin of an `accommodation_occupancy` row (HOS-43
 * Phase 1). Values: MANUAL, GOOGLE_CALENDAR, AIRBNB, BOOKING.
 */
export const OccupancySourcePgEnum = pgEnum(
    'occupancy_source_enum',
    enumToTuple(OccupancySourceEnum)
);

/**
 * PostgreSQL enum for the outcome of the most recent sync attempt on an
 * `accommodation_calendar_sync` row (HOS-157 Phase 2). Values: PENDING, OK,
 * ERROR.
 */
export const CalendarSyncStatusPgEnum = pgEnum(
    'calendar_sync_status_enum',
    enumToTuple(CalendarSyncStatusEnum)
);

/**
 * PostgreSQL enum for which events of a connected calendar block days
 * (HOS-4604). Values: ALL, BUSY_ONLY.
 */
export const CalendarEventScopePgEnum = pgEnum(
    'calendar_event_scope_enum',
    enumToTuple(CalendarEventScopeEnum)
);

/**
 * PostgreSQL enum for how a `qr_codes` row came into existence (HOS-981).
 * Values: MANUAL, GENERATED.
 */
export const QrCodeSourcePgEnum = pgEnum('qr_code_source_enum', enumToTuple(QrCodeSourceEnum));

/**
 * PostgreSQL enum for WHICH code a `qr_codes` row is, when its subject carries
 * more than one (HOS-981 PR 4).
 *
 * Values: HOST_TRADE_USAGE, LISTING, MENU, CERTIFICATE, BROCHURE. All five ship
 * together even though only the first is written today — adding a value later
 * is a migration over a table that will hold production rows by then.
 *
 * An enum rather than a varchar, and the reason binds harder than it does for
 * `entity_type`: this value is part of the uniqueness key, so two spellings of
 * one purpose mint two permanent slugs for one subject. See
 * `QrCodePurposeEnum`.
 */
export const QrCodePurposePgEnum = pgEnum('qr_code_purpose_enum', enumToTuple(QrCodePurposeEnum));

/**
 * PostgreSQL enum for what kind of device scanned a code (HOS-1141).
 *
 * Values: MOBILE, TABLET, DESKTOP. Deliberately no `UNKNOWN` — the column is
 * nullable, and `NULL` is what "we could not tell" means. See
 * `QrScanDeviceTypeEnum` for why keeping those two apart is load-bearing.
 */
export const QrScanDeviceTypePgEnum = pgEnum(
    'qr_scan_device_type_enum',
    enumToTuple(QrScanDeviceTypeEnum)
);

/**
 * PostgreSQL enum for the operating system that scanned a code (HOS-1141).
 *
 * Values: IOS, ANDROID, OTHER. `OTHER` means a User-Agent was presented and
 * named neither platform; a missing or unreadable User-Agent is `NULL` on the
 * column. See `QrScanOsEnum`.
 */
export const QrScanOsPgEnum = pgEnum('qr_scan_os_enum', enumToTuple(QrScanOsEnum));

/**
 * PostgreSQL enum for the entity a retired slug belonged to (HOS-3080).
 *
 * Values: accommodation, destination, event, post, venue, experience — the six
 * content entities with a slug-addressed public detail page. An enum rather than
 * a varchar because it is half of the `entity_slug_history` lookup key: a writer
 * spelling `'Accommodation'` while the resolver looks up `'accommodation'` would
 * record a redirect nobody ever finds. See `SlugRedirectEntityTypeEnum`.
 */
export const SlugRedirectEntityTypePgEnum = pgEnum(
    'slug_redirect_entity_type_enum',
    enumToTuple(SlugRedirectEntityTypeEnum)
);
