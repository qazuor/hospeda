/**
 * Bot copy for the WhatsApp assistant (HOS-2185 spec 8). Rioplatense Spanish
 * (voseo), short. Tasks that need more copy add their own constants here.
 *
 * @module whatsapp/copy
 */

/**
 * Who the assistant is for (HOS-2996). The single source of the audience wording:
 * the short form (menu) and the full form (intros, link/upgrade prompts) both
 * derive from it, and "Hospeda" appears once in each.
 */
export const WHATSAPP_AUDIENCE_SHORT = 'para quienes ya publican en Hospeda';

/** Full audience phrase: the short form plus what they publish. */
export const WHATSAPP_AUDIENCE_PHRASE = `${WHATSAPP_AUDIENCE_SHORT} (alojamientos, locales de comer y salir, experiencias y otros negocios)`;

/** Fixed texts the bot sends without calling the model. */
export const WHATSAPP_COPY = {
    /** Reply to an image, sticker or any other message that is neither text nor a voice note. */
    nonText: 'Por ahora solo puedo leer texto. Escribime tu consulta y te ayudo.',
    /** Frame line of a reply preview whose text came from a voice note (HOS-2923 spec 8.7). */
    voiceNoteTranscribedNotice: 'Lo transcribí de tu audio: revisalo antes de enviarlo.',
    /** A voice note over the size or 2-minute cap (HOS-2923 P-1); not counted. */
    audioTooLong: 'Tu audio es muy largo para mí. Mandame uno de hasta 2 minutos o escribime.',
    /** A voice note refused by the daily per-user transcription cap (HOS-2923); says so instead of implying no voice support. */
    audioDailyLimit:
        'Llegaste al límite de audios por hoy. Escribime tu consulta por texto y te ayudo; mañana podés volver a mandarme audios.',
    /** A voice note that could not be transcribed or came out empty (HOS-2923); not counted. */
    audioNotUnderstood: 'No te entendí bien el audio. ¿Me lo escribís o lo mandás de nuevo?',
    /** Reply when something failed on our side while handling a message. */
    internalFailure: 'Uy, tuve un problema de mi lado. Probá de nuevo en un ratito.',
    /** The injection guard blocked the message: nothing reached the model. */
    messageBlocked:
        'No puedo ayudarte con ese mensaje. Contame qué necesitás de tus fichas en Hospeda y lo vemos.',
    /** One apology after the retry cap, when the message could not be answered. */
    apology: 'Perdoná, no pude responder tu mensaje. ¿Me lo mandás de nuevo?',
    /**
     * Fallback of the link welcome (HOS-2971) when the account's tools cannot be
     * read: no capability list, still the name and the «menu» hint.
     */
    linkConfirmed: `¡Listo! Vinculé este número con tu cuenta. Soy Hospedín, el asistente ${WHATSAPP_AUDIENCE_PHRASE}. Escribime lo que necesites o mandame «menu» para ver las opciones.`,
    /**
     * Link confirmation for an account outside the pilot allowlist (HOS-2971):
     * the assistant stays silent for it, so this promises nothing more.
     */
    linkConfirmedOutsidePilot: '¡Listo! Vinculé este número con tu cuenta de Hospeda.',
    /** First paragraph of the link welcome (HOS-2971). */
    linkWelcomeIntro: `¡Listo! Vinculé este número con tu cuenta. Soy Hospedín, el asistente ${WHATSAPP_AUDIENCE_PHRASE}.`,
    /** Heading of the capability list of the link welcome. */
    linkWelcomeCapabilities: 'Esto es lo que puedo hacer por vos:',
    /** Closing line of the link welcome: how to open the menu. */
    linkWelcomeMenuHint:
        'Escribime lo que necesites, o mandame «menu» cuando quieras ver las opciones.',
    /** Body of the level-1 «menu» list (HOS-2971; Meta limit: 1024 characters). */
    menuBody: `Soy Hospedín, el asistente ${WHATSAPP_AUDIENCE_SHORT}. ¿En qué te ayudo? Elegí un tema y te muestro lo que puedo hacer.`,
    /** Button that opens the level-1 list (Meta limit: 20 characters). */
    menuButton: 'Ver temas',
    /** Section title of the level-1 list (Meta limit: 24 characters). */
    menuSectionTitle: 'Temas',
    /** Button that opens a level-2 list (Meta limit: 20 characters). */
    menuActionsButton: 'Ver opciones',
    /** Section title of a level-2 list (Meta limit: 24 characters). */
    menuActionsSectionTitle: 'Opciones',
    /** Closing line of the text fallback of any menu level. */
    menuTextFallbackClosing: 'Escribime lo que necesites y lo vemos.',
    /** The account has no tool any menu action needs. */
    menuEmpty: 'Por ahora no tengo opciones para mostrarte. Escribime lo que necesites y lo vemos.',
    /** The code was unknown, expired or already used. */
    linkInvalidCode:
        'Ese código no es válido o ya venció. Generá uno nuevo desde tu panel de Hospeda y mandámelo de nuevo.',
    /**
     * HOS-2939: the NUMBER is linked to another account. Never names the
     * account; goes with the "Pedir revisión" button.
     */
    linkPhoneConflict:
        'Este número ya está vinculado a otra cuenta de Hospeda, así que no pude vincularlo. Si creés que es un error (por ejemplo, es un número que usabas antes), podés pedir que lo revise alguien del equipo. No te voy a poder decir a qué cuenta está vinculado.',
    /** HOS-2939: the ACCOUNT of the code already has another number linked. */
    linkUserConflict:
        'Tu cuenta ya tiene un número vinculado. Si querés cambiarlo, desvinculá primero desde tu panel de Hospeda.',
    /** Title of the link review button (Meta limit: 20 characters). */
    linkReviewButtonTitle: 'Pedir revisión',
    /**
     * HOS-2939: the one answer to a review tap, whether the request was created,
     * already open or over the cap (no oracle, spec 6.5).
     */
    linkReviewAck:
        'Listo, avisé al equipo. Te escribimos por acá cuando lo revisen; puede tardar un poco.',
    /** HOS-2939: a review tap from a number that is no longer linked. */
    linkReviewNumberFree:
        'Este número ya está libre: mandame un código nuevo desde tu panel de Hospeda y lo vinculamos.',
    /** HOS-2939: an admin freed the number. */
    linkReviewApproved:
        'Ya liberamos este número. Mandame un código nuevo desde tu panel de Hospeda (el botón "Vincular") y lo vinculamos.',
    /** Sent once per window when a sender tried too many codes. */
    linkTooManyAttempts:
        'Probaste demasiados códigos. Esperá una hora y generá uno nuevo desde tu panel de Hospeda.',
    /** Title of the confirm button of a write preview (Meta limit: 20 characters). */
    confirmSendTitle: 'Enviar',
    /** Title of the cancel button of a write preview (Meta limit: 20 characters). */
    confirmCancelTitle: 'Cancelar',
    /** Closing question of every write preview. */
    confirmQuestion: '¿Lo confirmás?',
    /** Closing question of a preview whose exact text was sent in the message above it. */
    confirmExactTextQuestion:
        '¿Lo confirmás? Si tocás Enviar, se manda exactamente el texto de arriba, sin cambios.',
    /** Closing question of a preview whose new values go in their own messages. */
    confirmExactValuesQuestion:
        '¿Lo confirmás? Si tocás Enviar, se guarda exactamente lo que está en los mensajes de arriba, sin cambios.',
    /** Closing question of a review reply preview (HOS-2926): the reply is PUBLISHED, not sent. */
    confirmReviewReplyQuestion:
        '¿Lo confirmás? Si tocás Enviar, se publica exactamente el texto de arriba, sin cambios. Si el filtro automático lo retiene, queda en revisión.',
    /** Enviar was tapped and the review reply is live on the listing page (HOS-2926). */
    reviewReplyPublished: 'Listo, tu respuesta ya está publicada en la reseña.',
    /** Enviar was tapped and the review reply was held by the content filter (HOS-2926). */
    reviewReplyHeld:
        'Guardé tu respuesta, pero quedó en revisión antes de mostrarse en la página. Mientras tanto, sólo la ves vos en el panel.',
    /** The write was refused before any preview: its target cannot be shown in WhatsApp. */
    previewRefused:
        'Esto no lo puedo confirmar desde WhatsApp porque no puedo mostrarte con claridad sobre qué se aplica. No se hizo nada: hacelo desde tu panel de Hospeda.',
    /** Body of the buttons message that follows a preview too long to be its body. */
    confirmButtonsPrompt: 'Tocá Enviar para confirmar o Cancelar para descartarlo.',
    /** The buttons could not be delivered, so the pending action was discarded. */
    confirmNotDelivered:
        'No pude mandarte la confirmación, así que no se hizo nada. Pedímelo de nuevo en un ratito.',
    /** Enviar / Cancelar tapped on an expired, already resolved, unknown or foreign action (spec 6.6). */
    expiredAction: 'Esa acción venció, pedímela de nuevo.',
    /** Enviar was tapped and the action ran. */
    actionSent: 'Listo, ya está hecho.',
    /** Cancelar was tapped. */
    actionCancelled: 'Listo, lo descarté. No se hizo nada.',
    /** Enviar was tapped but the action could not run for a reason with no copy of its own. */
    actionNotDone: 'No pude hacerlo, así que no se hizo nada. Pedímelo de nuevo en un ratito.',
    /** The reply was refused by the content rules when it was sent (moderation runs again on send). */
    contentBlocked:
        'No se envió: el mensaje tiene contenido que Hospeda no permite (por ejemplo palabras o links bloqueados). Escribilo de nuevo sin eso y pedímelo otra vez.'
} as const;

/** Payload of the link review button (HOS-2939 spec 6.2). Carries no data. */
export const LINK_REVIEW_BUTTON_ID = 'wa_link_review:request';

/**
 * HOS-2939: an admin turned the link review request down. Never explains why
 * (the reason is internal, AC-22); points at the contact page.
 *
 * @param input - `contactUrl`: absolute URL of the contact page.
 * @returns The notice text.
 */
export function buildLinkReviewRejectedNotice(input: { readonly contactUrl: string }): string {
    return `Revisamos tu pedido y por ahora no pudimos liberar este número. Si querés, escribinos desde Hospeda: ${input.contactUrl}`;
}

/**
 * Reply to a number with no active link (spec 6.4 step 5): explains how to link
 * and points at the panel.
 *
 * @param input - `panelUrl`: absolute URL of the assistant panel page.
 * @returns The reply text.
 */
export function buildUnlinkedNotice(input: { readonly panelUrl: string }): string {
    return `Hola, soy Hospedín, el asistente ${WHATSAPP_AUDIENCE_PHRASE}. Para usarme, vinculá este número con tu cuenta: entrá a ${input.panelUrl}, tocá "Vincular" y mandame el código que te muestro.`;
}

/**
 * The messages of a preview whose outgoing text must reach the owner unchanged
 * (spec 6.6, 8): the frame, then the EXACT text alone in its own message, then
 * the closing question that goes with the buttons. The text is never quoted
 * inside the frame, so nothing in it can close a quote or imitate the frame.
 *
 * @param input - `frameLines` (already sanitized), the literal `exactText` and the closing `question`.
 * @returns The messages, in the order they are sent: frame, exact text, question.
 */
export function buildExactTextPreviewParts(input: {
    readonly frameLines: readonly string[];
    readonly exactText: string;
    readonly question: string;
}): readonly string[] {
    return [input.frameLines.join('\n'), input.exactText, input.question];
}

/**
 * The messages of a preview with several values that must reach the owner
 * unchanged: the frame (which only points at them), each value alone in its own
 * message, in the order the frame announces, then the closing question.
 *
 * @param input - The sanitized `head`, the literal `exactTexts` and the closing `question`.
 * @returns The messages, in the order they are sent: frame, each text, question.
 */
export function buildExactValuesPreviewParts(input: {
    readonly head: string;
    readonly exactTexts: readonly string[];
    readonly question: string;
}): readonly string[] {
    return [input.head, ...input.exactTexts, input.question];
}

/**
 * Preview of a reply to a guest inquiry (spec 6.6, 8): three messages. The
 * frame names the listing, the date the inquiry was opened and the guest's
 * first name; the owner's text follows verbatim in its own message.
 *
 * @param input - Sanitized `listingName` (`null` when the listing no longer exists), `guestFirstName`
 *   (`''` when unknown), `receivedAt` and the owner's literal `text`. `fromVoiceNote`
 *   adds the transcription warning (HOS-2923 AC-8).
 * @returns The messages to send before the buttons, in order.
 */
export function buildReplyInquiryPreview(input: {
    readonly listingName: string | null;
    readonly guestFirstName: string;
    readonly receivedAt: string;
    readonly text: string;
    readonly fromVoiceNote?: boolean;
}): readonly string[] {
    const where = input.listingName ? ` de "${input.listingName}"` : '';
    const guest = input.guestFirstName
        ? `del huésped ${input.guestFirstName}`
        : 'de un huésped sin nombre';
    return buildExactTextPreviewParts({
        frameLines: [
            `Respuesta a una consulta${where}.`,
            `Consulta del ${input.receivedAt}, ${guest}.`,
            ...(input.fromVoiceNote ? [WHATSAPP_COPY.voiceNoteTranscribedNotice] : []),
            'El mensaje que sigue es el texto exacto que va a recibir:'
        ],
        exactText: input.text,
        question: WHATSAPP_COPY.confirmExactTextQuestion
    });
}

/**
 * The head of a write preview (spec 6.6, 8): the action, the listing it
 * affects when known, and one line per change. Every dynamic value must
 * already be sanitized.
 *
 * @param input - Tool `title`, optional `listingName` and the `lines` that show the new values.
 * @returns The preview without its closing question.
 */
export function buildWritePreviewHead(input: {
    readonly title: string;
    readonly listingName: string | null;
    readonly lines: readonly string[];
}): string {
    const where = input.listingName ? ` en "${input.listingName}"` : '';
    const body = input.lines.map((line) => `• ${line}`).join('\n');
    return `${input.title}${where}:\n${body}`;
}

/**
 * Preview of any other write (spec 6.6, 8): {@link buildWritePreviewHead} plus
 * the closing question.
 *
 * @param input - Tool `title`, optional `listingName` and the `lines` that show the new values.
 * @returns The preview shown before the Enviar / Cancelar buttons.
 */
export function buildWritePreviewText(input: {
    readonly title: string;
    readonly listingName: string | null;
    readonly lines: readonly string[];
}): string {
    return `${buildWritePreviewHead(input)}\n\n${WHATSAPP_COPY.confirmQuestion}`;
}

/**
 * Reply to a linked user whose plan has no WhatsApp assistant (spec 6.5 step 3,
 * AC-14). Sent on every message, rate-limited to one per 10 minutes per number (HOS-2921).
 *
 * @param input - `plansUrl`: absolute URL of the plans page.
 * @returns The reply text.
 */
export function buildNotInPlanNotice(input: { readonly plansUrl: string }): string {
    return `Soy Hospedín, el asistente ${WHATSAPP_AUDIENCE_PHRASE}, y no estoy incluido en tu plan actual. Podés ver los planes que me incluyen acá: ${input.plansUrl}`;
}

/** The monthly ways to get more queries: add-ons or a bigger plan (shared by warning, cut-off and limit reply). */
function monthlyUpgradeOptions(input: {
    readonly addonsUrl: string;
    readonly plansUrl: string;
}): string {
    return `sumar más consultas en tus complementos (${input.addonsUrl}) o pasarte a un plan con más (${input.plansUrl})`;
}

/** The "meanwhile, the panel" closing line (shared by the monthly and trial notices). */
function panelFallbackLine(input: { readonly panelUrl: string }): string {
    return `Mientras tanto podés gestionar todo desde tu panel (${input.panelUrl}).`;
}

/** The trial way to keep going: the plans that include the assistant. */
function trialPlansOffer(input: { readonly plansUrl: string }): string {
    return `mirá los planes que lo incluyen: ${input.plansUrl}`;
}

/**
 * Warning sent once per month when the interaction being answered reaches 80%
 * of the monthly limit (spec 6.7, AC-15; HOS-2995). Offers the same add-ons,
 * plans and panel links as the cut-off.
 *
 * @param input - `used`: interactions used including this one. `limit`: the monthly limit.
 *   `addonsUrl`, `plansUrl` and `panelUrl`: absolute URLs.
 * @returns The warning text.
 */
export function buildQuotaWarningNotice(input: {
    readonly used: number;
    readonly limit: number;
    readonly addonsUrl: string;
    readonly plansUrl: string;
    readonly panelUrl: string;
}): string {
    return `Ojo: ya usaste ${input.used} de las ${input.limit} consultas de WhatsApp de este mes. Para no quedarte sin respuesta, podés ${monthlyUpgradeOptions(input)}. ${panelFallbackLine(input)}`;
}

/**
 * Cut-off sent once per quota set when the monthly limit is exhausted (spec
 * 6.7, AC-15; HOS-2921 spec 6.6). Points to the add-ons, the plans of the
 * vertical and the panel.
 *
 * @param input - `addonsUrl`: "Mis complementos". `plansUrl`: plans of the vertical.
 *   `panelUrl`: absolute URL of the assistant panel page.
 * @returns The cut-off text.
 */
export function buildQuotaCutOffNotice(input: {
    readonly addonsUrl: string;
    readonly plansUrl: string;
    readonly panelUrl: string;
}): string {
    return `Llegaste al límite de consultas de WhatsApp de este mes. Para seguir usándome, podés ${monthlyUpgradeOptions(input)}. ${panelFallbackLine(input)}`;
}

/**
 * Fixed reply to every message after the monthly cut-off (HOS-2921 spec 6.6).
 * No model involved; rate-limited to one per 10 minutes per number.
 *
 * @param input - `addonsUrl`, `plansUrl` and `panelUrl`, absolute.
 * @returns The reply text.
 */
export function buildQuotaLimitReply(input: {
    readonly addonsUrl: string;
    readonly plansUrl: string;
    readonly panelUrl: string;
}): string {
    return `Ya llegaste al límite de consultas de WhatsApp de este mes, así que no puedo responderte esto. Podés sumar más en tus complementos (${input.addonsUrl}) o ver los planes (${input.plansUrl}). Tu panel: ${input.panelUrl}.`;
}

/**
 * Fixed reply to every message after the trial cut-off (HOS-2921 spec 6.6).
 *
 * @param input - `plansUrl`: plans of the trial's vertical. `panelUrl`: the panel.
 * @returns The reply text.
 */
export function buildTrialQuotaLimitReply(input: {
    readonly plansUrl: string;
    readonly panelUrl: string;
}): string {
    return `Ya llegaste al límite de consultas de WhatsApp de tu prueba, así que no puedo responderte esto. Para seguir usándome, mirá los planes: ${input.plansUrl}. Tu panel: ${input.panelUrl}.`;
}

/**
 * Cut-off sent once per trial window when the trial's WhatsApp limit is
 * exhausted (HOS-2783 spec 6.7, decision ex P-3). Links to the plans that
 * include the assistant.
 *
 * @param input - `plansUrl`: plans page of the vertical whose trial ends first.
 *   `panelUrl`: absolute URL of the assistant panel page.
 * @returns The cut-off text.
 */
export function buildTrialQuotaCutOffNotice(input: {
    readonly plansUrl: string;
    readonly panelUrl: string;
}): string {
    return `Llegaste al límite de consultas de WhatsApp de tu prueba. Para seguir usando el asistente, ${trialPlansOffer(input)}. ${panelFallbackLine(input)}`;
}

/**
 * Warning sent once per trial window when the interaction being answered reaches
 * 80% of the trial's WhatsApp limit (HOS-2783 spec 6.7). No breakdown: the panel
 * has it.
 *
 * HOS-2995: offers the trial plans and the panel, never add-ons.
 *
 * @param input - `used`: interactions used including this one. `limit`: the trial limit.
 *   `plansUrl`: plans of the trial's vertical. `panelUrl`: the panel.
 * @returns The warning text.
 */
export function buildTrialQuotaWarningNotice(input: {
    readonly used: number;
    readonly limit: number;
    readonly plansUrl: string;
    readonly panelUrl: string;
}): string {
    return `Ojo: ya usaste ${input.used} de las ${input.limit} consultas de WhatsApp de tu prueba. Para seguir usándome después, ${trialPlansOffer(input)}. ${panelFallbackLine(input)}`;
}

/**
 * Warning sent once per period when a person with BOTH a trial and a monthly
 * quota reaches 80% of the total (HOS-2783 spec 6.7). Says how many are left in
 * total; the per-term breakdown lives in the panel.
 *
 * HOS-2995: when the monthly term still has quota the way forward is the
 * monthly one (add-ons + plans); otherwise the trial one (plans, no add-ons).
 * Both close with the panel.
 *
 * @param input - `used` (including this one), `limit` (total) and `remaining`.
 *   `monthlyHasQuota`: the monthly term still has quota. `addonsUrl`, `plansUrl`
 *   and `panelUrl`: absolute URLs.
 * @returns The warning text.
 */
export function buildMixedQuotaWarningNotice(input: {
    readonly used: number;
    readonly limit: number;
    readonly remaining: number;
    readonly monthlyHasQuota: boolean;
    readonly addonsUrl: string;
    readonly plansUrl: string;
    readonly panelUrl: string;
}): string {
    const head = `Ojo: ya usaste ${input.used} de tus ${input.limit} consultas de WhatsApp. Te quedan ${input.remaining}.`;
    const way = input.monthlyHasQuota
        ? `Para no quedarte sin respuesta, podés ${monthlyUpgradeOptions(input)}.`
        : `Para seguir usándome después, ${trialPlansOffer(input)}.`;
    return `${head} ${way} ${panelFallbackLine(input)}`;
}
