import { z } from 'zod';

const BaseIdSchema = z
    .string({
        message: 'zodError.common.id.required'
    })
    .uuid({ message: 'zodError.common.id.invalidUuid' });

export const IdSchema = BaseIdSchema;
export type IdType = z.infer<typeof IdSchema>;

/**
 * Base ID fields - Using UUID as agreed
 */
export const BaseIdFields = {
    id: z.string().uuid({
        message: 'zodError.common.id.invalid'
    })
} as const;

// Specific ID schemas for each entity
export const UserIdSchema = BaseIdSchema;
export type UserIdType = z.infer<typeof UserIdSchema>;

export const UserBookmarkIdSchema = BaseIdSchema;
export type UserBookmarkIdType = z.infer<typeof UserBookmarkIdSchema>;

export const TagIdSchema = BaseIdSchema;
export type TagIdType = z.infer<typeof TagIdSchema>;

export const AccommodationIdSchema = BaseIdSchema;
export type AccommodationIdType = z.infer<typeof AccommodationIdSchema>;

export const AccommodationFaqIdSchema = BaseIdSchema;
export type AccommodationFaqIdType = z.infer<typeof AccommodationFaqIdSchema>;

export const AccommodationMediaIdSchema = BaseIdSchema;
export type AccommodationMediaIdType = z.infer<typeof AccommodationMediaIdSchema>;

export const AccommodationIaDataIdSchema = BaseIdSchema;
export type AccommodationIaDataIdType = z.infer<typeof AccommodationIaDataIdSchema>;

export const AccommodationReviewIdSchema = BaseIdSchema;
export type AccommodationReviewIdType = z.infer<typeof AccommodationReviewIdSchema>;

export const AmenityIdSchema = BaseIdSchema;
export type AmenityIdType = z.infer<typeof AmenityIdSchema>;

export const FeatureIdSchema = BaseIdSchema;
export type FeatureIdType = z.infer<typeof FeatureIdSchema>;

export const AttractionIdSchema = BaseIdSchema;
export type AttractionIdType = z.infer<typeof AttractionIdSchema>;

export const PointOfInterestIdSchema = BaseIdSchema;
export type PointOfInterestIdType = z.infer<typeof PointOfInterestIdSchema>;

export const PoiCategoryIdSchema = BaseIdSchema;
export type PoiCategoryIdType = z.infer<typeof PoiCategoryIdSchema>;

export const HostTradeIdSchema = BaseIdSchema;
export type HostTradeIdType = z.infer<typeof HostTradeIdSchema>;

export const HostTradeCategoryIdSchema = BaseIdSchema;
export type HostTradeCategoryIdType = z.infer<typeof HostTradeCategoryIdSchema>;

export const HostTradeCategoryGroupIdSchema = BaseIdSchema;
export type HostTradeCategoryGroupIdType = z.infer<typeof HostTradeCategoryGroupIdSchema>;

/** Id of a row in `partner_types`, the admin-managed partner type catalog (HOS-2336). */
export const PartnerTypeIdSchema = BaseIdSchema;
export type PartnerTypeIdType = z.infer<typeof PartnerTypeIdSchema>;

/**
 * Id of a row in `partners` — the alliance/sponsor directory.
 *
 * Not to be confused with {@link BenefitPartnerIdSchema}, which belongs to the
 * separate Benefit Listings System further down this file.
 */
export const PartnerIdSchema = BaseIdSchema;
export type PartnerIdType = z.infer<typeof PartnerIdSchema>;

/** Id of a row in `partner_mentions` — one logged promotion action (HOS-377). */
export const PartnerMentionIdSchema = BaseIdSchema;
export type PartnerMentionIdType = z.infer<typeof PartnerMentionIdSchema>;

/**
 * Groups the `partner_mentions` rows written by ONE admin submission (HOS-377).
 *
 * Not an entity id: no `partner_mention_batches` table exists and none is
 * planned. It is a shared marker generated server-side inside the creating
 * transaction, which is why it never appears in a request body.
 */
export const PartnerMentionBatchIdSchema = BaseIdSchema;
export type PartnerMentionBatchIdType = z.infer<typeof PartnerMentionBatchIdSchema>;

export const DestinationIdSchema = BaseIdSchema;
export type DestinationIdType = z.infer<typeof DestinationIdSchema>;

export const DestinationFaqIdSchema = BaseIdSchema;
export type DestinationFaqIdType = z.infer<typeof DestinationFaqIdSchema>;

export const DestinationReviewIdSchema = BaseIdSchema;
export type DestinationReviewIdType = z.infer<typeof DestinationReviewIdSchema>;

export const EntityCommentIdSchema = BaseIdSchema;
export type EntityCommentIdType = z.infer<typeof EntityCommentIdSchema>;

export const EntityViewIdSchema = BaseIdSchema;
export type EntityViewIdType = z.infer<typeof EntityViewIdSchema>;

export const EventIdSchema = BaseIdSchema;
export type EventIdType = z.infer<typeof EventIdSchema>;

export const EventMediaIdSchema = BaseIdSchema;
export type EventMediaIdType = z.infer<typeof EventMediaIdSchema>;

export const EventLocationIdSchema = BaseIdSchema;
export type EventLocationIdType = z.infer<typeof EventLocationIdSchema>;

export const EventOrganizerIdSchema = BaseIdSchema;
export type EventOrganizerIdType = z.infer<typeof EventOrganizerIdSchema>;

export const PostIdSchema = BaseIdSchema;
export type PostIdType = z.infer<typeof PostIdSchema>;

export const PostMediaIdSchema = BaseIdSchema;
export type PostMediaIdType = z.infer<typeof PostMediaIdSchema>;

export const PostSponsorIdSchema = BaseIdSchema;
export type PostSponsorIdType = z.infer<typeof PostSponsorIdSchema>;

export const PostSponsorshipIdSchema = BaseIdSchema;
export type PostSponsorshipIdType = z.infer<typeof PostSponsorshipIdSchema>;

export const PaymentIdSchema = BaseIdSchema;
export type PaymentIdType = z.infer<typeof PaymentIdSchema>;

export const PaymentPlanIdSchema = BaseIdSchema;
export type PaymentPlanIdType = z.infer<typeof PaymentPlanIdSchema>;

export const SubscriptionIdSchema = BaseIdSchema;
export type SubscriptionIdType = z.infer<typeof SubscriptionIdSchema>;

export const ClientIdSchema = BaseIdSchema;
export type ClientIdType = z.infer<typeof ClientIdSchema>;

export const ClientAccessRightIdSchema = BaseIdSchema;
export type ClientAccessRightIdType = z.infer<typeof ClientAccessRightIdSchema>;

export const ProductIdSchema = BaseIdSchema;
export type ProductIdType = z.infer<typeof ProductIdSchema>;

// NOTE: PricingPlanIdSchema and PricingTierIdSchema are now defined in their respective entity files
// with custom error messages. Import from @repo/schemas/entities/pricingPlan or pricingTier instead.
// export const PricingPlanIdSchema = BaseIdSchema;
// export type PricingPlanIdType = z.infer<typeof PricingPlanIdSchema>;

// export const PricingTierIdSchema = BaseIdSchema;
// export type PricingTierIdType = z.infer<typeof PricingTierIdSchema>;

export const PurchaseIdSchema = BaseIdSchema;
export type PurchaseIdType = z.infer<typeof PurchaseIdSchema>;

export const SubscriptionItemIdSchema = BaseIdSchema;
export type SubscriptionItemIdType = z.infer<typeof SubscriptionItemIdSchema>;

// === Billing System IDs ===
export const InvoiceIdSchema = BaseIdSchema;
export type InvoiceIdType = z.infer<typeof InvoiceIdSchema>;

export const InvoiceLineIdSchema = BaseIdSchema;
export type InvoiceLineIdType = z.infer<typeof InvoiceLineIdSchema>;

export const PaymentMethodIdSchema = BaseIdSchema;
export type PaymentMethodIdType = z.infer<typeof PaymentMethodIdSchema>;

export const CreditNoteIdSchema = BaseIdSchema;
export type CreditNoteIdType = z.infer<typeof CreditNoteIdSchema>;

export const RefundIdSchema = BaseIdSchema;
export type RefundIdType = z.infer<typeof RefundIdSchema>;

// === Promotions & Discounts System IDs ===
export const DiscountCodeIdSchema = BaseIdSchema;
export type DiscountCodeIdType = z.infer<typeof DiscountCodeIdSchema>;

export const DiscountCodeUsageIdSchema = BaseIdSchema;
export type DiscountCodeUsageIdType = z.infer<typeof DiscountCodeUsageIdSchema>;

export const PromotionIdSchema = BaseIdSchema;
export type PromotionIdType = z.infer<typeof PromotionIdSchema>;

export const SponsorshipIdSchema = BaseIdSchema;
export type SponsorshipIdType = z.infer<typeof SponsorshipIdSchema>;

export const SponsorshipLevelIdSchema = BaseIdSchema;
export type SponsorshipLevelIdType = z.infer<typeof SponsorshipLevelIdSchema>;

export const SponsorshipPackageIdSchema = BaseIdSchema;
export type SponsorshipPackageIdType = z.infer<typeof SponsorshipPackageIdSchema>;

export const OwnerPromotionIdSchema = BaseIdSchema;
export type OwnerPromotionIdType = z.infer<typeof OwnerPromotionIdSchema>;

// === Notifications & Marketing System IDs ===
export const NotificationIdSchema = BaseIdSchema;
export type NotificationIdType = z.infer<typeof NotificationIdSchema>;

export const CampaignIdSchema = BaseIdSchema;
export type CampaignIdType = z.infer<typeof CampaignIdSchema>;

export const AdSlotIdSchema = BaseIdSchema;
export type AdSlotIdType = z.infer<typeof AdSlotIdSchema>;

export const AdMediaAssetIdSchema = BaseIdSchema;
export type AdMediaAssetIdType = z.infer<typeof AdMediaAssetIdSchema>;

export const AdPricingCatalogIdSchema = BaseIdSchema;
export type AdPricingCatalogIdType = z.infer<typeof AdPricingCatalogIdSchema>;

// === Professional Services System IDs ===
export const ProfessionalServiceIdSchema = BaseIdSchema;
export type ProfessionalServiceIdType = z.infer<typeof ProfessionalServiceIdSchema>;

export const ServiceOrderIdSchema = BaseIdSchema;
export type ServiceOrderIdType = z.infer<typeof ServiceOrderIdSchema>;

// === Benefit Listings System IDs ===
export const BenefitListingIdSchema = BaseIdSchema;
export type BenefitListingIdType = z.infer<typeof BenefitListingIdSchema>;

export const BenefitPartnerIdSchema = BaseIdSchema;
export type BenefitPartnerIdType = z.infer<typeof BenefitPartnerIdSchema>;

export const BenefitListingPlanIdSchema = BaseIdSchema;
export type BenefitListingPlanIdType = z.infer<typeof BenefitListingPlanIdSchema>;

// === Accommodation Listings System IDs ===
export const AccommodationListingIdSchema = BaseIdSchema;
export type AccommodationListingIdType = z.infer<typeof AccommodationListingIdSchema>;

export const AccommodationListingPlanIdSchema = BaseIdSchema;
export type AccommodationListingPlanIdType = z.infer<typeof AccommodationListingPlanIdSchema>;

export const FeaturedAccommodationIdSchema = BaseIdSchema;
export type FeaturedAccommodationIdType = z.infer<typeof FeaturedAccommodationIdSchema>;

// === Service Listings System IDs ===
export const ServiceListingIdSchema = BaseIdSchema;
export type ServiceListingIdType = z.infer<typeof ServiceListingIdSchema>;

export const ServiceListingPlanIdSchema = BaseIdSchema;
export type ServiceListingPlanIdType = z.infer<typeof ServiceListingPlanIdSchema>;

export const TouristServiceIdSchema = BaseIdSchema;
export type TouristServiceIdType = z.infer<typeof TouristServiceIdSchema>;

export const UserBookmarkCollectionIdSchema = BaseIdSchema;
export type UserBookmarkCollectionIdType = z.infer<typeof UserBookmarkCollectionIdSchema>;

// === Accommodation External IDs (SPEC-237) ===
export const AccommodationExternalListingIdSchema = BaseIdSchema;
export type AccommodationExternalListingIdType = z.infer<
    typeof AccommodationExternalListingIdSchema
>;

export const AccommodationExternalReputationIdSchema = BaseIdSchema;
export type AccommodationExternalReputationIdType = z.infer<
    typeof AccommodationExternalReputationIdSchema
>;

export const FeatureFlagIdSchema = BaseIdSchema;
export type FeatureFlagIdType = z.infer<typeof FeatureFlagIdSchema>;

export const FeatureFlagAuditIdSchema = BaseIdSchema;
export type FeatureFlagAuditIdType = z.infer<typeof FeatureFlagAuditIdSchema>;

// === Search History IDs (SPEC-289) ===
export const UserSearchHistoryIdSchema = BaseIdSchema;
export type UserSearchHistoryIdType = z.infer<typeof UserSearchHistoryIdSchema>;

// === Price Alerts System IDs (SPEC-286) ===
export const PriceAlertIdSchema = BaseIdSchema;
export type PriceAlertIdType = z.infer<typeof PriceAlertIdSchema>;

// === Occupancy Calendar IDs (HOS-43) ===
export const AccommodationOccupancyIdSchema = BaseIdSchema;
export type AccommodationOccupancyIdType = z.infer<typeof AccommodationOccupancyIdSchema>;

// === Calendar Sync IDs (HOS-157 Phase 2) ===
export const AccommodationCalendarSyncIdSchema = BaseIdSchema;
export type AccommodationCalendarSyncIdType = z.infer<typeof AccommodationCalendarSyncIdSchema>;

// === Accommodation conversion (HOS-55) ===
export const AccommodationConversionIdSchema = BaseIdSchema;
export type AccommodationConversionIdType = z.infer<typeof AccommodationConversionIdSchema>;

// === Redirectable QR codes (HOS-981) ===
export const QrCodeIdSchema = BaseIdSchema;
export type QrCodeIdType = z.infer<typeof QrCodeIdSchema>;
/** QR-code tag catalog (HOS-2679). */
export const QrCodeTagIdSchema = BaseIdSchema;
export type QrCodeTagIdType = z.infer<typeof QrCodeTagIdSchema>;
