import { NotificationCategory, NotificationType } from '../types/notification.types.js';

/**
 * Maps each notification type to its category for preference handling
 */
export const NOTIFICATION_CATEGORY_MAP: Record<NotificationType, NotificationCategory> = {
    // Transactional - Always sent, cannot be opted out
    [NotificationType.SUBSCRIPTION_PURCHASE]: NotificationCategory.TRANSACTIONAL,
    [NotificationType.PAYMENT_SUCCESS]: NotificationCategory.TRANSACTIONAL,
    [NotificationType.PAYMENT_FAILURE]: NotificationCategory.TRANSACTIONAL,
    [NotificationType.PLAN_CHANGE_CONFIRMATION]: NotificationCategory.TRANSACTIONAL,

    // Reminders - Can be opted out
    [NotificationType.RENEWAL_REMINDER]: NotificationCategory.REMINDER,
    [NotificationType.TRIAL_ENDING_REMINDER]: NotificationCategory.REMINDER,

    // HOS-1012 — the nine sends of the Hospeda-owned trial series.
    // The warnings and the win-backs are opt-out-able reminders.
    [NotificationType.TRIAL_ENDING_10D]: NotificationCategory.REMINDER,
    [NotificationType.TRIAL_ENDING_5D]: NotificationCategory.REMINDER,
    [NotificationType.TRIAL_ENDING_2D]: NotificationCategory.REMINDER,
    [NotificationType.TRIAL_ENDING_TODAY]: NotificationCategory.REMINDER,
    [NotificationType.TRIAL_ENDING_1D]: NotificationCategory.REMINDER,
    /**
     * TRANSACTIONAL, unlike its eight siblings: this one reports that the
     * listing HAS left the site. Someone who opted out of reminders and then
     * finds their listing gone with no notice reads it as the platform having
     * deleted it silently — that is operational information about their own
     * account, not a nudge.
     */
    [NotificationType.TRIAL_EXPIRED]: NotificationCategory.TRANSACTIONAL,
    [NotificationType.TRIAL_WIN_BACK_1D]: NotificationCategory.REMINDER,
    [NotificationType.TRIAL_WIN_BACK_5D]: NotificationCategory.REMINDER,
    [NotificationType.TRIAL_WIN_BACK_10D]: NotificationCategory.REMINDER,
    [NotificationType.TRIAL_WIN_BACK_15D]: NotificationCategory.REMINDER,
    [NotificationType.TRIAL_WIN_BACK_30D]: NotificationCategory.REMINDER,
    [NotificationType.TRIAL_WIN_BACK_60D]: NotificationCategory.REMINDER,

    // Admin - Sent to admin email list only
    [NotificationType.ADMIN_PAYMENT_FAILURE]: NotificationCategory.ADMIN,
    [NotificationType.ADMIN_SYSTEM_EVENT]: NotificationCategory.ADMIN,

    // New acquisition lead (H-62 / H-148) - goes to the ops list, never to the
    // applicant, and must not be opt-out-able: the whole defect it closes is an
    // alert that reached nobody.
    [NotificationType.ADMIN_LEAD_RECEIVED]: NotificationCategory.ADMIN,

    // Feedback - Sent to admin notification list, not end-user
    [NotificationType.FEEDBACK_REPORT]: NotificationCategory.ADMIN,

    // Contact form submission - Sent to support inbox, not end-user
    [NotificationType.CONTACT_SUBMISSION]: NotificationCategory.ADMIN,

    // Subscription lifecycle - Transactional, always sent
    [NotificationType.SUBSCRIPTION_CANCELLED]: NotificationCategory.TRANSACTIONAL,
    [NotificationType.SUBSCRIPTION_PAUSED]: NotificationCategory.TRANSACTIONAL,
    // Transactional, not marketing: all three tell the subscriber something
    // about what they will or will not be charged, so none may be opted out of.
    [NotificationType.COURTESY_GRANTED]: NotificationCategory.TRANSACTIONAL,
    [NotificationType.COURTESY_STARTED]: NotificationCategory.TRANSACTIONAL,
    [NotificationType.COURTESY_ENDED]: NotificationCategory.TRANSACTIONAL,
    // HOS-1171. Transactional for a sharper reason than its courtesy siblings:
    // this may be the only notice a paying customer gets that the preapproval
    // on their card was hard-cancelled. An opt-out would let someone stop being
    // charged without ever being told.
    [NotificationType.COMP_GRANTED]: NotificationCategory.TRANSACTIONAL,
    [NotificationType.SUBSCRIPTION_REACTIVATED]: NotificationCategory.TRANSACTIONAL,

    // Plan management - Transactional
    [NotificationType.PLAN_DOWNGRADE_LIMIT_WARNING]: NotificationCategory.TRANSACTIONAL,

    // Payment retry warning - Transactional (billing-critical)
    [NotificationType.PAYMENT_RETRY_WARNING]: NotificationCategory.TRANSACTIONAL,

    // Newsletter (SPEC-101)
    // Verification is transactional: required by Ley 25.326 AR / GDPR — must
    // be delivered regardless of preferences (the user just asked for it).
    [NotificationType.NEWSLETTER_VERIFICATION]: NotificationCategory.TRANSACTIONAL,
    // Welcome and campaign deliveries respect the opt-out and live in the
    // dedicated NEWSLETTER category so the preference service can route them.
    [NotificationType.NEWSLETTER_WELCOME]: NotificationCategory.NEWSLETTER,
    [NotificationType.NEWSLETTER_CAMPAIGN]: NotificationCategory.NEWSLETTER,

    // AI cost threshold alert (SPEC-173 T-025) — sent to SUPER_ADMIN only
    [NotificationType.AI_COST_THRESHOLD_ALERT]: NotificationCategory.ADMIN,
    // HOS-3020: ops alert, not opt-out-able.
    [NotificationType.WHATSAPP_SPEND_ALERT]: NotificationCategory.ADMIN,

    // Alliance claim invitation (HOS-278 §6.2) — TRANSACTIONAL: a
    // security-relevant confirmation about the recipient's OWN account, and the
    // only channel the claim token is ever delivered through. Opting out would
    // mean an application could be attached without the owner ever being asked.
    [NotificationType.ALLIANCE_CLAIM_INVITE]: NotificationCategory.TRANSACTIONAL,

    // Alliance application resolved (HOS-278 AC-6) — TRANSACTIONAL: it is the
    // answer to something the recipient asked for, and the landing copy already
    // promises it.
    [NotificationType.ALLIANCE_LEAD_DECISION]: NotificationCategory.TRANSACTIONAL,

    // Listing revoked (HOS-278 R-4) — TRANSACTIONAL: it reports a change to an
    // arrangement the recipient is party to, not something to opt out of.
    [NotificationType.HOST_TRADE_REVOKED]: NotificationCategory.TRANSACTIONAL,
    // The benefit-usage and review chain (HOS-376). All TRANSACTIONAL: each one
    // reports or asks about a record the recipient is party to, not content
    // they chose to hear about.
    [NotificationType.HOST_TRADE_USAGE_CONFIRMATION_REQUEST]: NotificationCategory.TRANSACTIONAL,
    [NotificationType.HOST_TRADE_USAGE_CONFIRMATION_REMINDER]: NotificationCategory.TRANSACTIONAL,
    [NotificationType.HOST_TRADE_USAGE_CONFIRMED]: NotificationCategory.TRANSACTIONAL,
    [NotificationType.HOST_TRADE_USAGE_REJECTED]: NotificationCategory.TRANSACTIONAL,
    [NotificationType.HOST_TRADE_REVIEW_RECEIVED]: NotificationCategory.TRANSACTIONAL,
    [NotificationType.HOST_TRADE_REPLY_MODERATED]: NotificationCategory.TRANSACTIONAL,

    // Partner revoked (HOS-278 R-4) — TRANSACTIONAL for the same reason.
    [NotificationType.PARTNER_REVOKED]: NotificationCategory.TRANSACTIONAL,

    // Mentions logged (HOS-377 AC-9) — TRANSACTIONAL: it reports work performed
    // under the arrangement the partner is paying for, which is the thing they
    // bought. Marketing would be Hospeda promoting itself; this is Hospeda
    // reporting what it did for them.
    [NotificationType.PARTNER_MENTIONS_LOGGED]: NotificationCategory.TRANSACTIONAL,

    // Broken iCal feed alert to the host (HOS-162 Phase 3) — TRANSACTIONAL:
    // overbooking risk, always sent, never opted out of
    [NotificationType.ACCOMMODATION_CALENDAR_FEED_BROKEN]: NotificationCategory.TRANSACTIONAL,

    // Plan price-increase advance notice (HOS-176) — TRANSACTIONAL: legally
    // mandated advance notice (Disp. 954/2025), always sent, never opted out of
    [NotificationType.PLAN_PRICE_CHANGE_NOTICE]: NotificationCategory.TRANSACTIONAL,

    // AI questions weekly digest (HOS-2101) — REMINDER: a nudge the owner can
    // switch off from their preferences.
    [NotificationType.AI_QUESTIONS_WEEKLY_DIGEST]: NotificationCategory.REMINDER,

    // Location exception decisions (HOS-2192) — TRANSACTIONAL: the answer to
    // something the owner asked for.
    [NotificationType.LISTING_LOCATION_EXCEPTION_APPROVED]: NotificationCategory.TRANSACTIONAL,
    [NotificationType.LISTING_LOCATION_EXCEPTION_REJECTED]: NotificationCategory.TRANSACTIONAL,
    // HOS-2275 — the seven reservation notices are TRANSACTIONAL: each reports a
    // change to a booking its recipient is party to, so none can be opted out of.
    [NotificationType.EXPERIENCE_RESERVATION_REQUESTED]: NotificationCategory.TRANSACTIONAL,
    [NotificationType.EXPERIENCE_RESERVATION_NEW]: NotificationCategory.TRANSACTIONAL,
    [NotificationType.EXPERIENCE_RESERVATION_CONFIRMED]: NotificationCategory.TRANSACTIONAL,
    [NotificationType.EXPERIENCE_RESERVATION_REJECTED]: NotificationCategory.TRANSACTIONAL,
    [NotificationType.EXPERIENCE_RESERVATION_EXPIRED]: NotificationCategory.TRANSACTIONAL,
    [NotificationType.EXPERIENCE_RESERVATION_CANCELLED_BY_OWNER]:
        NotificationCategory.TRANSACTIONAL,
    [NotificationType.EXPERIENCE_RESERVATION_CANCELLED_BY_GUEST]:
        NotificationCategory.TRANSACTIONAL,
    [NotificationType.EXPERIENCE_RESERVATION_RESCHEDULED]: NotificationCategory.TRANSACTIONAL,
    [NotificationType.EXPERIENCE_RESERVATION_CANCELLED_BY_STAFF]:
        NotificationCategory.TRANSACTIONAL,
    [NotificationType.EXPERIENCE_RESERVATION_CANCELLED_BY_STAFF_OWNER]:
        NotificationCategory.TRANSACTIONAL,
    [NotificationType.VENUE_RESERVATION_REQUESTED]: NotificationCategory.TRANSACTIONAL,
    [NotificationType.VENUE_RESERVATION_NEW]: NotificationCategory.TRANSACTIONAL,
    [NotificationType.VENUE_RESERVATION_ACCEPTED]: NotificationCategory.TRANSACTIONAL,
    [NotificationType.VENUE_RESERVATION_REJECTED]: NotificationCategory.TRANSACTIONAL,
    [NotificationType.VENUE_RESERVATION_EXPIRED]: NotificationCategory.TRANSACTIONAL,
    [NotificationType.VENUE_RESERVATION_CANCELLED_BY_VENUE]: NotificationCategory.TRANSACTIONAL,
    [NotificationType.VENUE_RESERVATION_CANCELLED_BY_GUEST]: NotificationCategory.TRANSACTIONAL,
    // HOS-2277 — the three group notices are TRANSACTIONAL: each reports a change
    // to a group its recipient is part of.
    [NotificationType.VENUE_GROUP_JOINED]: NotificationCategory.TRANSACTIONAL,
    [NotificationType.VENUE_GROUP_MEMBER_CONFIRMED]: NotificationCategory.TRANSACTIONAL,
    [NotificationType.VENUE_GROUP_CANCELLED]: NotificationCategory.TRANSACTIONAL,
    // HOS-3050 — TRANSACTIONAL: reports a review published about the owner's own
    // business, which they have a right of reply to.
    [NotificationType.LISTING_REVIEW_RECEIVED]: NotificationCategory.TRANSACTIONAL,
    // HOS-2589 — the VIP digest is an opt-out-able nudge; the pause notice explains a
    // change made to the owner's own promotions.
    [NotificationType.VIP_PROMOTIONS_WEEKLY_DIGEST]: NotificationCategory.REMINDER,
    [NotificationType.VIP_PROMOTIONS_PAUSED]: NotificationCategory.TRANSACTIONAL,
    // HOS-2674 D-4b — TRANSACTIONAL, not a REMINDER: it reports that tourists are
    // being, or are about to be, turned away from the owner's OWN listing. An
    // owner who opted out of reminders and then finds the chat gone with no notice
    // reads it as the platform failing silently; it is operational information
    // about their account, not a nudge.
    [NotificationType.AI_CHAT_QUOTA_THRESHOLD]: NotificationCategory.TRANSACTIONAL,
    // HOS-2939 — TRANSACTIONAL: the old account learns its own access changed, and
    // the requester gets the answer to its own request.
    [NotificationType.WHATSAPP_LINK_REVOKED_BY_REVIEW]: NotificationCategory.TRANSACTIONAL,
    [NotificationType.WHATSAPP_LINK_REVIEW_APPROVED]: NotificationCategory.TRANSACTIONAL,
    [NotificationType.WHATSAPP_LINK_REVIEW_REJECTED]: NotificationCategory.TRANSACTIONAL,
    // HOS-2267 / HOS-2268 / HOS-2269 — the tourist's venue-event notices. REMINDER
    // category, but NOT in `OUTBOX_TEMPLATE_CLASS`: they stay `transactional`, so
    // neither the opt-out nor the daily commercial cap suppresses them in the outbox.
    // The producers apply the preferences themselves (the digest does not).
    [NotificationType.VENUE_EVENT_REMINDER]: NotificationCategory.REMINDER,
    [NotificationType.VENUE_NEW_EVENTS_DIGEST]: NotificationCategory.REMINDER,
    [NotificationType.VENUE_EVENT_CHANGED]: NotificationCategory.REMINDER
};
