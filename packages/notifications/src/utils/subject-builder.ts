import { NotificationType } from '../types/notification.types.js';

/**
 * Maps notification types to Spanish email subject line patterns.
 * Supports template variables using {variableName} syntax.
 */
const SUBJECT_PATTERNS: Record<NotificationType, string> = {
    [NotificationType.SUBSCRIPTION_PURCHASE]: 'Confirmación de compra - {planName}',
    [NotificationType.PAYMENT_SUCCESS]: 'Pago recibido - ${amount}',
    [NotificationType.PAYMENT_FAILURE]: 'Error en tu pago - Acción requerida',
    [NotificationType.RENEWAL_REMINDER]: 'Tu suscripción se renueva pronto - {planName}',
    [NotificationType.PLAN_CHANGE_CONFIRMATION]: 'Cambio de plan confirmado',
    [NotificationType.TRIAL_ENDING_REMINDER]: 'Tu período de prueba termina pronto',

    // HOS-1012 — nine subjects, deliberately different from each other. The
    // tone shifts across the series (spec section 4) and the subject is the
    // first place a reader notices it. Nine copies of one line would pass every
    // structural check and fail the requirement silently.
    [NotificationType.TRIAL_ENDING_10D]: '¿Cómo venís con tu publicación?',
    [NotificationType.TRIAL_ENDING_5D]: 'Quedan 5 días de tu prueba gratis',
    [NotificationType.TRIAL_ENDING_2D]: 'Quedan 2 días de tu prueba gratis',
    [NotificationType.TRIAL_ENDING_TODAY]: 'Hoy termina tu prueba gratis',
    [NotificationType.TRIAL_ENDING_1D]: 'Mañana tu publicación sale del sitio',
    [NotificationType.TRIAL_EXPIRED]: 'Tu publicación salió del sitio',
    [NotificationType.TRIAL_WIN_BACK_1D]: 'Tu publicación te está esperando',
    [NotificationType.TRIAL_WIN_BACK_5D]: 'Volvé a aparecer en Hospeda',
    [NotificationType.TRIAL_WIN_BACK_10D]: 'Tus fotos y tus datos siguen guardados',
    [NotificationType.TRIAL_WIN_BACK_15D]: 'Tu publicación puede volver cuando quieras',
    [NotificationType.TRIAL_WIN_BACK_30D]: '¿Retomamos tu publicación?',
    [NotificationType.TRIAL_WIN_BACK_60D]: 'Tu ficha sigue disponible cuando quieras',
    [NotificationType.ADMIN_PAYMENT_FAILURE]: '[Admin] Fallo de pago - {userEmail}',
    [NotificationType.ADMIN_SYSTEM_EVENT]: '[Admin] Evento del sistema - {eventType}',
    // New acquisition lead (H-62 / H-148). Names the program and the applicant
    // because ops triages these from the inbox list: "another lead" tells an
    // operator nothing they can act on without opening the admin, which is the
    // dependency this alert exists to remove.
    [NotificationType.ADMIN_LEAD_RECEIVED]: '[Admin] Nuevo lead de {programLabel} — {contactName}',
    [NotificationType.FEEDBACK_REPORT]: '[{reportType}] {reportTitle}',
    [NotificationType.CONTACT_SUBMISSION]: '[Contacto] {contactType} - {senderName}',
    [NotificationType.SUBSCRIPTION_CANCELLED]: 'Tu suscripción {planName} ha sido cancelada',
    [NotificationType.SUBSCRIPTION_PAUSED]:
        'Tu suscripción {planName} ha sido pausada - Acción requerida',
    [NotificationType.SUBSCRIPTION_REACTIVATED]: 'Tu suscripción {planName} ha sido reactivada',
    // Never phrase these as an action the subscriber has to take: nothing is
    // required of them, which is the entire point of a gift.
    [NotificationType.COURTESY_GRANTED]: 'Te regalamos tu plan {planName} por un tiempo',
    [NotificationType.COURTESY_STARTED]: 'Tu regalo ya está activo - plan {planName}',
    [NotificationType.COURTESY_ENDED]: 'Tu regalo terminó - vuelve la facturación de {planName}',
    // No end date and no "por un tiempo": a comp does not expire, and a subject
    // borrowed from courtesy would promise the opposite of what was granted.
    [NotificationType.COMP_GRANTED]: 'Tu plan {planName} queda sin cargo',
    [NotificationType.PLAN_DOWNGRADE_LIMIT_WARNING]:
        'Límite reducido en tu plan {planName} - Revisá tu contenido',
    [NotificationType.PAYMENT_RETRY_WARNING]:
        'Problema con tu pago - Intento {failureCount} de {maxRetries}',
    // The IMMEDIATE cancellation: the benefit is already gone. A soft-cancel
    // that leaves the customer a paid period gets its own line — see
    // CONDITIONAL_SUBJECT_PATTERNS below.

    // Newsletter (SPEC-101)
    [NotificationType.NEWSLETTER_VERIFICATION]: 'Confirmá tu suscripción al newsletter de Hospeda',
    [NotificationType.NEWSLETTER_WELCOME]: 'Bienvenido al newsletter de Hospeda',
    [NotificationType.NEWSLETTER_CAMPAIGN]: '{subject}',

    // AI cost threshold alert (SPEC-173 T-025)
    [NotificationType.AI_COST_THRESHOLD_ALERT]:
        '[Admin] Alerta de costo IA — {thresholdPct}% del presupuesto ({scope})',

    // WhatsApp spend alert (HOS-3020). Two shapes (a threshold crossed, or
    // messages charged with no price), both built by
    // `buildWhatsAppSpendAlertSubject` from the payload's numbers.
    [NotificationType.WHATSAPP_SPEND_ALERT]: '{spendAlertSubject}',

    // Alliance claim invitation (HOS-278 §6.2)
    [NotificationType.ALLIANCE_CLAIM_INVITE]:
        '¿Postulaste a {programLabel} en Hospeda? Confirmanos que fuiste vos',

    // Alliance application resolved (HOS-278 AC-6). One line for both
    // outcomes: a subject that announced the verdict would deliver it in the
    // inbox list, where a rejection lands with no context around it.
    [NotificationType.ALLIANCE_LEAD_DECISION]:
        'Novedades sobre tu postulación a {programLabel} en Hospeda',

    // Listing revoked (HOS-278 R-4). Names the listing so a provider with more
    // than one knows which; the reason stays in the body, where it has room.
    [NotificationType.HOST_TRADE_REVOKED]:
        'Tu ficha {listingName} ya no aparece en el directorio de Hospeda',

    // The usage chain (HOS-376). Each names the counterpart, because a busy
    // provider or host has several of these open and the inbox line is the
    // only place they can tell them apart before opening anything.
    [NotificationType.HOST_TRADE_USAGE_CONFIRMATION_REQUEST]:
        '{counterpartName} registró un uso del beneficio: ¿nos lo confirmás?',
    [NotificationType.HOST_TRADE_USAGE_CONFIRMATION_REMINDER]:
        'Sigue pendiente el uso del beneficio con {counterpartName}',
    [NotificationType.HOST_TRADE_USAGE_CONFIRMED]:
        '{counterpartName} confirmó el uso del beneficio',
    [NotificationType.HOST_TRADE_USAGE_REJECTED]:
        '{counterpartName} no reconoció el uso del beneficio',
    [NotificationType.HOST_TRADE_REVIEW_RECEIVED]: 'Recibiste una valoración en {listingName}',
    // Says nothing about the outcome: the same subject serves an approval and a
    // rejection, so a provider opening it is not braced for bad news before
    // reading which it was.
    [NotificationType.HOST_TRADE_REPLY_MODERATED]: 'Novedades sobre tu respuesta en Hospeda',

    // Partner revoked (HOS-278 R-4). Names the partner for the same reason,
    // and says "aliados" rather than "directorio": a partner was never in the
    // provider directory, so naming it would describe the wrong takedown.
    [NotificationType.PARTNER_REVOKED]: '{partnerName} ya no aparece entre los aliados de Hospeda',

    // Mentions logged (HOS-377 AC-9). Says what was DONE and nothing about how
    // it performed: "difundimos" is an action Hospeda actually took, whereas
    // anything shaped like "el alcance de {partnerName}" promises a number the
    // platform does not measure and will never be able to produce (AC-3).
    [NotificationType.PARTNER_MENTIONS_LOGGED]: 'Difundimos {partnerName} el {mentionedAtLabel}',

    // Broken iCal feed alert to the host (HOS-162 Phase 3)
    [NotificationType.ACCOMMODATION_CALENDAR_FEED_BROKEN]:
        'Tu calendario de {providerLabel} dejó de sincronizarse — {accommodationName}',

    // Plan price-increase advance notice (HOS-176)
    // TODO(HOS-176 D-3): PROVISIONAL copy — pending legal sign-off before enabling the increase flag.
    [NotificationType.PLAN_PRICE_CHANGE_NOTICE]:
        'Aviso previo: el precio de tu plan {planName} aumentará desde el {effectiveDate}',
    // HOS-2101: the only localised email; the payload carries the built subject.
    [NotificationType.AI_QUESTIONS_WEEKLY_DIGEST]: '{digestSubject}',
    // HOS-2192: localised in the template; the payload carries the built subject.
    [NotificationType.LISTING_LOCATION_EXCEPTION_APPROVED]: '{decisionSubject}',
    [NotificationType.LISTING_LOCATION_EXCEPTION_REJECTED]: '{decisionSubject}',
    // HOS-2275: localised in the template; the payload carries the built subject.
    [NotificationType.EXPERIENCE_RESERVATION_REQUESTED]: '{noticeSubject}',
    [NotificationType.EXPERIENCE_RESERVATION_NEW]: '{noticeSubject}',
    [NotificationType.EXPERIENCE_RESERVATION_CONFIRMED]: '{noticeSubject}',
    [NotificationType.EXPERIENCE_RESERVATION_REJECTED]: '{noticeSubject}',
    [NotificationType.EXPERIENCE_RESERVATION_EXPIRED]: '{noticeSubject}',
    [NotificationType.EXPERIENCE_RESERVATION_CANCELLED_BY_OWNER]: '{noticeSubject}',
    [NotificationType.EXPERIENCE_RESERVATION_CANCELLED_BY_GUEST]: '{noticeSubject}',
    [NotificationType.EXPERIENCE_RESERVATION_RESCHEDULED]: '{noticeSubject}',
    [NotificationType.EXPERIENCE_RESERVATION_CANCELLED_BY_STAFF]: '{noticeSubject}',
    [NotificationType.EXPERIENCE_RESERVATION_CANCELLED_BY_STAFF_OWNER]: '{noticeSubject}',
    [NotificationType.VENUE_RESERVATION_REQUESTED]: '{noticeSubject}',
    [NotificationType.VENUE_RESERVATION_NEW]: '{noticeSubject}',
    [NotificationType.VENUE_RESERVATION_ACCEPTED]: '{noticeSubject}',
    [NotificationType.VENUE_RESERVATION_REJECTED]: '{noticeSubject}',
    [NotificationType.VENUE_RESERVATION_EXPIRED]: '{noticeSubject}',
    [NotificationType.VENUE_RESERVATION_CANCELLED_BY_VENUE]: '{noticeSubject}',
    [NotificationType.VENUE_RESERVATION_CANCELLED_BY_GUEST]: '{noticeSubject}',
    // HOS-2277: localised in the template; the payload carries the built subject.
    [NotificationType.VENUE_GROUP_JOINED]: '{noticeSubject}',
    [NotificationType.VENUE_GROUP_MEMBER_CONFIRMED]: '{noticeSubject}',
    [NotificationType.VENUE_GROUP_CANCELLED]: '{noticeSubject}',
    // HOS-3050: localised in the template; the payload carries the built subject.
    [NotificationType.LISTING_REVIEW_RECEIVED]: '{reviewSubject}',
    // HOS-2589: localised in the template; the payload carries the built subject.
    [NotificationType.VIP_PROMOTIONS_WEEKLY_DIGEST]: '{digestSubject}',
    [NotificationType.VIP_PROMOTIONS_PAUSED]: '{pausedSubject}',
    // HOS-2674: two variants (80 and 100) chosen by `buildAiQuotaThresholdSubject`,
    // which the outbox renderer calls. This entry is the generic line a caller that
    // has no threshold would get; it must not carry a placeholder, because the
    // payload (outbox) has no field a placeholder could read.
    [NotificationType.AI_CHAT_QUOTA_THRESHOLD]: 'Tus consultas de IA del mes',
    // HOS-2939: fixed lines, no placeholder (nothing about the other account).
    [NotificationType.WHATSAPP_LINK_REVOKED_BY_REVIEW]:
        'Desvinculamos tu WhatsApp del asistente de Hospeda',
    [NotificationType.WHATSAPP_LINK_REVIEW_APPROVED]: 'Liberamos el número de WhatsApp que pediste',
    [NotificationType.WHATSAPP_LINK_REVIEW_REJECTED]:
        'Revisamos tu pedido sobre el número de WhatsApp',
    // HOS-2267 / 2268 / 2269: outbox templates whose subject is localized by the API's
    // copy resolver; these generic lines are only the fallback of a caller without it.
    [NotificationType.VENUE_EVENT_REMINDER]: 'Te recordamos un evento',
    [NotificationType.VENUE_NEW_EVENTS_DIGEST]: 'Novedades de los locales que seguís',
    [NotificationType.VENUE_EVENT_CHANGED]: 'Cambio en un evento que te interesa'
};

/** What the owner calls each listing vertical in the quota subject, lowercase. */
const AI_QUOTA_VERTICAL_WORDS: Readonly<Record<string, string>> = {
    accommodation: 'alojamiento',
    venue: 'local',
    experience: 'experiencia'
};

/**
 * Subject of the AI chat quota threshold mail, one line per threshold.
 *
 * @param input.threshold - 80 (nearly used up) or 100 (used up)
 * @param input.vertical - Literal vertical value; an unknown one falls back to «ficha»
 * @returns The Spanish subject line, never carrying template syntax
 *
 * @example
 * ```ts
 * buildAiQuotaThresholdSubject({ threshold: 80, vertical: 'venue' })
 * // => "Tu local ya usó el 80% de sus consultas de IA del mes"
 * ```
 */
export function buildAiQuotaThresholdSubject(input: {
    readonly threshold: 80 | 100;
    readonly vertical: string;
}): string {
    const word = Object.hasOwn(AI_QUOTA_VERTICAL_WORDS, input.vertical)
        ? AI_QUOTA_VERTICAL_WORDS[input.vertical]
        : 'ficha';
    return input.threshold === 100
        ? `Tu ${word} agotó sus consultas de IA del mes`
        : `Tu ${word} ya usó el 80% de sus consultas de IA del mes`;
}

/**
 * An alternative subject, used when one variable resolved and skipped when it
 * did not.
 */
interface ConditionalSubjectPattern {
    /** The subject-data key whose presence selects {@link pattern}. */
    readonly onKey: string;
    /** Used INSTEAD of the type's entry in `SUBJECT_PATTERNS`. */
    readonly pattern: string;
}

/**
 * Subjects that come in two shapes, chosen by whether a variable resolved.
 *
 * Two whole patterns, never one pattern with an optional placeholder in it. A
 * `{accessUntil}` left unresolved does not vanish: `replacePlaceholders`
 * preserves it by design, so the immediate-cancellation half of this type would
 * publish its own template syntax to an inbox (H-64 / H-75), and blanking it
 * instead would leave "…hasta el " hanging in the subject line. Both failures
 * happen where nobody can intercept them — an inbox list.
 *
 * The broken calendar of a unit names it (HOS-4102): two units of one listing that
 * fail together would otherwise arrive as two identical lines.
 */
const CONDITIONAL_SUBJECT_PATTERNS: Partial<Record<NotificationType, ConditionalSubjectPattern>> = {
    [NotificationType.ACCOMMODATION_CALENDAR_FEED_BROKEN]: {
        onKey: 'unitName',
        pattern:
            'Tu calendario de {providerLabel} dejó de sincronizarse — {unitName}, {accommodationName}'
    }
};

/**
 * Generic fallback subject for unknown notification types
 */
const FALLBACK_SUBJECT = 'Notificación de Hospeda';

/** Matches a `{placeholder}` token inside a subject pattern. */
const PLACEHOLDER_PATTERN = /\{(\w+)\}/g;

/**
 * Lists the template variables a notification type's subject declares.
 *
 * Exposed so callers can resolve exactly the variables a subject needs instead
 * of maintaining a parallel, hand-written list of them — the drift between
 * those two lists is what shipped `{counterpartName}` to real inboxes
 * (H-64 / H-75).
 *
 * @param params - `{ type }` the notification type to inspect.
 * @returns `{ placeholders }` in declaration order, without duplicates. Empty
 *   for a static subject or an unknown type.
 *
 * @example
 * ```ts
 * getSubjectPlaceholders({ type: NotificationType.PARTNER_MENTIONS_LOGGED })
 * // => { placeholders: ['partnerName', 'mentionedAtLabel'] }
 * ```
 */
export function getSubjectPlaceholders(params: { readonly type: NotificationType }): {
    readonly placeholders: readonly string[];
} {
    const pattern = SUBJECT_PATTERNS[params.type];

    if (!pattern) {
        return { placeholders: [] };
    }

    const found = new Set<string>();
    // The UNION of both shapes for a conditional subject. A variable that only
    // the alternative pattern uses still has to be resolvable, and this is the
    // list the coverage guard and `buildSubjectData` read.
    const patterns = [pattern, CONDITIONAL_SUBJECT_PATTERNS[params.type]?.pattern].filter(
        (candidate): candidate is string => candidate !== undefined
    );

    for (const candidate of patterns) {
        for (const match of candidate.matchAll(PLACEHOLDER_PATTERN)) {
            const key = match[1];
            if (key !== undefined) {
                found.add(key);
            }
        }
    }

    return { placeholders: [...found] };
}

/**
 * Reports whether a built subject still carries template syntax.
 *
 * A subject is the only part of an email visible before it is opened, so a
 * surviving `{placeholder}` there reads as a broken message or as phishing.
 * Callers use this as a last line of defence before handing the string to a
 * transport.
 *
 * @param params - `{ subject }` the already-interpolated subject line.
 * @returns `{ unresolved }` — the placeholder names still present, empty when
 *   the subject is clean.
 *
 * @example
 * ```ts
 * findUnresolvedPlaceholders({ subject: '{partnerName} todavía no está publicado' })
 * // => { unresolved: ['partnerName'] }
 * ```
 */
export function findUnresolvedPlaceholders(params: { readonly subject: string }): {
    readonly unresolved: readonly string[];
} {
    const found = new Set<string>();
    for (const match of params.subject.matchAll(PLACEHOLDER_PATTERN)) {
        const key = match[1];
        if (key !== undefined) {
            found.add(key);
        }
    }

    return { unresolved: [...found] };
}

/**
 * The subject used when interpolation could not be completed.
 *
 * Deliberately the same generic line an unknown type falls back to: it says
 * nothing false, and it never publishes the template's own syntax.
 */
export const SAFE_FALLBACK_SUBJECT = FALLBACK_SUBJECT;

/**
 * Replaces template variables in a subject pattern with actual values.
 * Variables use {variableName} syntax.
 *
 * @param pattern - Subject pattern with template variables
 * @param data - Key-value pairs for variable replacement
 * @returns Subject with variables replaced, or original pattern if variable missing
 *
 * @example
 * ```ts
 * replacePlaceholders('Hello {name}', { name: 'John' })
 * // => 'Hello John'
 *
 * replacePlaceholders('Hello {name}', {})
 * // => 'Hello {name}' (placeholder preserved)
 * ```
 */
function replacePlaceholders(pattern: string, data: Record<string, string>): string {
    return pattern.replace(/\{(\w+)\}/g, (match, key) => {
        return data[key] === undefined ? match : data[key];
    });
}

/**
 * Gets the email subject line for a notification type.
 * Returns a Spanish subject line with template variables replaced.
 *
 * @param type - The notification type
 * @param data - Template variable values (e.g., planName, addonName, amount)
 * @returns Localized subject line with variables replaced
 *
 * @example
 * ```ts
 * getSubject(NotificationType.SUBSCRIPTION_PURCHASE, { planName: 'Pro' })
 * // => 'Confirmación de compra - Pro'
 *
 * getSubject(NotificationType.PAYMENT_SUCCESS, { amount: '1500' })
 * // => 'Pago recibido - $1500'
 *
 * // Missing variables are preserved
 * getSubject(NotificationType.RENEWAL_REMINDER, {})
 * // => 'Tu suscripción se renueva pronto - {planName}'
 *
 * // Unknown types return generic fallback
 * getSubject('unknown_type' as NotificationType, {})
 * // => 'Notificación de Hospeda'
 * ```
 */
export function getSubject(type: NotificationType, data: Record<string, string>): string {
    const pattern = SUBJECT_PATTERNS[type];

    if (!pattern) {
        return FALLBACK_SUBJECT;
    }

    // A conditional subject switches shape only on a value that actually
    // resolved. An empty string is not a date — `formatDate` returns one for an
    // input it cannot read — and picking the alternative on it would publish
    // "…hasta el " with nothing after it.
    const conditional = CONDITIONAL_SUBJECT_PATTERNS[type];
    const chosen =
        conditional && typeof data[conditional.onKey] === 'string' && data[conditional.onKey] !== ''
            ? conditional.pattern
            : pattern;

    return replacePlaceholders(chosen, data);
}
