/**
 * All notification types supported by the system
 */
export enum NotificationType {
    SUBSCRIPTION_PURCHASE = 'subscription_purchase',
    PAYMENT_SUCCESS = 'payment_success',
    PAYMENT_FAILURE = 'payment_failure',
    RENEWAL_REMINDER = 'renewal_reminder',
    PLAN_CHANGE_CONFIRMATION = 'plan_change_confirmation',
    /**
     * @deprecated HOS-1012 T-016 replaces this with the three offset-specific
     * types below. Kept until that task retires the cron path that still emits
     * it, so this addition does not break a live sender.
     */
    TRIAL_ENDING_REMINDER = 'trial_ending_reminder',

    // ── HOS-1012: the nine sends of the Hospeda-owned trial series ───────────
    //
    // Nine explicit types rather than three with an offset discriminator, for
    // two reasons.
    //
    // The convention this file already documents (H-62/H-148, below) is that
    // ONE type serves several senders when what the reader gets is identical,
    // and separate types when it differs. Here it differs deliberately: each
    // send carries its own tone, and that difference IS the requirement (spec
    // section 4). One type per send keeps each template, subject and category
    // bound to its own value, with no dispatch mechanism in between.
    //
    // It also removes a collision by construction. The idempotency key is
    // `(type, customerId, daysAhead)`, so a pre-expiry send at 1 day out and a
    // win-back at 1 day after would both suffix `:d1` and be told apart by the
    // type alone. With a type per offset, two sends can never collapse into one
    // no matter how the offsets are refactored later.

    /** T−10: friendly, not selling. "Is it working for you? Need a hand?" */
    TRIAL_ENDING_10D = 'trial_ending_10d',
    /** T−5: friendly, but names the risk — the listing may be unpublished. */
    TRIAL_ENDING_5D = 'trial_ending_5d',
    /** T−2: avisa que la prueba termina en dos días. */
    TRIAL_ENDING_2D = 'trial_ending_2d',
    /** El día del vencimiento, antes de que termine la prueba. */
    TRIAL_ENDING_TODAY = 'trial_ending_today',
    /** T−1: direct. "If you do not pay, tomorrow it comes down." */
    TRIAL_ENDING_1D = 'trial_ending_1d',
    /**
     * Day 0: the listing HAS come down. The only send in the series that
     * reports a fact instead of warning about one — which is why its copy has
     * to differ in kind from the T−1 warning a day earlier and the +1 win-back
     * a day later. Those three land inside 48 hours.
     */
    TRIAL_EXPIRED = 'trial_expired',
    /** +1 day after expiry. */
    TRIAL_WIN_BACK_1D = 'trial_win_back_1d',
    /** +5 days after expiry. */
    TRIAL_WIN_BACK_5D = 'trial_win_back_5d',
    /** +10 days after expiry. */
    TRIAL_WIN_BACK_10D = 'trial_win_back_10d',
    /** Quince días después del vencimiento. */
    TRIAL_WIN_BACK_15D = 'trial_win_back_15d',
    /** +30 days after expiry. */
    TRIAL_WIN_BACK_30D = 'trial_win_back_30d',
    /** +60 days after expiry. Nothing is sent after this one. */
    TRIAL_WIN_BACK_60D = 'trial_win_back_60d',
    ADMIN_PAYMENT_FAILURE = 'admin_payment_failure',
    ADMIN_SYSTEM_EVENT = 'admin_system_event',
    /**
     * H-62 / H-148 — sent to the ops mailbox the moment a partner or venue/experience
     * application arrives through one of the five public acquisition forms.
     *
     * Both funnels are served by ONE type rather than two. What ops needs to
     * read is identical — who applied, for what, how to reach them, where to
     * answer — and the only thing that differs between "Sumar mi negocio" and
     * the four "aliados" forms is a label. Two types would mean two templates
     * and two subjects to keep in step, for the same email.
     *
     * ADMIN category: it goes to the operations list, never to the applicant,
     * and it is not opt-out-able — an alert nobody receives is the defect this
     * type exists to close.
     */
    ADMIN_LEAD_RECEIVED = 'admin_lead_received',
    FEEDBACK_REPORT = 'feedback_report',
    CONTACT_SUBMISSION = 'contact_submission',
    SUBSCRIPTION_CANCELLED = 'subscription_cancelled',
    SUBSCRIPTION_PAUSED = 'subscription_paused',
    SUBSCRIPTION_REACTIVATED = 'subscription_reactivated',
    /** A courtesy was granted: N cycles gifted, starting when the paid period ends (HOS-180). */
    COURTESY_GRANTED = 'courtesy_granted',
    /** The gifted window began — the paid period ran out and the free cycles start now. */
    COURTESY_STARTED = 'courtesy_started',
    /** The gifted window closed and normal billing resumed. */
    COURTESY_ENDED = 'courtesy_ended',
    /**
     * An operator granted a permanently-complimentary subscription (HOS-1171).
     *
     * Deliberately NOT a fourth `COURTESY_*` member. A courtesy is finite and
     * keeps the preapproval; a comp destroys it and never ends. "Billing
     * resumes when the gift ends" is false for a comp, and sharing the type
     * with courtesy is the shortest path to that sentence being mailed.
     */
    COMP_GRANTED = 'comp_granted',
    PLAN_DOWNGRADE_LIMIT_WARNING = 'plan_downgrade_limit_warning',
    PAYMENT_RETRY_WARNING = 'payment_retry_warning',
    /** SPEC-101 — confirmation email sent after a user clicks Subscribe (double opt-in step 1). */
    NEWSLETTER_VERIFICATION = 'newsletter_verification',
    /** SPEC-101 — welcome email sent after the user clicks the verification link. */
    NEWSLETTER_WELCOME = 'newsletter_welcome',
    /** SPEC-101 — campaign delivery payload routed through the dispatch worker. */
    NEWSLETTER_CAMPAIGN = 'newsletter_campaign',
    /**
     * SPEC-173 T-025 — alert sent to SUPER_ADMIN when AI spend crosses a cost
     * threshold (50 / 80 / 100 %) within the current calendar month.
     *
     * Decision (owner-approved 2026-06-04): dedicated type instead of reusing
     * ADMIN_SYSTEM_EVENT so the alert can be de-duplicated by type in
     * `notification_log` without colliding with other system events.
     */
    AI_COST_THRESHOLD_ALERT = 'ai_cost_threshold_alert',
    /**
     * HOS-3020 — monthly WhatsApp (Meta) spend alert, sent to the spend alert
     * recipients when the estimate crosses a threshold, or when Meta charges
     * messages of a category with no price loaded (threshold 0). Its own type
     * rather than ADMIN_SYSTEM_EVENT, whose body is a dump of the raw details.
     */
    WHATSAPP_SPEND_ALERT = 'whatsapp_spend_alert',
    /**
     * HOS-162 Phase 3 (spec §14.4) — sent to the host who connected an
     * external iCal feed (Airbnb / Booking.com / other) when a sync run
     * detects the feed is unreadable (fetch error, unparseable response, or
     * an empty/non-calendar body).
     *
     * While the feed stays broken, dates that are actually booked on the
     * external platform may keep showing as available on Hospeda, risking a
     * double booking. The email explains this in plain terms and links to
     * the accommodation's calendar-sync panel so the host can reconnect.
     *
     * This is a TRANSACTIONAL notification: it is operationally important
     * (overbooking risk) and always sent, never opted out of.
     */
    ACCOMMODATION_CALENDAR_FEED_BROKEN = 'accommodation_calendar_feed_broken',
    /**
     * HOS-278 §6.2 — sent to the OWNER of an email address when an anonymous
     * "aliados" application arrives carrying that address.
     *
     * The application is not linked to their account by sending this: the link
     * is established only when they click through and redeem the token
     * (AC-4). The lead's email is unverified, so linking on the email alone
     * would let anyone hang an application — and whatever benefits it carries
     * — off someone else's account.
     *
     * This is a TRANSACTIONAL notification: it is a security-relevant
     * confirmation about the recipient's own account, and it is the ONLY way
     * the claim token is ever delivered.
     */
    ALLIANCE_CLAIM_INVITE = 'alliance_claim_invite',
    /**
     * HOS-278 AC-6 — sent to an applicant when an admin resolves their
     * "aliados" application, whichever way it went.
     *
     * The copy the landing pages already make ("nos contactamos a la
     * brevedad") is a promise this notification is what keeps. Before it, a
     * rejected applicant heard nothing at all and an approved one heard
     * whatever the admin remembered to write by hand.
     *
     * TRANSACTIONAL: it is the answer to something the recipient asked for.
     */
    ALLIANCE_LEAD_DECISION = 'alliance_lead_decision',
    /**
     * HOS-278 R-4 — sent to a service provider when their directory listing is
     * revoked.
     *
     * R-4 chose "revoke, not undo": the row survives and the reason is
     * recorded. Telling the provider is the other half of that choice — a
     * listing that quietly stops appearing, with no message, is
     * indistinguishable from a bug, and the provider would keep honouring a
     * benefit for hosts who can no longer find them.
     *
     * TRANSACTIONAL: it reports a change to an arrangement the recipient is
     * party to, not something they can opt out of hearing.
     */
    HOST_TRADE_REVOKED = 'host_trade_revoked',
    /**
     * HOS-376 §6.6 — sent to whoever must confirm a declared benefit usage.
     *
     * The whole chain hangs off this one: a usage nobody confirms cannot ripen
     * into a review, never moves the public counters, and expires in silence.
     * If this notification does not land, the feature does not exist.
     *
     * TRANSACTIONAL: it asks the recipient to act on a record about them.
     */
    HOST_TRADE_USAGE_CONFIRMATION_REQUEST = 'host_trade_usage_confirmation_request',
    /**
     * HOS-376 AC-8 — the single day-10 nudge for a usage still waiting.
     *
     * One reminder, never a sequence: the record expires on its own at thirty
     * days and expiring is a fine outcome, so chasing would turn a neutral
     * timeout into pressure to confirm something half-remembered.
     *
     * TRANSACTIONAL, for the same reason as the request it repeats.
     */
    HOST_TRADE_USAGE_CONFIRMATION_REMINDER = 'host_trade_usage_confirmation_reminder',
    /**
     * HOS-376 §6.6 — sent to the declarant once the counterpart confirms.
     *
     * TRANSACTIONAL: it reports the resolution of something the recipient
     * started.
     */
    HOST_TRADE_USAGE_CONFIRMED = 'host_trade_usage_confirmed',
    /**
     * HOS-376 §6.5 — sent to the declarant when the counterpart says it never
     * happened.
     *
     * Consequential — a rejection blocks that side from re-declaring on the
     * pair — so the declarant cannot be left to infer it from a row that
     * quietly stopped counting.
     *
     * TRANSACTIONAL.
     */
    HOST_TRADE_USAGE_REJECTED = 'host_trade_usage_rejected',
    /**
     * HOS-376 §6.3 — sent to a provider when a host reviews their listing.
     *
     * TRANSACTIONAL: it reports something published about the recipient's own
     * business, which they have a right of reply to.
     */
    HOST_TRADE_REVIEW_RECEIVED = 'host_trade_review_received',
    /**
     * HOS-376 AC-24 — sent to a provider when their reply is approved or
     * rejected.
     *
     * The moderator's reason reaches the provider HERE and nowhere else: the
     * protected read schema deliberately withholds it, so dropping it from
     * this notification would leave a rejected provider with a reply that
     * silently never appeared and no way to write a better one.
     *
     * TRANSACTIONAL.
     */
    HOST_TRADE_REPLY_MODERATED = 'host_trade_reply_moderated',
    PARTNER_REVOKED = 'partner_revoked',
    /**
     * HOS-377 AC-9 — the team logged one or more promotion actions for a
     * partner, and this tells them so, with a link to each publication.
     *
     * Sent ONCE per submission, never once per row: a campaign that ran on four
     * networks is one thing that happened, and four emails about it is spam.
     *
     * TRANSACTIONAL: it reports work performed under the arrangement the
     * partner is paying for. It is a record of actions taken, NOT a performance
     * report — see the template for why that distinction is load-bearing.
     */
    PARTNER_MENTIONS_LOGGED = 'partner_mentions_logged',
    /**
     * HOS-176 Increment A — advance notice sent to a subscriber before a plan
     * price INCREASE is applied to their MercadoPago preapproval.
     *
     * Argentine consumer-protection law (Disposición 954/2025) requires PRIOR
     * notice and a grace window before a recurring price is raised. The
     * propagate-plan-price-changes cron sends this once per affected subscriber
     * when an increase enters its notice phase; the higher amount is applied
     * only after the grace window (15 days) elapses.
     *
     * TRANSACTIONAL: legally mandated, always sent, never opted out of.
     */
    PLAN_PRICE_CHANGE_NOTICE = 'plan_price_change_notice',
    /**
     * HOS-2101 — weekly digest to a listing owner of the AI chat questions
     * their listings could not answer that week.
     *
     * REMINDER: a nudge, opt-out-able. The cron additionally honours the
     * dedicated `settings.aiQuestionsDigest === false` switch, and never sends
     * when the week had no unanswered question.
     */
    AI_QUESTIONS_WEEKLY_DIGEST = 'ai_questions_weekly_digest',

    /**
     * HOS-2192 — an admin approved the owner's request for a location exception:
     * the listing may now share its address with another of the owner's listings.
     *
     * TRANSACTIONAL: it answers something the owner asked for.
     */
    LISTING_LOCATION_EXCEPTION_APPROVED = 'listing_location_exception_approved',

    /**
     * HOS-2192 — an admin rejected the owner's request for a location exception.
     * Carries the admin's reason. TRANSACTIONAL, same as the approval.
     */
    LISTING_LOCATION_EXCEPTION_REJECTED = 'listing_location_exception_rejected',

    /** Departure reservation notice (HOS-1040). */
    EXPERIENCE_RESERVATION_REQUESTED = 'experience_reservation_requested',
    /** Departure reservation notice (HOS-1040). */
    EXPERIENCE_RESERVATION_NEW = 'experience_reservation_new',
    /** Departure reservation notice (HOS-1040). */
    EXPERIENCE_RESERVATION_CONFIRMED = 'experience_reservation_confirmed',
    /** Departure reservation notice (HOS-1040). */
    EXPERIENCE_RESERVATION_REJECTED = 'experience_reservation_rejected',
    /** Departure reservation notice (HOS-1040). */
    EXPERIENCE_RESERVATION_EXPIRED = 'experience_reservation_expired',
    /** Departure reservation notice (HOS-1040). */
    EXPERIENCE_RESERVATION_CANCELLED_BY_OWNER = 'experience_reservation_cancelled_by_owner',
    /** Departure reservation notice (HOS-1040). */
    EXPERIENCE_RESERVATION_CANCELLED_BY_GUEST = 'experience_reservation_cancelled_by_guest',
    /** Departure reservation notice (HOS-1040). */
    EXPERIENCE_RESERVATION_RESCHEDULED = 'experience_reservation_rescheduled',
    /** Departure reservation notice (HOS-1040). */
    EXPERIENCE_RESERVATION_CANCELLED_BY_STAFF = 'experience_reservation_cancelled_by_staff',
    /** Departure reservation notice (HOS-1040). */
    EXPERIENCE_RESERVATION_CANCELLED_BY_STAFF_OWNER = 'experience_reservation_cancelled_by_staff_owner',
    /**
     * HOS-2275 — a guest asked for a table or VIP reservation. Sent to the GUEST,
     * who is told the venue has up to 24 hours to answer. TRANSACTIONAL: it
     * reports something the recipient did.
     */
    VENUE_RESERVATION_REQUESTED = 'venue_reservation_requested',
    /** HOS-2275 — a new reservation request, sent to the venue owner. TRANSACTIONAL. */
    VENUE_RESERVATION_NEW = 'venue_reservation_new',
    /** HOS-2275 — the venue accepted; carries the short code. To the guest. TRANSACTIONAL. */
    VENUE_RESERVATION_ACCEPTED = 'venue_reservation_accepted',
    /** HOS-2275 — the venue rejected, with its reason if it gave one. To the guest. TRANSACTIONAL. */
    VENUE_RESERVATION_REJECTED = 'venue_reservation_rejected',
    /** HOS-2275 — nobody answered in time. To the guest. TRANSACTIONAL. */
    VENUE_RESERVATION_EXPIRED = 'venue_reservation_expired',
    /** HOS-2275 — the venue cancelled. To the guest. TRANSACTIONAL. */
    VENUE_RESERVATION_CANCELLED_BY_VENUE = 'venue_reservation_cancelled_by_venue',
    /** HOS-2275 — the guest cancelled. To the venue owner. TRANSACTIONAL. */
    VENUE_RESERVATION_CANCELLED_BY_GUEST = 'venue_reservation_cancelled_by_guest',

    /** HOS-2277 — a member confirmed they join the group. To the organizer. TRANSACTIONAL. */
    VENUE_GROUP_JOINED = 'venue_group_joined',
    /** HOS-2277 — you confirmed you join a group. To the member; no pass. TRANSACTIONAL. */
    VENUE_GROUP_MEMBER_CONFIRMED = 'venue_group_member_confirmed',
    /** HOS-2277 — the group's reservation was cancelled. To each member. TRANSACTIONAL. */
    VENUE_GROUP_CANCELLED = 'venue_group_cancelled',

    /**
     * HOS-2589 — weekly email to a VIP tourist with the promotions first activated
     * in the previous week.
     *
     * REMINDER: opt-out-able. The cron also honours `settings.vipPromotionsDigest
     * === false` and never sends on a week without new promotions.
     */
    VIP_PROMOTIONS_WEEKLY_DIGEST = 'vip_promotions_weekly_digest',

    /**
     * HOS-2589 D-8 — an owner's «Solo VIP» promotions were paused because their
     * plan no longer grants `vip_only_promotions`.
     *
     * TRANSACTIONAL: it explains a change made to the owner's own content.
     */
    VIP_PROMOTIONS_PAUSED = 'vip_promotions_paused',

    /**
     * HOS-2674 D-4b — an owner's AI chat quota for one vertical crossed 80% or
     * 100% of its calendar month (Argentina time).
     *
     * An OUTBOX template id, not a `sendNotification` type: the API enqueues it
     * from the chat finalizer, so the id has to be a `NotificationType` for
     * `createOutboxOptOutReader` to apply the category below.
     *
     * TRANSACTIONAL: see `NOTIFICATION_CATEGORY_MAP`.
     */
    AI_CHAT_QUOTA_THRESHOLD = 'ai_chat_quota_threshold',

    /**
     * HOS-2939 D-2 — an admin revoked the account's WhatsApp assistant link after
     * reviewing a request from the number. Informative, sent after the fact; it
     * carries NO data of who asked.
     *
     * TRANSACTIONAL: it reports a change made to the account's own access.
     */
    WHATSAPP_LINK_REVOKED_BY_REVIEW = 'whatsapp_link_revoked_by_review',

    /**
     * HOS-3050 — sent to the owner of a venue or experience when a review on it is
     * APPROVED (and so becomes public). Never sent for a PENDING or REJECTED review.
     *
     * TRANSACTIONAL: it reports something published about the recipient's own
     * business, which they have a right of reply to.
     */
    LISTING_REVIEW_RECEIVED = 'listing_review_received',

    /**
     * HOS-2939 D-5 — the requester's account (when known, D-6) learns that the
     * number it asked for was freed. TRANSACTIONAL: it answers its own request.
     */
    WHATSAPP_LINK_REVIEW_APPROVED = 'whatsapp_link_review_approved',

    /**
     * HOS-2939 D-5 — the requester's account learns that the request did not
     * prosper. Never carries the admin's reason. TRANSACTIONAL.
     */
    WHATSAPP_LINK_REVIEW_REJECTED = 'whatsapp_link_review_rejected',

    /**
     * HOS-2267 — reminder sent to a tourist who pressed "Avisame" on a venue event,
     * before the occurrence. An OUTBOX template id (the API jobs enqueue it), so
     * the id has to be a `NotificationType` for `createOutboxOptOutReader`.
     *
     * REMINDER category, `transactional` outbox class (never suppressed by the
     * commercial daily cap); the producer consults the preferences when enqueuing.
     */
    VENUE_EVENT_REMINDER = 'venue_event_reminder',

    /**
     * HOS-2268 — daily digest of NEW events of the venues a tourist follows. An
     * OUTBOX template id.
     *
     * REMINDER category, `transactional` outbox class. The producer does NOT
     * consult the preferences (owner decision): the one-click unfollow link every
     * mail carries per venue is the exit.
     */
    VENUE_NEW_EVENTS_DIGEST = 'venue_new_events_digest',

    /**
     * HOS-2269 — notice that an event the tourist asked to be reminded about was
     * rescheduled, suspended or resumed. An OUTBOX template id.
     *
     * REMINDER category, `transactional` outbox class; the producer consults the
     * preferences when enqueuing.
     */
    VENUE_EVENT_CHANGED = 'venue_event_changed'
}

/**
 * Notification category for preference management
 */
export enum NotificationCategory {
    /** Always sent, cannot be opted out */
    TRANSACTIONAL = 'transactional',
    /** Can be opted out by user */
    REMINDER = 'reminder',
    /** Sent to admin email list only */
    ADMIN = 'admin',
    /**
     * Marketing newsletter category (SPEC-101). Tied to opt-in / double opt-in
     * verification + the dedicated `newsletter_subscribers` table. Unsubscribe
     * is honoured outside of {@link UserSettings.notifications.allowEmails}.
     */
    NEWSLETTER = 'newsletter'
}

/** Base payload all notifications carry */
export interface BaseNotificationPayload {
    type: NotificationType;
    recipientEmail: string;
    recipientName: string;
    userId: string | null;
    customerId?: string;
    idempotencyKey?: string;
}

/**
 * Subscription purchase confirmation.
 *
 * Subscription purchases only: the old add-on purchase e-mails were removed
 * with the old billing (HOS-1637).
 */
export interface PurchaseConfirmationPayload extends BaseNotificationPayload {
    type: NotificationType.SUBSCRIPTION_PURCHASE;
    planName: string;
    amount: number;
    currency: string;
    billingPeriod?: string;
    nextBillingDate?: string;
}

/** Payment success/failure */
export interface PaymentNotificationPayload extends BaseNotificationPayload {
    type: NotificationType.PAYMENT_SUCCESS | NotificationType.PAYMENT_FAILURE;
    /**
     * Amount in MAJOR units (ARS pesos), NOT centavos. Its only producers —
     * `sendPaymentSuccessNotification` and `sendPaymentFailureNotifications`
     * in `apps/api/src/routes/webhooks/mercadopago/notifications.ts` — type
     * their `amount` parameter `Major` (from `@repo/billing`) for exactly
     * this reason (HOS-713/HOS-720).
     *
     * Left `number` here rather than `Major` because this field belongs to
     * the shared `NotificationPayload` union, constructed as plain numeric
     * literals across ~20 call sites in tests and retry rebuilding that have
     * nothing to do with money units. The brand is enforced where it matters:
     * at the two producers above, and again where the notification template
     * selectors hand this value to the `PaymentSuccess`/`PaymentFailure` templates
     * (`asMajor(p.amount)` in `services/notification-templates/billing.ts`, HOS-839) — those templates'
     * props DO require `Major`, so a future caller passing centavos into the
     * template layer fails to compile.
     */
    amount: number;
    currency: string;
    planName: string;
    failureReason?: string;
    paymentMethod?: string;
    /**
     * HOS-937 step 3 — set only on `PAYMENT_FAILURE`, only when the failure is
     * a checkout that never activated (MercadoPago cancelled the preapproval
     * over a card rejection before day 1, spec §6.5/§8.3): the fresh
     * preapproval's own `init_point`, so the user is not left staring at a
     * "pay with another method" button that can never work (`cancelled ->
     * authorized` is a forbidden MP transition). Absent for a REAL payment
     * failure on an already-active subscription — that case is handled by
     * automatic dunning retries, not a fresh checkout link.
     */
    retryUrl?: string;
}

/** Subscription events (renewal, plan change) */
export interface SubscriptionEventPayload extends BaseNotificationPayload {
    type: NotificationType.RENEWAL_REMINDER | NotificationType.PLAN_CHANGE_CONFIRMATION;
    planName: string;
    /** Amount in centavos. Optional for renewal reminders when plan price cannot be resolved. */
    amount?: number;
    /** Currency code (e.g. 'ARS'). Optional when amount is not available. */
    currency?: string;
    renewalDate?: string;
    /** Days remaining until renewal. Used in email templates for contextual messaging. */
    daysRemaining?: number;
    oldPlanName?: string;
    newPlanName?: string;
    /**
     * The subscription's billing vertical (HOS-1283) — the raw
     * product-domain string supplied by the caller (`'accommodation'`,
     * `'venue'`, `'experience'`, `'tourist'`, `'partner'`, or `null` on a
     * pre-domain row), never the `@repo/schemas` enum: this package does not
     * depend on `@repo/schemas` (see {@link PartnerMentionEntryPayload}'s doc).
     * Only `RENEWAL_REMINDER` reads it today, to pick the right footer noun in
     * `RenewalReminder` — a plan change already names both plans by their
     * display name and needs no vertical wording of its own.
     */
    productDomain?: string | null;
}

/**
 * Supported locale values for outbound email CTA links (HOS-722).
 *
 * Kept after the add-on e-mails it was named for were removed (HOS-1637):
 * `apps/api/src/services/notification-recipient-locale.ts` still imports it.
 * Matches the three locales Hospeda serves via `@repo/i18n` / the `[lang]`
 * route prefix in `apps/web`.
 */
export type AddonLinkLocale = 'es' | 'en' | 'pt';

/** Trial lifecycle events */
export interface TrialEventPayload extends BaseNotificationPayload {
    type: NotificationType.TRIAL_ENDING_REMINDER;
    planName: string;
    trialEndDate: string;
    daysRemaining?: number;
    upgradeUrl: string;
}

/**
 * One of the nine sends of the Hospeda-owned trial series (HOS-1012 §4).
 *
 * ONE payload shape across all nine, unlike the nine separate `type` values it
 * discriminates on. The distinction the series needs is in the copy, and the
 * copy lives in nine templates; what each of them needs from the caller is the
 * same four facts. A payload per send would add nine identical interfaces and
 * nine assembly branches in the dispatch switch without expressing anything.
 *
 * Note there is no `daysRemaining`: the offset is already carried by the `type`
 * itself, and a template whose distance came from a field could be dispatched
 * at the wrong distance — the exact desynchronisation between copy and distance
 * that made the offsets constants instead of settings.
 */
export interface TrialSeriesPayload extends BaseNotificationPayload {
    type:
        | NotificationType.TRIAL_ENDING_10D
        | NotificationType.TRIAL_ENDING_5D
        | NotificationType.TRIAL_ENDING_2D
        | NotificationType.TRIAL_ENDING_TODAY
        | NotificationType.TRIAL_ENDING_1D
        | NotificationType.TRIAL_EXPIRED
        | NotificationType.TRIAL_WIN_BACK_1D
        | NotificationType.TRIAL_WIN_BACK_5D
        | NotificationType.TRIAL_WIN_BACK_10D
        | NotificationType.TRIAL_WIN_BACK_15D
        | NotificationType.TRIAL_WIN_BACK_30D
        | NotificationType.TRIAL_WIN_BACK_60D;
    /** Display name of the plan the trial was running on. */
    planName: string;
    /** ISO date at which the trial ends (or ended). */
    trialEndDate: string;
    /** Vertical-specific pricing page, carrying the interval the customer originally chose. */
    upgradeUrl: string;
    /**
     * The trial's billing vertical (HOS-1283) — the raw
     * product-domain string supplied by the caller, never the `@repo/schemas`
     * enum (this package does not depend on it, see
     * {@link PartnerMentionEntryPayload}'s doc). Every one of the nine
     * templates uses it to render vertical-appropriate copy instead of always
     * assuming accommodation ("tu alojamiento", "tus fotos") — see
     * `resolveTrialSeriesCopy` in `utils/product-domain-copy.ts`. `null` or an
     * unrecognized value fails open to the accommodation copy, matching this
     * repo's standing convention for that domain.
     */
    productDomain?: string | null;
}

/** Feedback report notifications (Linear API fallback) */
export interface FeedbackReportPayload extends BaseNotificationPayload {
    type: NotificationType.FEEDBACK_REPORT;
    /** Report type label (e.g. "Error de JavaScript", "Sugerencia") */
    reportType: string;
    /** Short title describing the feedback */
    reportTitle: string;
    /** Full description of the issue or suggestion */
    reportDescription: string;
    /** Severity level label (e.g. "Alta", "Media", "Baja") */
    severity?: string;
    /** Steps to reproduce the issue */
    stepsToReproduce?: string;
    /** What the reporter expected to happen */
    expectedResult?: string;
    /** What actually happened */
    actualResult?: string;
    /** URLs of attachments uploaded to Linear */
    attachmentUrls?: string[];
    /** Environment context at the time of submission */
    feedbackEnvironment: {
        /** URL where the feedback was submitted from */
        currentUrl?: string;
        /** Browser name and version */
        browser?: string;
        /** Operating system */
        os?: string;
        /** Viewport dimensions (e.g. "1920x1080") */
        viewport?: string;
        /** ISO 8601 timestamp of when the report was created */
        timestamp: string;
        /** Application source identifier (e.g. "web", "admin") */
        appSource: string;
        /** Deployed application version */
        deployVersion?: string;
        /** Authenticated user ID at the time of the report */
        userId?: string;
        /** Browser console errors captured at submission time */
        consoleErrors?: string[];
        /** JavaScript error that triggered the report */
        errorInfo?: {
            /** Error message */
            message: string;
            /** Stack trace */
            stack?: string;
        };
    };
}

/**
 * Payload for public contact form submissions.
 *
 * Sent to the support inbox when a visitor fills out the website contact form.
 * Recipient is the support team, not the user submitting the form.
 *
 * @example
 * ```ts
 * const payload: ContactSubmissionPayload = {
 *   type: NotificationType.CONTACT_SUBMISSION,
 *   recipientEmail: 'info@hospeda.com',
 *   recipientName: 'Hospeda Support',
 *   userId: null,
 *   contactType: 'general',
 *   senderFirstName: 'Juan',
 *   senderLastName: 'Pérez',
 *   senderEmail: 'juan@example.com',
 *   message: 'Quería consultar por...',
 *   submittedAt: '2026-05-06T10:00:00.000Z',
 * };
 * ```
 */
export interface ContactSubmissionPayload extends BaseNotificationPayload {
    type: NotificationType.CONTACT_SUBMISSION;
    /**
     * Localized human-readable label for the contact type (e.g. "Soporte
     * técnico", "Quiero publicar mi alojamiento"). Used directly in the
     * subject line and email template. Sourced from `CONTACT_TYPE_LABELS`
     * in the API submit route, so the schema enum can grow without this
     * type having to track it.
     *
     * Pre-2026-05 this was the raw enum value (`'general' | 'accommodation'`).
     * After expanding ContactTypeEnumSchema to 9 categories, switching to a
     * label-string keeps the notification payload decoupled from the enum.
     */
    readonly contactType: string;
    /** First name supplied by the form */
    readonly senderFirstName: string;
    /** Last name supplied by the form */
    readonly senderLastName: string;
    /** Reply-to email address for the support team */
    readonly senderEmail: string;
    /** Free-form message body (sanitized plain text, may contain newlines) */
    readonly message: string;
    /** Optional accommodation UUID when contactType is "accommodation" */
    readonly accommodationId?: string;
    /** ISO 8601 timestamp of when the form was submitted */
    readonly submittedAt: string;
}

/**
 * Payload for the three courtesy-cycle notifications (HOS-180).
 *
 * Kept separate from {@link SubscriptionLifecyclePayload} on purpose: a gift is
 * not a lifecycle event, and sharing the payload would make it far too easy for
 * a courtesy to be routed to `subscription-paused.tsx`, which announces a
 * suspension. HOS-926 neutralized that template's copy (it no longer blames
 * the payment method), but "your subscription has been paused" is still the
 * wrong framing for a gift regardless of wording.
 */
export interface CourtesyPayload extends BaseNotificationPayload {
    readonly type:
        | NotificationType.COURTESY_GRANTED
        | NotificationType.COURTESY_STARTED
        | NotificationType.COURTESY_ENDED;
    readonly planName: string;
    /** Cycles gifted. Only meaningful on COURTESY_GRANTED. */
    readonly cycles?: number;
    /** Localised date the gift begins. Only meaningful on COURTESY_GRANTED. */
    readonly startsAt?: string;
    /** Localised date the gift ends. Absent on COURTESY_ENDED. */
    readonly endsAt?: string;
    /** Localised date of the next charge. Only meaningful on COURTESY_ENDED. */
    readonly nextBillingDate?: string;
}

/**
 * Payload for the complimentary-subscription grant email (HOS-1171).
 *
 * One field beyond the plan name, and it is the one that matters: whether the
 * customer had a live MercadoPago preapproval that this grant cancelled. A
 * paying customer needs to be told their card will not be charged again — a
 * customer who never had one must not read a sentence about a card they never
 * gave us.
 */
export interface CompGrantedPayload extends BaseNotificationPayload {
    readonly type: NotificationType.COMP_GRANTED;
    readonly planName: string;
    /** True when a live preapproval was hard-cancelled as part of this grant. */
    readonly hadActiveBilling: boolean;
}

/** Payload for subscription lifecycle notifications (cancellation, pause, reactivation) */
export interface SubscriptionLifecyclePayload extends BaseNotificationPayload {
    readonly type:
        | NotificationType.SUBSCRIPTION_CANCELLED
        | NotificationType.SUBSCRIPTION_PAUSED
        | NotificationType.SUBSCRIPTION_REACTIVATED;
    readonly planName: string;
    readonly currentPeriodEnd?: string;
    readonly nextBillingDate?: string;
}

/**
 * Payload for plan downgrade limit warning notifications.
 *
 * Sent when a plan downgrade causes a specific resource limit to decrease
 * while the user's current usage is at or near the new (lower) limit.
 *
 * @example
 * ```ts
 * const payload: PlanDowngradeLimitWarningPayload = {
 *   type: NotificationType.PLAN_DOWNGRADE_LIMIT_WARNING,
 *   recipientEmail: 'owner@example.com',
 *   recipientName: 'Juan',
 *   userId: 'user-uuid',
 *   limitKey: 'accommodations',
 *   oldLimit: 10,
 *   newLimit: 3,
 *   currentUsage: 7,
 *   planName: 'Basic',
 * };
 * ```
 */
export interface PlanDowngradeLimitWarningPayload extends BaseNotificationPayload {
    type: NotificationType.PLAN_DOWNGRADE_LIMIT_WARNING;
    /** Identifier for the resource limit (e.g. 'accommodations', 'photos') */
    limitKey: string;
    /** The limit value before the downgrade */
    oldLimit: number;
    /** The limit value after the downgrade */
    newLimit: number;
    /** The user's current usage count for this resource */
    currentUsage: number;
    /** The name of the plan the user is downgrading to */
    planName: string;
}

/**
 * Payload for payment retry warning notifications.
 *
 * Sent when a subscription payment fails and the system will automatically retry.
 * Warns the user how many attempts remain before auto-cancellation.
 *
 * @example
 * ```ts
 * const payload: PaymentRetryWarningPayload = {
 *   type: NotificationType.PAYMENT_RETRY_WARNING,
 *   recipientEmail: 'owner@example.com',
 *   recipientName: 'Juan',
 *   userId: 'user-uuid',
 *   customerId: 'cus-uuid',
 *   failureCount: 2,
 *   maxRetries: 3,
 *   paymentMethodHint: 'Visa terminada en 4242',
 * };
 * ```
 */
export interface PaymentRetryWarningPayload extends BaseNotificationPayload {
    type: NotificationType.PAYMENT_RETRY_WARNING;
    /** Number of payment failures so far (1-based) */
    readonly failureCount: number;
    /** Maximum number of retries before auto-cancellation */
    readonly maxRetries: number;
    /** Optional masked payment method hint shown to the user */
    readonly paymentMethodHint?: string;
}

/** Admin notifications */
export interface AdminNotificationPayload extends BaseNotificationPayload {
    type: NotificationType.ADMIN_PAYMENT_FAILURE | NotificationType.ADMIN_SYSTEM_EVENT;
    affectedUserEmail?: string;
    affectedUserId?: string;
    eventDetails: Record<string, unknown>;
    severity: 'info' | 'warning' | 'critical';
}

/** Spend of one Meta pricing category in a {@link WhatsAppSpendAlertPayload}. */
export interface WhatsAppSpendAlertCategory {
    /** Meta pricing category, as the admin price form names it (e.g. `utility`). */
    readonly category: string;
    /** Billable messages Meta reported as delivered. */
    readonly messages: number;
    /** Price of one message in micro-USD; `null` when none is loaded. */
    readonly priceMicroUsd: number | null;
    /** Estimated spend of the category in micro-USD. */
    readonly spendMicroUsd: number;
}

/**
 * Payload for the WHATSAPP_SPEND_ALERT notification (HOS-3020).
 *
 * Carries the numbers, never prose: the Spanish copy lives in the template and
 * the subject builder. Money is integer micro-USD (1 USD = 1,000,000).
 *
 * @example
 * ```ts
 * const payload: WhatsAppSpendAlertPayload = {
 *   type: NotificationType.WHATSAPP_SPEND_ALERT,
 *   recipientEmail: 'ops@hospeda.com.ar',
 *   recipientName: 'Admin',
 *   userId: null,
 *   month: '2026-12',
 *   thresholdMicroUsd: 5_000_000,
 *   estimatedSpendMicroUsd: 5_120_000,
 *   unpricedMessages: 0,
 *   categories: [{ category: 'marketing', messages: 80, priceMicroUsd: 64_000, spendMicroUsd: 5_120_000 }],
 *   adminUrl: 'https://admin.hospeda.com.ar/ia/gasto-whatsapp'
 * };
 * ```
 */
export interface WhatsAppSpendAlertPayload extends BaseNotificationPayload {
    readonly type: NotificationType.WHATSAPP_SPEND_ALERT;
    /** Argentina calendar month, `YYYY-MM`. */
    readonly month: string;
    /** Threshold crossed in micro-USD; `0` is the unpriced-messages alert. */
    readonly thresholdMicroUsd: number;
    /** Estimated spend of the month in micro-USD (priced messages only). */
    readonly estimatedSpendMicroUsd: number;
    /** Billable messages of categories with no price loaded. */
    readonly unpricedMessages: number;
    /** Per-category breakdown of the estimate. */
    readonly categories: readonly WhatsAppSpendAlertCategory[];
    /** Admin page of the WhatsApp spend. */
    readonly adminUrl: string;
}

/**
 * Payload for AI cost threshold alert notifications (SPEC-173 T-025).
 *
 * Sent to each SUPER_ADMIN email address when accumulated AI spend for the
 * current calendar month crosses 50 %, 80 %, or 100 % of the configured
 * cost ceiling.  De-duplication (once per threshold × period) is handled by
 * the `apps/api` factory before this payload is constructed.
 *
 * @example
 * ```ts
 * const payload: AiCostThresholdAlertPayload = {
 *   type: NotificationType.AI_COST_THRESHOLD_ALERT,
 *   recipientEmail: 'admin@hospeda.com.ar',
 *   recipientName: 'Admin',
 *   userId: null,
 *   scope: 'global',
 *   thresholdPct: 80,
 *   spentMicroUsd: 160_000_000,
 *   ceilingMicroUsd: 200_000_000,
 *   period: '2026-06',
 * };
 * ```
 */
export interface AiCostThresholdAlertPayload extends BaseNotificationPayload {
    readonly type: NotificationType.AI_COST_THRESHOLD_ALERT;
    /** Whether the threshold was crossed for the global budget or a specific feature. */
    readonly scope: 'global' | 'feature';
    /**
     * The AI feature whose spend crossed the threshold.
     * Only present when `scope === 'feature'`.
     */
    readonly feature?: string;
    /** The cost band that was crossed (50 %, 80 %, or 100 %). */
    readonly thresholdPct: 50 | 80 | 100;
    /** Accumulated spend for the current calendar month in micro-USD (µUSD). */
    readonly spentMicroUsd: number;
    /** Configured ceiling value in micro-USD (µUSD). */
    readonly ceilingMicroUsd: number;
    /**
     * Calendar month in `YYYY-MM` format (UTC).
     *
     * Used as part of the idempotency key to ensure at-most-one alert per
     * threshold per calendar month.
     *
     * @example `'2026-06'`
     */
    readonly period: string;
}

/**
 * Options for controlling notification send behavior.
 *
 * These flags allow callers to bypass specific side-effects of the send
 * flow when needed (e.g., fire-and-forget feedback emails that should not
 * pollute the billing notification log or produce structured log noise).
 *
 * @example
 * ```ts
 * // Send without logging to DB or logger
 * await notificationService.send(payload, { skipDb: true, skipLogging: true });
 * ```
 */
export interface SendNotificationOptions {
    /** Skip writing to the notification_log table */
    skipDb?: boolean;
    /** Skip structured logging via @repo/logger */
    skipLogging?: boolean;
    /** File attachments to include in the email (e.g., feedback screenshots) */
    emailAttachments?: Array<{
        /** Filename shown to the recipient */
        filename: string;
        /** File content as Buffer or base64 string */
        content: Buffer | string;
        /** MIME type (e.g., "image/png") */
        contentType?: string;
    }>;
}

/**
 * Payload for the ALLIANCE_CLAIM_INVITE notification (HOS-278 §6.2).
 *
 * Sent to the owner of an email address that an ANONYMOUS "aliados"
 * application arrived with. Asks them to confirm the application is theirs;
 * only that click links it to their account (AC-4).
 *
 * **Security note**: `claimUrl` embeds the single-use claim token. It is the
 * only place the raw token ever exists outside the request that generated it
 * — the database stores a SHA-256 digest, never the token itself. It MUST NOT
 * be logged, echoed in an API response, or stored in notification metadata.
 *
 * The message never states whether an account already existed: it is only
 * ever DELIVERED when one does, so the fact is disclosed to the account owner
 * alone and never to the submitter (AC-3).
 *
 * @example
 * ```ts
 * const payload: AllianceClaimInvitePayload = {
 *   type: NotificationType.ALLIANCE_CLAIM_INVITE,
 *   recipientEmail: 'juan@example.com',
 *   recipientName: 'Juan Pérez',
 *   userId: 'user-uuid',
 *   leadId: 'lead-uuid',
 *   programLabel: 'Partner',
 *   claimUrl: 'https://hospeda.com.ar/mi-cuenta/aliados?lead=lead-uuid&claim=TOKEN',
 *   expiresAt: '2026-08-11T12:00:00.000Z',
 * };
 * ```
 */
export interface AllianceClaimInvitePayload extends BaseNotificationPayload {
    readonly type: NotificationType.ALLIANCE_CLAIM_INVITE;
    /** UUID of the alliance lead awaiting confirmation. For traceability. */
    readonly leadId: string;
    /**
     * Human-readable name of the program applied to (e.g. "Partner",
     * "Proveedor"). Resolved by the caller — the recipient should not have to
     * decode a slug to know what they are confirming.
     */
    readonly programLabel: string;
    /**
     * Full confirmation URL, including the single-use claim token.
     * NEVER log or persist this value.
     */
    readonly claimUrl: string;
    /** ISO-8601 timestamp at which the claim link stops working. */
    readonly expiresAt: string;
}

/**
 * Payload for the ALLIANCE_LEAD_DECISION notification (HOS-278 AC-6).
 *
 * Sent when an admin approves or rejects an "aliados" application. One type
 * rather than two: the recipient, the program and the next step all come from
 * the same place, and splitting it would duplicate every field to vary one
 * sentence.
 *
 * `adminNote` is NOT carried. It is the admin's internal note on the
 * disposition — written for colleagues, not for the applicant, and the
 * applicant-facing endpoints strip it for the same reason.
 *
 * @example
 * ```ts
 * const payload: AllianceLeadDecisionPayload = {
 *   type: NotificationType.ALLIANCE_LEAD_DECISION,
 *   recipientEmail: 'juan@example.com',
 *   recipientName: 'Juan Pérez',
 *   userId: null,
 *   leadId: 'lead-uuid',
 *   programLabel: 'Partner',
 *   outcome: 'approved',
 * };
 * ```
 */
export interface AllianceLeadDecisionPayload extends BaseNotificationPayload {
    readonly type: NotificationType.ALLIANCE_LEAD_DECISION;
    /** UUID of the resolved application. For traceability. */
    readonly leadId: string;
    /** Human-readable program name (e.g. "Partner", "Proveedor"). */
    readonly programLabel: string;
    /** Which way the admin resolved it. */
    readonly outcome: 'approved' | 'rejected';
}

/**
 * Payload for the HOST_TRADE_REVOKED notification (HOS-278 R-4).
 *
 * Sent when an admin takes a service provider's directory listing down. Unlike
 * {@link AllianceLeadDecisionPayload}, this one DOES carry the reason: it is
 * not an internal note about the recipient, it is the explanation the
 * recipient is owed, and the revoke endpoint requires it precisely so this
 * email has something to say.
 *
 * @example
 * ```ts
 * const payload: HostTradeRevokedPayload = {
 *   type: NotificationType.HOST_TRADE_REVOKED,
 *   recipientEmail: 'proveedor@example.com',
 *   recipientName: 'Juan Pérez',
 *   userId: 'user-uuid',
 *   listingName: 'Plomería Acme',
 *   reason: 'Dejó de responder a los anfitriones.',
 * };
 * ```
 */
export interface HostTradeRevokedPayload extends BaseNotificationPayload {
    readonly type: NotificationType.HOST_TRADE_REVOKED;
    /** Display name of the listing that was taken down. */
    readonly listingName: string;
    /** Why it was revoked. Shown to the provider verbatim. */
    readonly reason: string;
}

/**
 * Payload for the PARTNER_REVOKED notification (HOS-278 R-4).
 *
 * The partner-program counterpart of {@link HostTradeRevokedPayload}. Separate
 * rather than shared because the two arrangements differ: a provider left a
 * directory, a partner left the alliance surfaces they were paying for.
 */
/**
 * Payload for the HOST_TRADE_USAGE_CONFIRMATION_REQUEST notification.
 *
 * `counterpartName` is whoever the recipient is being asked about — the
 * provider's listing when a provider declared, the host's name when a host
 * did. One field rather than two because the endpoint that sends this is
 * role-blind by design (§6.2): `declaredBy` on the row decides who is who.
 */
export interface HostTradeUsageConfirmationRequestPayload extends BaseNotificationPayload {
    readonly type: NotificationType.HOST_TRADE_USAGE_CONFIRMATION_REQUEST;
    /** The other party in the record. */
    readonly counterpartName: string;
    /** ISO date the work is claimed to have happened. */
    readonly servicedAt: string;
    /** ISO timestamp at which the record expires unanswered. */
    readonly expiresAt: string;
    /** Where the recipient goes to answer. */
    readonly actionUrl: string;
}

/** Payload for the HOST_TRADE_USAGE_CONFIRMATION_REMINDER notification (AC-8). */
export interface HostTradeUsageConfirmationReminderPayload extends BaseNotificationPayload {
    readonly type: NotificationType.HOST_TRADE_USAGE_CONFIRMATION_REMINDER;
    /** The other party in the record. */
    readonly counterpartName: string;
    /** ISO timestamp at which the record expires unanswered. */
    readonly expiresAt: string;
    /** Where the recipient goes to answer. */
    readonly actionUrl: string;
}

/**
 * Payload for the HOST_TRADE_USAGE_CONFIRMED notification.
 *
 * `canReview` is decided by the SENDER, not by the template: only a host may
 * review, and a provider who declared on his own listing must not be invited
 * to a form that would refuse him.
 */
export interface HostTradeUsageConfirmedPayload extends BaseNotificationPayload {
    readonly type: NotificationType.HOST_TRADE_USAGE_CONFIRMED;
    /** The party who confirmed. */
    readonly counterpartName: string;
    /** Whether this recipient may now review the provider. */
    readonly canReview: boolean;
    /** Where the review form lives. Only meaningful when `canReview`. */
    readonly reviewUrl?: string;
}

/** Payload for the HOST_TRADE_USAGE_REJECTED notification (§6.5). */
export interface HostTradeUsageRejectedPayload extends BaseNotificationPayload {
    readonly type: NotificationType.HOST_TRADE_USAGE_REJECTED;
    /** The party who rejected. */
    readonly counterpartName: string;
    /** The optional note they left. */
    readonly note?: string;
}

/**
 * Payload for the HOST_TRADE_REVIEW_RECEIVED notification (§6.3).
 *
 * Deliberately carries no excerpt of the review text: an excerpt in an inbox
 * reads as the whole thing, and the case where that matters is exactly the
 * complaint a provider would answer from a truncated quote.
 */
export interface HostTradeReviewReceivedPayload extends BaseNotificationPayload {
    readonly type: NotificationType.HOST_TRADE_REVIEW_RECEIVED;
    /** The listing that was reviewed. */
    readonly listingName: string;
    /** Overall rating, 1-5. */
    readonly overallRating: number;
    /** Whether the host said the benefit was honoured. */
    readonly respectedBenefit: boolean;
    /** Where the provider reads it and answers. */
    readonly actionUrl: string;
}

/** Payload for the HOST_TRADE_REPLY_MODERATED notification (AC-24). */
export interface HostTradeReplyModeratedPayload extends BaseNotificationPayload {
    readonly type: NotificationType.HOST_TRADE_REPLY_MODERATED;
    /** How the moderator resolved it. */
    readonly outcome: 'approved' | 'rejected';
    /** Why, when it was rejected. The only place the provider ever sees it. */
    readonly reason?: string;
    /** Where the provider sees or rewrites it. */
    readonly actionUrl: string;
}

export interface PartnerRevokedPayload extends BaseNotificationPayload {
    readonly type: NotificationType.PARTNER_REVOKED;
    /** Display name of the partner that was taken down. */
    readonly partnerName: string;
    /** Why it was revoked. Shown to the partner verbatim. */
    readonly reason: string;
}

/**
 * One logged promotion action, as the email renders it (HOS-377).
 *
 * `channelLabel` is a HUMAN LABEL resolved by the caller, not an enum value.
 * This package does not depend on `@repo/schemas` and must not start doing so
 * for a display string — the same reason
 * {@link AccommodationCalendarFeedBrokenPayload} takes `providerLabel` rather
 * than a provider enum.
 */
export interface PartnerMentionEntryPayload {
    /** e.g. "Instagram", "Newsletter". Rendered verbatim. */
    readonly channelLabel: string;
    /**
     * Link to the publication, when the channel produces one.
     *
     * Absent for a WhatsApp broadcast or an "other" channel, which have no
     * public permalink. The template renders those as a plain line rather than
     * a dead link — a link that goes nowhere is worse than no link on an email
     * whose entire promise is that the partner can go and check.
     */
    readonly url?: string | null;
}

/**
 * Payload for the PARTNER_MENTIONS_LOGGED notification (HOS-377 AC-9).
 *
 * Carries the WHOLE submission, because one submission is one email. A payload
 * shaped around a single mention would make the once-per-batch guarantee a
 * caller convention instead of something the type enforces.
 */
export interface PartnerMentionsLoggedPayload extends BaseNotificationPayload {
    readonly type: NotificationType.PARTNER_MENTIONS_LOGGED;
    /** Display name of the partner that was promoted. */
    readonly partnerName: string;
    /** When the promotion happened — already formatted for display. */
    readonly mentionedAtLabel: string;
    /** Every channel in the submission, in canonical order. Never empty. */
    readonly mentions: readonly PartnerMentionEntryPayload[];
}

/** One listing inside an {@link AiQuestionsWeeklyDigestPayload}. */
export interface AiQuestionsDigestListingPayload {
    /** Display name of the listing. */
    readonly listingName: string;
    /** Unanswered questions on this listing during the week (exact). */
    readonly unansweredCount: number;
    /** Up to five of those questions, newest first. */
    readonly questions: readonly string[];
    /** Absolute link to the listing's «Preguntas a la IA» tab. */
    readonly panelUrl: string;
}

/**
 * Payload for the AI_QUESTIONS_WEEKLY_DIGEST notification (HOS-2101).
 *
 * One email per owner per week, covering every listing that had at least one
 * unanswered question. Anonymous like the panel: questions only, never who
 * asked them. The copy is localised inside the template (this package does not
 * use `@repo/i18n`), so the payload carries the locale and the already-built
 * subject.
 */
export interface AiQuestionsWeeklyDigestPayload extends BaseNotificationPayload {
    readonly type: NotificationType.AI_QUESTIONS_WEEKLY_DIGEST;
    /** Recipient locale for the copy. */
    readonly locale: 'es' | 'en' | 'pt';
    /** Localised subject line, built by {@link buildAiQuestionsDigestSubject}. */
    readonly digestSubject: string;
    /** The listings, never empty. */
    readonly listings: readonly AiQuestionsDigestListingPayload[];
    /** Absolute link to the account preferences page (opt-out). */
    readonly preferencesUrl: string;
}

/** One promotion inside a {@link VipPromotionsWeeklyDigestPayload}. */
export interface VipPromotionsDigestItemPayload {
    readonly title: string;
    /** The benefit, already localised. */
    readonly benefit: string;
    readonly placeName: string;
    /** Absolute link to the place's public page. */
    readonly placeUrl: string;
    /** `true` for a «Solo VIP» promotion. */
    readonly vipOnly: boolean;
    /** Localised «desde …» for a future start, else `null`. */
    readonly startsLabel: string | null;
}

/**
 * Payload for the VIP_PROMOTIONS_WEEKLY_DIGEST notification (HOS-2589 §7.7).
 * Localised inside the template; the payload carries the locale and the subject.
 */
export interface VipPromotionsWeeklyDigestPayload extends BaseNotificationPayload {
    readonly type: NotificationType.VIP_PROMOTIONS_WEEKLY_DIGEST;
    readonly locale: 'es' | 'en' | 'pt';
    /** Localised subject, built by `buildVipPromotionsDigestSubject`. */
    readonly digestSubject: string;
    /** Up to ten promotions, never empty. */
    readonly promotions: readonly VipPromotionsDigestItemPayload[];
    /** New promotions of the week beyond the listed ones. */
    readonly moreCount: number;
    /** Absolute link to `/{lang}/promociones/`. */
    readonly promotionsUrl: string;
    /** Absolute link to the account preferences page (opt-out). */
    readonly preferencesUrl: string;
}

/**
 * Payload for the VIP_PROMOTIONS_PAUSED notification (HOS-2589 D-8, AC-36). Names
 * the owner's own promotions only; never tourist data.
 */
export interface VipPromotionsPausedPayload extends BaseNotificationPayload {
    readonly type: NotificationType.VIP_PROMOTIONS_PAUSED;
    readonly locale: 'es' | 'en' | 'pt';
    /** Localised subject, built by `buildVipPromotionsPausedSubject`. */
    readonly pausedSubject: string;
    /** The paused promotions with the link to their own vertical's promotions page, never empty. */
    readonly promotions: readonly { readonly title: string; readonly url: string }[];
    /** Absolute link to the owner's add-ons page, filtered by vertical when only one is involved (HOS-2706). */
    readonly addonsUrl: string;
}

/**
 * Payload of the AI_CHAT_QUOTA_THRESHOLD outbox row (HOS-2674 D-4b). Spanish
 * only: the owner copy of this mail is not localised (owner decision).
 *
 * Carries no tourist data: the owner learns how much of the quota is used,
 * never who used it.
 */
export interface AiChatQuotaThresholdPayload extends BaseNotificationPayload {
    readonly type: NotificationType.AI_CHAT_QUOTA_THRESHOLD;
    /** Literal `VerticalEnum` value of the listing vertical the quota belongs to. */
    readonly vertical: 'accommodation' | 'venue' | 'experience';
    /** Which threshold the count reached. */
    readonly threshold: 80 | 100;
    /** Counted calls in the quota month when the row was enqueued. */
    readonly used: number;
    /** The owner's effective monthly limit when the row was enqueued. */
    readonly limit: number;
    /** ISO instant at which the quota month ends and the count resets. */
    readonly resetsAt: string;
    /** `YYYY-MM-DD` of the first day of the quota month (Argentina). */
    readonly monthLabel: string;
}

/**
 * Payload of the two location-exception decision notifications (HOS-2192):
 * LISTING_LOCATION_EXCEPTION_APPROVED and LISTING_LOCATION_EXCEPTION_REJECTED.
 *
 * The copy is localised inside the template (this package does not use
 * `@repo/i18n`), so the payload carries the locale and the already-built subject.
 * It names the listing and, on a rejection, the admin's reason. It never carries
 * the address or another listing.
 */
export interface ListingLocationExceptionDecisionPayload extends BaseNotificationPayload {
    readonly type:
        | NotificationType.LISTING_LOCATION_EXCEPTION_APPROVED
        | NotificationType.LISTING_LOCATION_EXCEPTION_REJECTED;
    /** Recipient locale for the copy. */
    readonly locale: 'es' | 'en' | 'pt';
    /** Localised subject line, built by `buildListingLocationExceptionSubject`. */
    readonly decisionSubject: string;
    /** Name of the listing the request was about. */
    readonly listingName: string;
    /** The admin's reason, set on a rejection. */
    readonly decisionReason?: string;
    /** Absolute link to the listing's location editor. */
    readonly editorUrl: string;
}

/** Payload of the departure reservation notices (HOS-1040). Never carries phone or email. */
export interface ExperienceReservationNoticePayload extends BaseNotificationPayload {
    readonly type:
        | NotificationType.EXPERIENCE_RESERVATION_REQUESTED
        | NotificationType.EXPERIENCE_RESERVATION_NEW
        | NotificationType.EXPERIENCE_RESERVATION_CONFIRMED
        | NotificationType.EXPERIENCE_RESERVATION_REJECTED
        | NotificationType.EXPERIENCE_RESERVATION_EXPIRED
        | NotificationType.EXPERIENCE_RESERVATION_CANCELLED_BY_OWNER
        | NotificationType.EXPERIENCE_RESERVATION_CANCELLED_BY_GUEST
        | NotificationType.EXPERIENCE_RESERVATION_RESCHEDULED
        | NotificationType.EXPERIENCE_RESERVATION_CANCELLED_BY_STAFF
        | NotificationType.EXPERIENCE_RESERVATION_CANCELLED_BY_STAFF_OWNER;
    readonly locale: 'es' | 'en' | 'pt';
    readonly noticeSubject: string;
    readonly experienceName: string;
    /** Departure day and time, already formatted in Argentina time. */
    readonly departureDate: string;
    readonly departureTime: string;
    readonly partySize: number;
    readonly guestName?: string;
    readonly shortCode?: string;
    readonly guideName?: string;
    readonly expiresAt?: string;
    readonly decisionNote?: string;
    readonly actionUrl: string;
}

/**
 * Payload of the seven VENUE_RESERVATION_* notifications (HOS-2275).
 *
 * One shape for all seven: they say the same thing about the same reservation
 * to one of its two parties. The copy is localised inside the template (this
 * package does not use `@repo/i18n`), so the payload carries the recipient's
 * locale and the already-built subject.
 *
 * It never carries the guest's phone or email: the owner emails name the guest
 * (`guestName`) and nothing else about them.
 */
export interface VenueReservationNoticePayload extends BaseNotificationPayload {
    readonly type:
        | NotificationType.VENUE_RESERVATION_REQUESTED
        | NotificationType.VENUE_RESERVATION_NEW
        | NotificationType.VENUE_RESERVATION_ACCEPTED
        | NotificationType.VENUE_RESERVATION_REJECTED
        | NotificationType.VENUE_RESERVATION_EXPIRED
        | NotificationType.VENUE_RESERVATION_CANCELLED_BY_VENUE
        | NotificationType.VENUE_RESERVATION_CANCELLED_BY_GUEST;
    /** Recipient locale for the copy. */
    readonly locale: 'es' | 'en' | 'pt';
    /** Localised subject line, built by `buildVenueReservationNoticeSubject`. */
    readonly noticeSubject: string;
    /** Name of the venue. */
    readonly venueName: string;
    /** Service date, `YYYY-MM-DD`. */
    readonly reservationDate: string;
    /** Requested arrival time, `HH:MM`. */
    readonly reservationTime: string;
    /** People in the party. */
    readonly partySize: number;
    /** `TABLE` or `VIP`. */
    readonly reservationKind: 'TABLE' | 'VIP';
    /** The guest's name. Set on the emails addressed to the venue owner. */
    readonly guestName?: string;
    /** Short code the guest shows at the door. Set on the acceptance. */
    readonly shortCode?: string;
    /** The venue's reason (rejection, cancellation by the venue). Free text, not translated. */
    readonly decisionNote?: string;
    /** Absolute link: the guest's reservations, or the venue's panel. */
    readonly actionUrl: string;
}

/**
 * Payload of the three VENUE_GROUP_* notifications (HOS-2277).
 *
 * `groupName`, `venueName` and `memberName` are user-supplied text: the template
 * renders them as text (React escapes them) and they must never be injected as
 * HTML. The payload never carries an email, a phone or a pass code.
 */
export interface VenueGroupNoticePayload extends BaseNotificationPayload {
    readonly type:
        | NotificationType.VENUE_GROUP_JOINED
        | NotificationType.VENUE_GROUP_MEMBER_CONFIRMED
        | NotificationType.VENUE_GROUP_CANCELLED;
    /** Recipient locale for the copy. */
    readonly locale: 'es' | 'en' | 'pt';
    /** Localised subject line, built by `buildVenueGroupNoticeSubject`. */
    readonly noticeSubject: string;
    /** Name of the group (user content). */
    readonly groupName: string;
    /** Name of the venue. */
    readonly venueName: string;
    /** Service date, `YYYY-MM-DD`. */
    readonly serviceDate: string;
    /** Arrival time, `HH:MM`. */
    readonly arrivalTime: string;
    /** Display name of the member who joined. Set on VENUE_GROUP_JOINED. */
    readonly memberName?: string;
    /** Who cancelled. Set on VENUE_GROUP_CANCELLED. */
    readonly cancelledBy?: 'VENUE' | 'ORGANIZER';
    /** Absolute link: the user's reservations page. */
    readonly actionUrl: string;
}

/**
 * Payload of the LISTING_REVIEW_RECEIVED notification (HOS-3050).
 *
 * Localised inside the template (this package does not use `@repo/i18n`), so the
 * payload carries the locale and the already-built subject. It carries the rating
 * and never the review text.
 */
export interface ListingReviewReceivedPayload extends BaseNotificationPayload {
    readonly type: NotificationType.LISTING_REVIEW_RECEIVED;
    /** Recipient locale for the copy. */
    readonly locale: 'es' | 'en' | 'pt';
    /** Localised subject line, built by `buildListingReviewReceivedSubject`. */
    readonly reviewSubject: string;
    /** Name of the venue or experience that was reviewed. */
    readonly listingName: string;
    /** The review's average rating, 0-5. */
    readonly averageRating: number;
    /** Absolute link to the listing's received-reviews panel. */
    readonly panelUrl: string;
}

/**
 * Payload for the ACCOMMODATION_CALENDAR_FEED_BROKEN notification
 * (HOS-162 Phase 3, spec §14.4).
 *
 * Sent to the host who connected an external iCal feed when a sync run
 * determines the feed is broken/unreadable. Carries only display-friendly
 * data (no raw fetch/parse error detail — that stays in the connection's
 * `lastErrorMessage` column and operational logs, not the host's inbox).
 *
 * @example
 * ```ts
 * const payload: AccommodationCalendarFeedBrokenPayload = {
 *   type: NotificationType.ACCOMMODATION_CALENDAR_FEED_BROKEN,
 *   recipientEmail: 'host@example.com',
 *   recipientName: 'Juan',
 *   userId: 'host-uuid',
 *   accommodationName: 'Cabañas del Río',
 *   providerLabel: 'Airbnb',
 *   reconnectUrl: 'https://hospeda.com.ar/es/mi-cuenta/propiedades/acc-uuid/editar',
 * };
 * ```
 */
export interface AccommodationCalendarFeedBrokenPayload extends BaseNotificationPayload {
    readonly type: NotificationType.ACCOMMODATION_CALENDAR_FEED_BROKEN;
    /** Human-readable name of the accommodation whose feed broke. */
    readonly accommodationName: string;
    /** Name of the unit whose calendar broke. Absent for a common listing (HOS-4102). */
    readonly unitName?: string;
    /** Human-readable label of the external provider (e.g. "Airbnb", "Booking.com"). */
    readonly providerLabel: string;
    /**
     * Full URL to the accommodation's calendar-sync panel in the host editor,
     * where the host can paste a corrected feed URL to reconnect.
     */
    readonly reconnectUrl: string;
}

/**
 * Payload for the plan price-INCREASE advance notice (HOS-176 Increment A).
 *
 * Sent to each affected subscriber when a plan price increase enters its notice
 * phase, before the higher amount is applied to their MercadoPago preapproval.
 * Legally mandated advance notice (Disposición 954/2025): the body must state
 * the old price, the new price, the effective date, and that the subscriber may
 * cancel before then.
 *
 * @example
 * ```ts
 * const payload: PlanPriceChangeNoticePayload = {
 *   type: NotificationType.PLAN_PRICE_CHANGE_NOTICE,
 *   recipientEmail: 'owner@example.com',
 *   recipientName: 'Juan',
 *   userId: 'user-uuid',
 *   customerId: 'cus-uuid',
 *   planName: 'Plan Standard',
 *   oldPriceArs: 1000000,
 *   newPriceArs: 1200000,
 *   effectiveDate: '2026-08-06T00:00:00.000Z',
 *   billingInterval: 'month',
 * };
 * ```
 */
export interface PlanPriceChangeNoticePayload extends BaseNotificationPayload {
    readonly type: NotificationType.PLAN_PRICE_CHANGE_NOTICE;
    /** Human-readable plan name shown in the email body. */
    readonly planName: string;
    /** Current (old) recurring price in integer centavos (formatted at render). */
    readonly oldPriceArs: number;
    /** New (higher) recurring price in integer centavos (formatted at render). */
    readonly newPriceArs: number;
    /**
     * ISO 8601 date-time string for when the new price takes effect (end of the
     * legal grace window). Formatted to a locale date at render time.
     */
    readonly effectiveDate: string;
    /** Which price interval is changing: `month` | `year`. */
    readonly billingInterval: string;
}

/** Union of all notification payloads */
/**
 * Payload for the ADMIN_LEAD_RECEIVED notification (H-62 / H-148).
 *
 * Carries what an operator needs to act WITHOUT opening the admin: who wrote,
 * what they want and how to reach them. The point of the alert is that the
 * lead stops depending on somebody remembering to go and look, so an email
 * that only says "there is a new lead" would rebuild the same dependency.
 *
 * `message` is the applicant's own words, verbatim and untruncated. The four
 * "aliados" forms fold their per-kind answers into it, so cutting it short
 * would drop the only place a `service_provider` states its benefit.
 *
 * @example
 * ```ts
 * const payload: AdminLeadReceivedPayload = {
 *   type: NotificationType.ADMIN_LEAD_RECEIVED,
 *   recipientEmail: 'ops@hospeda.com.ar',
 *   recipientName: 'Equipo Hospeda',
 *   userId: null,
 *   leadId: 'lead-uuid',
 *   funnelLabel: 'Aliados',
 *   programLabel: 'Proveedor',
 *   contactName: 'Juan Pérez',
 *   contactEmail: 'juan@example.com',
 *   adminUrl: 'https://admin.hospeda.com.ar/clientes/aliados/contactos',
 * };
 * ```
 */
export interface AdminLeadReceivedPayload extends BaseNotificationPayload {
    readonly type: NotificationType.ADMIN_LEAD_RECEIVED;
    /** UUID of the lead row, so the alert can be traced to the record. */
    readonly leadId: string;
    /** Which funnel it came through — "Comercios" or "Aliados". */
    readonly funnelLabel: string;
    /**
     * The concrete program or domain applied for (e.g. "Proveedor",
     * "Comer y salir"). A human label resolved by the caller, never a slug: this
     * package does not depend on `@repo/schemas` and must not start doing so
     * for a display string.
     */
    readonly programLabel: string;
    /** Who applied. */
    readonly contactName: string;
    /** Their email, so ops can reply without opening the admin. */
    readonly contactEmail: string;
    /** Their phone, when the form collected one. */
    readonly contactPhone?: string;
    /** The business name, when the funnel asks for one. */
    readonly businessName?: string;
    /** The applicant's message, verbatim. */
    readonly message?: string;
    /** Deep link to the admin queue where the lead is resolved. */
    readonly adminUrl: string;
    /** When it arrived — already formatted for display. */
    readonly submittedAtLabel: string;
}

/**
 * Payload of WHATSAPP_LINK_REVOKED_BY_REVIEW (HOS-2939 D-2): the account whose
 * WhatsApp assistant link an admin revoked. It names nothing about the request
 * or the requester; only where to look and where to write.
 */
export interface WhatsappLinkRevokedByReviewPayload extends BaseNotificationPayload {
    readonly type: NotificationType.WHATSAPP_LINK_REVOKED_BY_REVIEW;
    /** Absolute link to the assistant panel page (to link again). */
    readonly panelUrl: string;
    /** Absolute link to the contact page. */
    readonly contactUrl: string;
}

/**
 * Payload of WHATSAPP_LINK_REVIEW_APPROVED and WHATSAPP_LINK_REVIEW_REJECTED
 * (HOS-2939 D-5): the requester's account. Never carries the admin's reason
 * nor anything about the account that held the number.
 */
export interface WhatsappLinkReviewResolvedPayload extends BaseNotificationPayload {
    readonly type:
        | NotificationType.WHATSAPP_LINK_REVIEW_APPROVED
        | NotificationType.WHATSAPP_LINK_REVIEW_REJECTED;
    /** Absolute link to the assistant panel page. */
    readonly panelUrl: string;
    /** Absolute link to the contact page. */
    readonly contactUrl: string;
}

export type NotificationPayload =
    | AdminLeadReceivedPayload
    | PurchaseConfirmationPayload
    | PaymentNotificationPayload
    | SubscriptionEventPayload
    | SubscriptionLifecyclePayload
    | CourtesyPayload
    | CompGrantedPayload
    | TrialEventPayload
    | TrialSeriesPayload
    | AdminNotificationPayload
    | FeedbackReportPayload
    | ContactSubmissionPayload
    | PlanDowngradeLimitWarningPayload
    | PaymentRetryWarningPayload
    | AiCostThresholdAlertPayload
    | WhatsAppSpendAlertPayload
    | AllianceClaimInvitePayload
    | AllianceLeadDecisionPayload
    | HostTradeRevokedPayload
    | HostTradeUsageConfirmationRequestPayload
    | HostTradeUsageConfirmationReminderPayload
    | HostTradeUsageConfirmedPayload
    | HostTradeUsageRejectedPayload
    | HostTradeReviewReceivedPayload
    | HostTradeReplyModeratedPayload
    | PartnerRevokedPayload
    | PartnerMentionsLoggedPayload
    | AccommodationCalendarFeedBrokenPayload
    | PlanPriceChangeNoticePayload
    | AiQuestionsWeeklyDigestPayload
    | ListingLocationExceptionDecisionPayload
    | VipPromotionsWeeklyDigestPayload
    | VipPromotionsPausedPayload
    | AiChatQuotaThresholdPayload
    | WhatsappLinkRevokedByReviewPayload
    | WhatsappLinkReviewResolvedPayload
    | ListingReviewReceivedPayload
    | VenueReservationNoticePayload
    | ExperienceReservationNoticePayload
    | VenueGroupNoticePayload;
