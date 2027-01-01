/**
 * @file ContactHost.client.tsx
 * @description React island for contacting the accommodation host.
 * Renders in three modes based on auth state and existing conversation:
 *   - Mode A: Anonymous visitor — full form (name, email, phone, message)
 *   - Mode B: Authenticated user without existing conversation — message-only form
 *   - Mode C: Authenticated user with existing conversation — link to existing thread
 *
 * Only renders when `!accommodation.deletedAt`. It is mounted only on the public
 * detail page, which exists only for a `PUBLISHED` listing (HOS-1641: the public
 * read answers nothing else), so it has no publication state to re-check.
 */

import { AnalyticsEvents } from '@repo/analytics';
import type { CreateConversationAnon, RequestedUnitInput } from '@repo/schemas';
import {
    CONVERSATION_LISTING_KEYS,
    type ConversationVertical,
    CreateConversationAnonObjectSchema
} from '@repo/schemas';
import { useContext, useId, useState } from 'react';
import { Spinner } from '@/components/shared/feedback/Spinner';
import { FieldError, fieldErrorId } from '@/components/ui/FieldError';
import { useAccountPermissions } from '@/hooks/use-account-permissions';
import { WebEvents } from '@/lib/analytics/events';
import { UMAMI_BLOCK_PROPS } from '@/lib/analytics/recording-block';
import { trackEvent } from '@/lib/analytics/umami-client';
import type { ApiErrorShape } from '@/lib/api-errors';
import { translateApiError } from '@/lib/api-errors';
import { useZodForm } from '@/lib/forms/use-zod-form';
import type { SupportedLocale } from '@/lib/i18n';
import { createTranslations } from '@/lib/i18n';
import type { ContactOrigin } from '@/lib/listing-contact/listing-contact-events';
import { buildUrl } from '@/lib/urls';
import { useAccommodationConversation } from '@/store/accommodation-conversation-store';
import styles from './ContactHost.module.css';
import { ContactMessageAddition, joinMessageAddition } from './ContactMessageAddition';
import {
    ContactPanelDraftContext,
    emptyContactDraft,
    useContactSubmission
} from './contact-panel-draft';

/**
 * Resolve the API base URL for client-side fetches. Astro injects
 * `PUBLIC_*` env vars into the client bundle. When unset (build-time
 * misconfiguration), the empty string makes fetches resolve relative to the
 * current origin — which is wrong, so we fail loudly via console for diagnosis.
 */
const API_BASE = (import.meta.env.PUBLIC_API_URL ?? '').replace(/\/$/, '');

/** Accommodation data required by the island */
interface ContactHostAccommodation {
    readonly id: string;
    readonly deletedAt: string | null | undefined;
    /** Accommodation type (HOTEL, CABIN, …) — enriches booking analytics. */
    readonly type: string;
    /** Destination id the accommodation belongs to. */
    readonly destinationId: string;
    /** Destination display name (denormalized for readable breakdowns). */
    readonly destinationName: string;
    /** Nightly base price in the smallest currency unit, or null when unpriced. */
    readonly price: number | null;
    /** ISO currency code for `price`, or null when unpriced. */
    readonly currency: string | null;
    /** Owner (host) id — a booking-event dimension. */
    readonly ownerId: string;
}

/** Authenticated user data (optional — absent when anonymous) */
interface ContactHostUser {
    readonly id: string;
    readonly name?: string | null;
    readonly email?: string | null;
}

/** Optional booking fields a visitor attached to the inquiry (HOS-2534). */
export interface ContactHostInquiry {
    readonly checkIn?: string;
    readonly checkOut?: string;
    readonly guests?: number;
    /** Units of a complex or hotel (HOS-55). */
    readonly requestedUnits?: readonly RequestedUnitInput[];
}

interface ContactHostProps {
    readonly accommodation: ContactHostAccommodation;
    readonly vertical?: ConversationVertical;
    readonly locale: SupportedLocale;
    /**
     * Optional pre-filled text for the message textarea. Used when the visitor
     * arrived from the hero search with dates/guests selected, so the message
     * starts with that context already typed.
     * Ignored in Mode C (existing conversation), since no form is rendered.
     */
    readonly initialMessage?: string;
    /** Panel coordination: block the generated draft while its booking fields are invalid.
     * Defaults to no extra submission block. */
    readonly initialMessageInvalid?: boolean;
    /**
     * Panel coordination (HOS-2534): the booking fields the visitor filled in,
     * sent to the API as columns alongside the message. The caller passes it
     * only while those fields are valid; omitted fields are not sent.
     */
    readonly inquiry?: ContactHostInquiry;
    /** Panel coordination: notify on the visitor's first message edit. Defaults to no notification. */
    readonly onMessageEdited?: () => void;
    /** Panel coordination (HOS-55): a requested unit is no longer part of the listing. */
    readonly onUnitsUnavailable?: () => void;
    /** Show the form although a conversation exists: the message joins it. Defaults to the link. */
    readonly allowFollowUp?: boolean;
    /** Shown under the message and added to its end; `null` when there is nothing to add yet. */
    readonly messageAddition?: string | null;
    readonly sourcePage?: string;
    readonly origin?: ContactOrigin;
}

const MAX_MESSAGE_LENGTH = 5000;
const CONTACT_ENTITY_TYPES = {
    accommodation: 'ACCOMMODATION',
    venue: 'VENUE',
    experience: 'EXPERIENCE'
} as const satisfies Record<ConversationVertical, string>;

/**
 * Client-validated subset of `CreateConversationAnonSchema` — the user-facing
 * fields only. `accommodationId` is deliberately excluded: it is never
 * user-editable (the component always supplies it from `accommodation.id`,
 * a real UUID in production), so validating it client-side adds no safety
 * and only couples this form to callers constructing a real UUID even in
 * tests. `locale` is also excluded (never surfaced as a field). The full
 * `accommodationId` is added back onto the payload after validation succeeds.
 */
const ContactHostAnonFieldsSchema = CreateConversationAnonObjectSchema.omit({
    accommodationId: true,
    venueId: true,
    experienceId: true,
    locale: true,
    checkIn: true,
    checkOut: true,
    guests: true,
    requestedUnits: true
});

/**
 * Resolve the correct error banner text for a failed `initiate` request
 * (either the anonymous or authenticated route), instead of blindly showing
 * "conversation not found" for every non-ok response.
 *
 * Mirrors the reason/status priority `ConversationReply.client.tsx` already
 * uses: a known machine-readable `reason` wins, then HTTP status, then a
 * generic "message send failed" fallback (bug fix — HOS-190 slice 3: three
 * separate catch-alls in this file used to show
 * `conversations.errors.conversationNotFound` for ANY failure, including a
 * plain 400 validation error or a network failure, which is actively
 * misleading — e.g. an invalid email showed "conversation not found").
 *
 * @param params.reason - Machine-readable error reason from the API body, if any.
 * @param params.status - HTTP status code, when a response was actually received.
 * @param params.t - Translation function.
 */
function resolveInitiateFailureMessage({
    error,
    status,
    t
}: {
    readonly error?: ApiErrorShape | null;
    readonly status?: number;
    readonly t: (key: string, fallback?: string, params?: Record<string, unknown>) => string;
}): string {
    switch (error?.reason) {
        case 'ACCOMMODATION_DELETED':
            return t('conversations.errors.accommodationDeleted');
        case 'CONVERSATION_BLOCKED':
            return t('conversations.errors.conversationBlocked');
        case 'MESSAGE_CONTENT_BLOCKED':
            return t('conversations.errors.messageContentBlocked');
        case 'CONVERSATION_DUPLICATE':
            return t('conversations.errors.conversationDuplicate');
        default:
            break;
    }
    if (status === 404) {
        return t('conversations.errors.conversationNotFound');
    }
    // Surface the REAL API error (reason → code → status → message priority)
    // instead of a blanket "message send failed" — this reads `error.message`
    // when the API supplied one (e.g. a 400 validation error), so an accurate
    // message reaches the user rather than a generic catch-all (HOS-190).
    return translateApiError({
        error: error ?? null,
        t,
        fallback: t('conversations.errors.messageSendFailed')
    });
}

/**
 * ContactHost island — renders a contact form or link depending on auth state.
 */
export function ContactHost({
    accommodation,
    vertical = 'accommodation',
    locale,
    initialMessage,
    initialMessageInvalid,
    inquiry,
    onMessageEdited,
    onUnitsUnavailable,
    allowFollowUp = false,
    messageAddition,
    sourcePage = 'accommodation_detail',
    origin
}: ContactHostProps) {
    const { t } = createTranslations(locale);

    // Session resolved client-side (HOS-369 WB0-4). Until it resolves the form
    // renders in its anonymous mode — name and e-mail fields visible — and the
    // fields collapse once a session is confirmed. Hooks must run before the
    // early return below, so this call stays above it.
    const { user } = useAccountPermissions();

    // Existing-conversation lookup, also client-side since WB0-7. Shares one
    // request with ReviewSidebarCard (see the store's JSDoc). Until it settles
    // — and whenever it fails — `conversationId` is null and the form is
    // rendered instead of the "view thread" link. That degradation is safe: the
    // protected `initiate` route is idempotent, so a send from this state
    // returns the existing conversation rather than creating a second one.
    const { conversationId: existingConversationId } = useAccommodationConversation({
        accommodationId: accommodation.id,
        enabled: vertical === 'accommodation'
    });

    // Only render for non-deleted accommodations (the page itself is PUBLISHED-only)
    if (accommodation.deletedAt) {
        return null;
    }

    // --- Mode C: authenticated user with an existing conversation ---
    if (user && existingConversationId && !allowFollowUp) {
        const threadUrl = buildUrl({
            locale,
            path: `mi-cuenta/consultas/${existingConversationId}`
        });
        return (
            <div
                className={styles.root}
                {...UMAMI_BLOCK_PROPS}
            >
                <a
                    href={threadUrl}
                    className={styles.viewExistingLink}
                >
                    {t('conversations.form.viewExisting')}
                </a>
            </div>
        );
    }

    // --- Mode A or Mode B: show the contact form ---
    return (
        <ContactForm
            accommodation={accommodation}
            vertical={vertical}
            currentUser={user}
            locale={locale}
            t={t}
            initialMessage={initialMessage}
            initialMessageInvalid={initialMessageInvalid}
            inquiry={inquiry}
            onMessageEdited={onMessageEdited}
            onUnitsUnavailable={onUnitsUnavailable}
            messageAddition={messageAddition}
            sourcePage={sourcePage}
            origin={origin}
        />
    );
}

// ---------------------------------------------------------------------------
// Internal form component
// ---------------------------------------------------------------------------

interface ContactFormProps extends ContactHostProps {
    readonly currentUser: ContactHostUser | null;
    readonly t: (key: string, fallback?: string, params?: Record<string, unknown>) => string;
    readonly sourcePage: string;
}

function ContactForm({
    accommodation,
    vertical = 'accommodation',
    currentUser,
    locale,
    t,
    initialMessage,
    initialMessageInvalid,
    inquiry,
    onMessageEdited,
    onUnitsUnavailable,
    messageAddition,
    sourcePage,
    origin
}: ContactFormProps) {
    const isAuthenticated = Boolean(currentUser);

    const panelDraft = useContext(ContactPanelDraftContext);
    const [localDraft, setLocalDraft] = useState(emptyContactDraft);
    const { name, email, phone, editedMessage } = panelDraft?.draft ?? localDraft;
    const setDraft = panelDraft?.setDraft ?? setLocalDraft;
    const message = editedMessage ?? initialMessage ?? '';
    const sentMessage = joinMessageAddition({ message, addition: messageAddition });
    const formId = useId();
    const nameId = `${formId}-name`;
    const emailId = `${formId}-email`;
    const phoneId = `${formId}-phone`;
    const messageId = `${formId}-message`;
    const scopedErrorId = (field: string) => `${formId}-${fieldErrorId(field)}`;
    const localSubmission = useContactSubmission();
    const { submitState, setSubmitState, retryCountdown } =
        panelDraft?.submission ?? localSubmission;
    const [requestAccessSent, setRequestAccessSent] = useState(false);
    // The missing-fields notice stays hidden until a submit is attempted.
    const [sendAttempted, setSendAttempted] = useState(false);
    const [requestAccessLoading, setRequestAccessLoading] = useState(false);

    // Client-side validation for the anonymous (Mode A) fields — guestName,
    // guestEmail (format, not just non-empty), guestPhone, message — against
    // the same schema the API validates the request body with.
    const { fieldErrors, validate, clearError } = useZodForm({
        schema: ContactHostAnonFieldsSchema,
        t
    });

    const showCounter = sentMessage.length >= MAX_MESSAGE_LENGTH * 0.9;
    const isOverLimit = sentMessage.length > MAX_MESSAGE_LENGTH;
    const missing = [
        !isAuthenticated && !name.trim()
            ? { id: nameId, label: t('conversations.form.name') }
            : null,
        !isAuthenticated && !email.trim()
            ? { id: emailId, label: t('conversations.form.email') }
            : null,
        message.trim() ? null : { id: messageId, label: t('conversations.form.message') }
    ].filter((field): field is { id: string; label: string } => field !== null);
    const missingFields = missing.map((field) => field.label);
    const showMissingFields = sendAttempted && missingFields.length > 0;
    const missingFieldsId = `${formId}-missing`;
    // Signed-in visitors get no per-field errors, so the notice marks the message itself.
    const messageMissing = sendAttempted && !message.trim();
    const isSubmitDisabled =
        (initialMessageInvalid && editedMessage === undefined) ||
        isOverLimit ||
        submitState.phase === 'submitting' ||
        submitState.phase === 'rateLimit';

    /** The panel explains it next to the units; the form keeps everything that was written. */
    function reportUnitsUnavailable(error: ApiErrorShape | undefined): boolean {
        if (error?.code !== 'UNIT_GROUP_NOT_IN_LISTING' || !onUnitsUnavailable) return false;
        setSubmitState({ phase: 'idle' });
        onUnitsUnavailable();
        return true;
    }

    async function handleSubmit(e: React.FormEvent<HTMLFormElement>) {
        e.preventDefault();
        if (isSubmitDisabled) return;

        const firstMissing = missing[0];
        if (firstMissing) {
            setSendAttempted(true);
            // Anonymous visitors also get the per-field errors.
            if (!isAuthenticated) {
                validate({
                    guestName: name.trim(),
                    guestEmail: email.trim(),
                    guestPhone: phone.trim() || undefined,
                    message: message.trim()
                });
            }
            document.getElementById(firstMissing.id)?.focus();
            return;
        }
        setSendAttempted(false);

        // HOS-816/HOS-837: retire the previous attempt's verdict as this one
        // STARTS. This form carries its banner in a state machine rather than a
        // `formError` string, and the reset used to happen implicitly at
        // `setSubmitState({ phase: 'submitting' })` below — AFTER the anonymous
        // validation gate. So a second submit that failed client-side
        // validation returned at that gate with the previous attempt's `error`
        // (or `duplicate`) banner still on screen, next to the freshly marked
        // fields, reading as if the server had just rejected the form again.
        //
        // Safe to run unconditionally here: `isSubmitDisabled` already returned
        // above for `submitting` and `rateLimit` (so the countdown this would
        // otherwise cancel is unreachable). After success, only a newer panel draft
        // can be submitted without dismissing the confirmation first.
        setSubmitState({ phase: 'idle' });

        // Only the fields the visitor actually filled; the message text still carries
        // them too, so the inquiry reads complete even without the columns.
        const inquiryFields: Omit<ContactHostInquiry, 'requestedUnits'> = {
            ...(inquiry?.checkIn ? { checkIn: inquiry.checkIn } : {}),
            ...(inquiry?.checkOut ? { checkOut: inquiry.checkOut } : {}),
            ...(inquiry?.guests === undefined ? {} : { guests: inquiry.guests })
        };
        const unitFields: Pick<CreateConversationAnon, 'requestedUnits'> = inquiry?.requestedUnits
            ? { requestedUnits: [...inquiry.requestedUnits] }
            : {};

        // Mode A (anonymous): validate against the same schema the API
        // validates the request body with — catches an invalid email format,
        // an over-limit name/phone, etc. BEFORE hitting the network, and
        // surfaces per-field errors instead of a generic banner.
        let anonPayload: CreateConversationAnon | undefined;
        if (!isAuthenticated) {
            const parsed = validate({
                guestName: name.trim(),
                guestEmail: email.trim(),
                guestPhone: phone.trim() || undefined,
                message: sentMessage.trim()
            });
            if (!parsed.success) return;
            anonPayload = {
                [CONVERSATION_LISTING_KEYS[vertical]]: accommodation.id,
                ...parsed.data,
                ...inquiryFields,
                ...unitFields
            };
        }

        const resetSubmittedDraft = panelDraft?.captureDraftReset();
        setSubmitState({ phase: 'submitting' });
        // Both endpoints and all verticals share the inquiry funnel.
        const bookingProps = {
            listing_id: accommodation.id,
            vertical,
            entity_id: accommodation.id,
            entity_type: CONTACT_ENTITY_TYPES[vertical],
            destination_id: accommodation.destinationId || undefined,
            owner_id: accommodation.ownerId || undefined,
            contact_method: 'platform_message' as const,
            is_authenticated: isAuthenticated,
            locale,
            source_page: sourcePage,
            ...(origin ? { origin } : {})
        };
        trackEvent(WebEvents.BookingInitiated, bookingProps);

        try {
            if (isAuthenticated) {
                // Mode B: protected endpoint
                const res = await fetch(`${API_BASE}/api/v1/protected/conversations/initiate`, {
                    method: 'POST',
                    headers: { 'Content-Type': 'application/json' },
                    credentials: 'include',
                    body: JSON.stringify({
                        [CONVERSATION_LISTING_KEYS[vertical]]: accommodation.id,
                        message: sentMessage.trim(),
                        ...inquiryFields,
                        ...unitFields
                    })
                });

                if (res.status === 429) {
                    const retryAfter = Number(res.headers.get('Retry-After') ?? '60');
                    trackEvent(WebEvents.ConversationRateLimited, {
                        ...bookingProps,
                        failure_reason: `rate_limited:${retryAfter}`
                    });
                    setSubmitState({ phase: 'rateLimit', retryAfter });
                    return;
                }

                const body = (await res.json()) as {
                    data?: { conversationId?: string };
                    error?: ApiErrorShape;
                };

                if (!res.ok) {
                    trackEvent(AnalyticsEvents.contactOwnerFailed, {
                        ...bookingProps,
                        failure_reason: `http_${res.status}`
                    });
                    if (reportUnitsUnavailable(body.error)) return;
                    setSubmitState({
                        phase: 'error',
                        message: resolveInitiateFailureMessage({
                            error: body.error,
                            status: res.status,
                            t
                        })
                    });
                    return;
                }

                const conversationId = body.data?.conversationId;
                if (conversationId) {
                    trackEvent(WebEvents.BookingRequestSent, {
                        ...bookingProps,
                        conversation_flow: 'authenticated'
                    });
                    resetSubmittedDraft?.();
                    window.location.href = buildUrl({
                        locale,
                        path: `mi-cuenta/consultas/${conversationId}`
                    });
                } else {
                    trackEvent(AnalyticsEvents.contactOwnerFailed, {
                        ...bookingProps,
                        failure_reason: 'missing_conversation_id'
                    });
                    setSubmitState({
                        phase: 'error',
                        message: t('conversations.errors.messageSendFailed')
                    });
                }
            } else {
                // Mode A: public endpoint. `anonPayload` was already validated
                // (and set) above, against the same schema the API validates
                // the body with.
                const res = await fetch(`${API_BASE}/api/v1/public/conversations/initiate`, {
                    method: 'POST',
                    headers: { 'Content-Type': 'application/json' },
                    body: JSON.stringify(anonPayload)
                });

                if (res.status === 429) {
                    const retryAfter = Number(res.headers.get('Retry-After') ?? '60');
                    trackEvent(WebEvents.ConversationRateLimited, {
                        ...bookingProps,
                        failure_reason: `rate_limited:${retryAfter}`
                    });
                    setSubmitState({ phase: 'rateLimit', retryAfter });
                    return;
                }

                const body = (await res.json()) as {
                    data?: { status?: string };
                    error?: ApiErrorShape;
                };

                if (res.status === 409 && body.error?.reason === 'CONVERSATION_DUPLICATE') {
                    trackEvent(WebEvents.ConversationDuplicate, {
                        ...bookingProps,
                        failure_reason: 'conversation_duplicate'
                    });
                    setSubmitState({ phase: 'duplicate' });
                    return;
                }

                if (res.status === 422) {
                    trackEvent(AnalyticsEvents.contactOwnerFailed, {
                        ...bookingProps,
                        failure_reason: 'http_422'
                    });
                    if (reportUnitsUnavailable(body.error)) return;
                    setSubmitState({
                        phase: 'fieldError',
                        field: 'message',
                        message: t('conversations.errors.messageContentBlocked')
                    });
                    return;
                }

                if (!res.ok) {
                    trackEvent(AnalyticsEvents.contactOwnerFailed, {
                        ...bookingProps,
                        failure_reason: `http_${res.status}`
                    });
                    setSubmitState({
                        phase: 'error',
                        message: resolveInitiateFailureMessage({
                            error: body.error,
                            status: res.status,
                            t
                        })
                    });
                    return;
                }

                trackEvent(WebEvents.BookingRequestSent, {
                    ...bookingProps,
                    conversation_flow: 'anonymous'
                });
                setSubmitState({
                    phase: 'success',
                    message: t('conversations.notifications.verificationSent'),
                    keepForm: resetSubmittedDraft?.() === false
                });
            }
        } catch {
            trackEvent(AnalyticsEvents.contactOwnerFailed, {
                ...bookingProps,
                failure_reason: 'request_error'
            });
            // Network failure, no response — never "conversation not found"
            // (there was no response to say anything was or wasn't found).
            setSubmitState({
                phase: 'error',
                message: t('conversations.errors.messageSendFailed')
            });
        }
    }

    async function handleRequestAccess() {
        const addr = isAuthenticated ? (currentUser?.email ?? email) : email;
        if (!addr || requestAccessLoading) return;

        setRequestAccessLoading(true);
        try {
            await fetch(`${API_BASE}/api/v1/public/conversations/request-access`, {
                method: 'POST',
                headers: { 'Content-Type': 'application/json' },
                body: JSON.stringify({ email: addr })
            });
            // Always show the same confirmation regardless of response (anti-enumeration)
            setRequestAccessSent(true);
        } finally {
            setRequestAccessLoading(false);
        }
    }

    const messageDescId = `${formId}-message-desc`;
    const messageErrorId = `${formId}-message-error`;
    const messageAdditionId = `${formId}-message-addition`;

    return (
        <div
            className={styles.root}
            {...UMAMI_BLOCK_PROPS}
        >
            {/* --- Success state --- */}
            {submitState.phase === 'success' && (
                <p
                    className={styles.successNotice}
                    aria-live="polite"
                >
                    {submitState.message}
                </p>
            )}

            {/* --- Rate limit state --- */}
            {submitState.phase === 'rateLimit' && (
                <p
                    className={styles.errorNotice}
                    role="alert"
                >
                    {t('conversations.errors.rateLimitExceeded')} ({retryCountdown}s)
                </p>
            )}

            {/* --- Duplicate state --- */}
            {submitState.phase === 'duplicate' && (
                <div
                    className={styles.duplicateNotice}
                    role="alert"
                >
                    <p>{t('conversations.errors.conversationDuplicate')}</p>
                    {requestAccessSent ? (
                        <p
                            aria-live="polite"
                            className={styles.requestAccessSent}
                        >
                            {t('conversations.form.requestAccessSent')}
                        </p>
                    ) : (
                        <button
                            type="button"
                            className={styles.secondaryButton}
                            disabled={requestAccessLoading}
                            aria-busy={requestAccessLoading}
                            onClick={handleRequestAccess}
                        >
                            {requestAccessLoading ? (
                                <span className={styles.loadingContent}>
                                    <Spinner size="sm" />
                                    <span>
                                        {t(
                                            'conversations.actions.requestAccessLoading',
                                            'Solicitando…'
                                        )}
                                    </span>
                                </span>
                            ) : (
                                t('conversations.actions.requestAccess')
                            )}
                        </button>
                    )}
                </div>
            )}

            {/* --- General error state --- */}
            {submitState.phase === 'error' && (
                <p
                    className={styles.errorNotice}
                    role="alert"
                >
                    {submitState.message}
                </p>
            )}

            {/* --- Form (hidden on terminal success) --- */}
            {(submitState.phase !== 'success' || submitState.keepForm) && (
                <form
                    onSubmit={handleSubmit}
                    noValidate
                    className={styles.form}
                >
                    {/* Mode A fields: name, email, phone */}
                    {!isAuthenticated && (
                        <>
                            <div className={styles.field}>
                                <label
                                    htmlFor={nameId}
                                    className={styles.label}
                                >
                                    {t('conversations.form.name')}
                                    <span
                                        aria-hidden="true"
                                        className={styles.required}
                                    >
                                        {' '}
                                        *
                                    </span>
                                </label>
                                <input
                                    id={nameId}
                                    type="text"
                                    required
                                    value={name}
                                    onChange={(e) => {
                                        const name = e.currentTarget.value;
                                        setDraft((draft) => ({ ...draft, name }));
                                        clearError('guestName');
                                    }}
                                    placeholder={t('conversations.form.namePlaceholder')}
                                    className={styles.input}
                                    autoComplete="name"
                                    aria-invalid={!!fieldErrors.guestName}
                                    aria-describedby={
                                        fieldErrors.guestName
                                            ? scopedErrorId('guestName')
                                            : undefined
                                    }
                                />
                                <FieldError
                                    id={scopedErrorId('guestName')}
                                    message={fieldErrors.guestName}
                                />
                            </div>

                            <div className={styles.field}>
                                <label
                                    htmlFor={emailId}
                                    className={styles.label}
                                >
                                    {t('conversations.form.email')}
                                    <span
                                        aria-hidden="true"
                                        className={styles.required}
                                    >
                                        {' '}
                                        *
                                    </span>
                                </label>
                                <input
                                    id={emailId}
                                    type="email"
                                    required
                                    value={email}
                                    onChange={(e) => {
                                        const email = e.currentTarget.value;
                                        setDraft((draft) => ({ ...draft, email }));
                                        clearError('guestEmail');
                                    }}
                                    placeholder={t('conversations.form.emailPlaceholder')}
                                    className={styles.input}
                                    autoComplete="email"
                                    aria-invalid={!!fieldErrors.guestEmail}
                                    aria-describedby={
                                        fieldErrors.guestEmail
                                            ? scopedErrorId('guestEmail')
                                            : undefined
                                    }
                                />
                                <FieldError
                                    id={scopedErrorId('guestEmail')}
                                    message={fieldErrors.guestEmail}
                                />
                            </div>

                            <div className={styles.field}>
                                <label
                                    htmlFor={phoneId}
                                    className={styles.label}
                                >
                                    {t('conversations.form.phone')}
                                </label>
                                <input
                                    id={phoneId}
                                    type="tel"
                                    value={phone}
                                    onChange={(e) => {
                                        const phone = e.currentTarget.value;
                                        setDraft((draft) => ({ ...draft, phone }));
                                        clearError('guestPhone');
                                    }}
                                    placeholder={t('conversations.form.phonePlaceholder')}
                                    className={styles.input}
                                    autoComplete="tel"
                                    aria-invalid={!!fieldErrors.guestPhone}
                                    aria-describedby={
                                        fieldErrors.guestPhone
                                            ? scopedErrorId('guestPhone')
                                            : undefined
                                    }
                                />
                                <FieldError
                                    id={scopedErrorId('guestPhone')}
                                    message={fieldErrors.guestPhone}
                                />
                            </div>
                        </>
                    )}

                    {/* Message field — always visible */}
                    <div className={styles.field}>
                        <label
                            htmlFor={messageId}
                            className={styles.label}
                        >
                            {t('conversations.form.message')}
                            <span
                                aria-hidden="true"
                                className={styles.required}
                            >
                                {' '}
                                *
                            </span>
                        </label>
                        <textarea
                            id={messageId}
                            required
                            value={message}
                            onFocus={(event) => {
                                if (editedMessage === undefined && initialMessage)
                                    event.currentTarget.select();
                            }}
                            onChange={(e) => {
                                if (editedMessage === undefined) onMessageEdited?.();
                                const value = e.currentTarget.value;
                                setDraft((draft) => ({ ...draft, editedMessage: value }));
                                clearError('message');
                            }}
                            placeholder={t('conversations.form.messagePlaceholder')}
                            className={`${styles.textarea} ${isOverLimit ? styles.textareaError : ''} ${
                                submitState.phase === 'fieldError' ||
                                fieldErrors.message ||
                                messageMissing
                                    ? styles.textareaError
                                    : ''
                            }`}
                            rows={5}
                            aria-invalid={
                                submitState.phase === 'fieldError' ||
                                !!fieldErrors.message ||
                                messageMissing
                            }
                            aria-describedby={
                                [
                                    showCounter ? messageDescId : null,
                                    messageAddition ? messageAdditionId : null,
                                    submitState.phase === 'fieldError'
                                        ? messageErrorId
                                        : fieldErrors.message
                                          ? scopedErrorId('message')
                                          : messageMissing
                                            ? missingFieldsId
                                            : null
                                ]
                                    .filter(Boolean)
                                    .join(' ') || undefined
                            }
                        />
                        {messageAddition !== undefined && (
                            <ContactMessageAddition
                                id={messageAdditionId}
                                addition={messageAddition}
                                exceededLimit={isOverLimit ? MAX_MESSAGE_LENGTH : undefined}
                                locale={locale}
                            />
                        )}
                        {showCounter && (
                            <span
                                id={messageDescId}
                                className={`${styles.charCount} ${isOverLimit ? styles.charCountOver : ''}`}
                                aria-live="polite"
                            >
                                {t('conversations.form.charCount', undefined, {
                                    current: sentMessage.length,
                                    max: MAX_MESSAGE_LENGTH
                                })}
                            </span>
                        )}
                        {submitState.phase === 'fieldError' && submitState.field === 'message' && (
                            <p
                                id={messageErrorId}
                                className={styles.fieldError}
                                role="alert"
                            >
                                {submitState.message}
                            </p>
                        )}
                        <FieldError
                            id={scopedErrorId('message')}
                            message={fieldErrors.message}
                        />
                    </div>

                    {showMissingFields && (
                        <p
                            id={missingFieldsId}
                            role="alert"
                            className={styles.missingFields}
                        >
                            {t('conversations.form.missingFields', undefined, {
                                fields: new Intl.ListFormat(locale).format(missingFields)
                            })}
                        </p>
                    )}
                    <button
                        type="submit"
                        disabled={isSubmitDisabled}
                        aria-describedby={showMissingFields ? missingFieldsId : undefined}
                        aria-busy={submitState.phase === 'submitting'}
                        className={styles.submitButton}
                    >
                        {submitState.phase === 'submitting' ? (
                            <span className={styles.loadingContent}>
                                <Spinner size="sm" />
                                <span>{t('conversations.form.submitting', 'Enviando…')}</span>
                            </span>
                        ) : (
                            t('conversations.form.submit')
                        )}
                    </button>
                </form>
            )}
        </div>
    );
}
