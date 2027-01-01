/**
 * Template selectors of the community notification types.
 *
 * Covers: Alliance, host-trade, partner, listing, calendar and promotion notifications.
 *
 * Moved verbatim out of `NotificationService.selectTemplate` (HOS-2519 D6), so
 * the production send and the admin email preview map a payload to the same
 * component with the same props. A type with a template but no selector here
 * renders nothing and the email is silently never sent.
 *
 * @module services/notification-templates/community
 */

import {
    AccommodationCalendarFeedBroken,
    AllianceClaimInvite,
    AllianceLeadDecision,
    ExperienceReservationNotice,
    type ExperienceReservationNoticeKind,
    HostTradeRevoked,
    ListingLocationExceptionDecision,
    ListingReviewReceived,
    PartnerMentionsLogged,
    PartnerRevoked,
    ReplyModerated,
    ReviewReceived,
    UsageConfirmationReminder,
    UsageConfirmationRequest,
    UsageConfirmed,
    UsageRejected,
    VenueGroupNotice,
    type VenueGroupNoticeKind,
    VenueReservationNotice,
    type VenueReservationNoticeKind,
    VipPromotionsPaused,
    VipPromotionsWeeklyDigest
} from '../../templates/index.js';
import { formatDate } from '../../templates/utils/index.js';
import type {
    AccommodationCalendarFeedBrokenPayload,
    AllianceClaimInvitePayload,
    AllianceLeadDecisionPayload,
    ExperienceReservationNoticePayload,
    HostTradeReplyModeratedPayload,
    HostTradeReviewReceivedPayload,
    HostTradeRevokedPayload,
    HostTradeUsageConfirmationReminderPayload,
    HostTradeUsageConfirmationRequestPayload,
    HostTradeUsageConfirmedPayload,
    HostTradeUsageRejectedPayload,
    ListingLocationExceptionDecisionPayload,
    ListingReviewReceivedPayload,
    PartnerMentionsLoggedPayload,
    PartnerRevokedPayload,
    VenueGroupNoticePayload,
    VenueReservationNoticePayload,
    VipPromotionsPausedPayload,
    VipPromotionsWeeklyDigestPayload
} from '../../types/notification.types.js';
import type { NotificationTemplateSelector, NotificationTemplateSelectors } from './types.js';

/** Renders one of the departure reservation notices (HOS-1040). */
const experienceReservationSelector =
    (kind: ExperienceReservationNoticeKind): NotificationTemplateSelector =>
    ({ payload }) => {
        const p = payload as ExperienceReservationNoticePayload;
        return ExperienceReservationNotice({ ...p, kind, recipientName: payload.recipientName });
    };

/** Renders one of the seven reservation notices (HOS-2275). */
const venueReservationSelector =
    (kind: VenueReservationNoticeKind): NotificationTemplateSelector =>
    ({ payload }) => {
        const p = payload as VenueReservationNoticePayload;
        return VenueReservationNotice({
            kind,
            locale: p.locale,
            recipientName: payload.recipientName,
            venueName: p.venueName,
            reservationDate: p.reservationDate,
            reservationTime: p.reservationTime,
            partySize: p.partySize,
            reservationKind: p.reservationKind,
            guestName: p.guestName,
            shortCode: p.shortCode,
            decisionNote: p.decisionNote,
            actionUrl: p.actionUrl
        });
    };

/** Renders one of the three group notices (HOS-2277). */
const venueGroupSelector =
    (kind: VenueGroupNoticeKind): NotificationTemplateSelector =>
    ({ payload }) => {
        const p = payload as VenueGroupNoticePayload;
        return VenueGroupNotice({
            kind,
            locale: p.locale,
            recipientName: payload.recipientName,
            groupName: p.groupName,
            venueName: p.venueName,
            serviceDate: p.serviceDate,
            arrivalTime: p.arrivalTime,
            memberName: p.memberName,
            cancelledBy: p.cancelledBy,
            actionUrl: p.actionUrl
        });
    };

/** Selectors of the community notification types. */
export const COMMUNITY_NOTIFICATION_TEMPLATES: NotificationTemplateSelectors = {
    alliance_claim_invite: ({ payload }) => {
        const { recipientName } = payload;
        const p = payload as AllianceClaimInvitePayload;
        return AllianceClaimInvite({
            recipientName,
            programLabel: p.programLabel,
            claimUrl: p.claimUrl,
            expiresAtLabel: formatDate({ dateString: p.expiresAt })
        });
    },
    alliance_lead_decision: ({ payload }) => {
        const { recipientName } = payload;
        const p = payload as AllianceLeadDecisionPayload;
        return AllianceLeadDecision({
            recipientName,
            programLabel: p.programLabel,
            outcome: p.outcome
        });
    },
    host_trade_usage_confirmation_request: ({ payload }) => {
        const { recipientName } = payload;
        const p = payload as HostTradeUsageConfirmationRequestPayload;
        return UsageConfirmationRequest({
            recipientName,
            counterpartName: p.counterpartName,
            servicedAtLabel: formatDate({ dateString: p.servicedAt }),
            expiresAtLabel: formatDate({ dateString: p.expiresAt }),
            actionUrl: p.actionUrl
        });
    },
    host_trade_usage_confirmation_reminder: ({ payload }) => {
        const { recipientName } = payload;
        const p = payload as HostTradeUsageConfirmationReminderPayload;
        return UsageConfirmationReminder({
            recipientName,
            counterpartName: p.counterpartName,
            expiresAtLabel: formatDate({ dateString: p.expiresAt }),
            actionUrl: p.actionUrl
        });
    },
    host_trade_usage_confirmed: ({ payload }) => {
        const { recipientName } = payload;
        const p = payload as HostTradeUsageConfirmedPayload;
        return UsageConfirmed({
            recipientName,
            counterpartName: p.counterpartName,
            canReview: p.canReview,
            reviewUrl: p.reviewUrl
        });
    },
    host_trade_usage_rejected: ({ payload }) => {
        const { recipientName } = payload;
        const p = payload as HostTradeUsageRejectedPayload;
        return UsageRejected({
            recipientName,
            counterpartName: p.counterpartName,
            note: p.note
        });
    },
    host_trade_review_received: ({ payload }) => {
        const { recipientName } = payload;
        const p = payload as HostTradeReviewReceivedPayload;
        return ReviewReceived({
            recipientName,
            listingName: p.listingName,
            overallRating: p.overallRating,
            respectedBenefit: p.respectedBenefit,
            actionUrl: p.actionUrl
        });
    },
    host_trade_reply_moderated: ({ payload }) => {
        const { recipientName } = payload;
        const p = payload as HostTradeReplyModeratedPayload;
        return ReplyModerated({
            recipientName,
            outcome: p.outcome,
            reason: p.reason,
            actionUrl: p.actionUrl
        });
    },
    host_trade_revoked: ({ payload }) => {
        const { recipientName } = payload;
        const p = payload as HostTradeRevokedPayload;
        return HostTradeRevoked({
            recipientName,
            listingName: p.listingName,
            reason: p.reason
        });
    },
    partner_revoked: ({ payload }) => {
        const { recipientName } = payload;
        const p = payload as PartnerRevokedPayload;
        return PartnerRevoked({
            recipientName,
            partnerName: p.partnerName,
            reason: p.reason
        });
    },
    partner_mentions_logged: ({ payload }) => {
        const { recipientName } = payload;
        const p = payload as PartnerMentionsLoggedPayload;
        return PartnerMentionsLogged({
            recipientName,
            partnerName: p.partnerName,
            mentionedAtLabel: p.mentionedAtLabel,
            mentions: p.mentions
        });
    },
    listing_location_exception_approved: ({ payload }) => {
        const { recipientName } = payload;
        const p = payload as ListingLocationExceptionDecisionPayload;
        return ListingLocationExceptionDecision({
            recipientName,
            locale: p.locale,
            approved: payload.type === 'listing_location_exception_approved',
            listingName: p.listingName,
            decisionReason: p.decisionReason,
            editorUrl: p.editorUrl
        });
    },
    listing_location_exception_rejected: ({ payload }) => {
        const { recipientName } = payload;
        const p = payload as ListingLocationExceptionDecisionPayload;
        return ListingLocationExceptionDecision({
            recipientName,
            locale: p.locale,
            approved: payload.type === 'listing_location_exception_approved',
            listingName: p.listingName,
            decisionReason: p.decisionReason,
            editorUrl: p.editorUrl
        });
    },
    experience_reservation_requested: experienceReservationSelector('requested'),
    experience_reservation_new: experienceReservationSelector('new'),
    experience_reservation_confirmed: experienceReservationSelector('confirmed'),
    experience_reservation_rejected: experienceReservationSelector('rejected'),
    experience_reservation_expired: experienceReservationSelector('expired'),
    experience_reservation_cancelled_by_owner: experienceReservationSelector('cancelledByOwner'),
    experience_reservation_cancelled_by_guest: experienceReservationSelector('cancelledByGuest'),
    experience_reservation_rescheduled: experienceReservationSelector('rescheduled'),
    experience_reservation_cancelled_by_staff: experienceReservationSelector('cancelledByStaff'),
    experience_reservation_cancelled_by_staff_owner:
        experienceReservationSelector('cancelledByStaffOwner'),
    venue_reservation_requested: venueReservationSelector('requested'),
    venue_reservation_new: venueReservationSelector('new'),
    venue_reservation_accepted: venueReservationSelector('accepted'),
    venue_reservation_rejected: venueReservationSelector('rejected'),
    venue_reservation_expired: venueReservationSelector('expired'),
    venue_reservation_cancelled_by_venue: venueReservationSelector('cancelledByVenue'),
    venue_reservation_cancelled_by_guest: venueReservationSelector('cancelledByGuest'),
    venue_group_joined: venueGroupSelector('joined'),
    venue_group_member_confirmed: venueGroupSelector('memberConfirmed'),
    venue_group_cancelled: venueGroupSelector('cancelled'),
    listing_review_received: ({ payload }) => {
        const { recipientName } = payload;
        const p = payload as ListingReviewReceivedPayload;
        return ListingReviewReceived({
            recipientName,
            locale: p.locale,
            listingName: p.listingName,
            averageRating: p.averageRating,
            panelUrl: p.panelUrl
        });
    },
    accommodation_calendar_feed_broken: ({ payload }) => {
        const { recipientName } = payload;
        const p = payload as AccommodationCalendarFeedBrokenPayload;
        return AccommodationCalendarFeedBroken({
            recipientName,
            accommodationName: p.accommodationName,
            unitName: p.unitName,
            providerLabel: p.providerLabel,
            reconnectUrl: p.reconnectUrl
        });
    },
    vip_promotions_weekly_digest: ({ payload }) => {
        const { recipientName } = payload;
        const p = payload as VipPromotionsWeeklyDigestPayload;
        return VipPromotionsWeeklyDigest({
            recipientName,
            locale: p.locale,
            promotions: p.promotions,
            moreCount: p.moreCount,
            promotionsUrl: p.promotionsUrl,
            preferencesUrl: p.preferencesUrl
        });
    },
    vip_promotions_paused: ({ payload }) => {
        const { recipientName } = payload;
        const p = payload as VipPromotionsPausedPayload;
        return VipPromotionsPaused({
            recipientName,
            locale: p.locale,
            promotions: p.promotions,
            addonsUrl: p.addonsUrl
        });
    }
};
