/**
 * Bot copy for the WhatsApp assistant (HOS-2185 spec 8). Rioplatense Spanish
 * (voseo), short. Tasks that need more copy add their own constants here.
 *
 * @module whatsapp/copy
 */

/** Fixed texts the bot sends without calling the model. */
export const WHATSAPP_COPY = {
    /** Reply to an image, audio, sticker or any other non-text message. */
    nonText: 'Por ahora solo puedo leer texto. Escribime tu consulta y te ayudo.',
    /** Reply when something failed on our side while handling a message. */
    internalFailure: 'Uy, tuve un problema de mi lado. Probá de nuevo en un ratito.',
    /** One apology after the retry cap, when the message could not be answered. */
    apology: 'Perdoná, no pude responder tu mensaje. ¿Me lo mandás de nuevo?',
    /** Confirmation after a link code bound the sender's number (spec 6.4 step 3). */
    linkConfirmed:
        '¡Listo! Vinculé este número con tu cuenta de Hospeda. Ya podés escribirme tus consultas.',
    /** The code was unknown, expired or already used. */
    linkInvalidCode:
        'Ese código no es válido o ya venció. Generá uno nuevo desde tu panel de Hospeda y mandámelo de nuevo.',
    /** The account or the number already has an active link. */
    linkConflict:
        'No pude vincular este número: tu cuenta o este número ya están vinculados. Si querés cambiarlo, desvinculá primero desde tu panel de Hospeda.',
    /** Sent once per window when a sender tried too many codes. */
    linkTooManyAttempts:
        'Probaste demasiados códigos. Esperá una hora y generá uno nuevo desde tu panel de Hospeda.',
    /** Title of the confirm button of a write preview (Meta limit: 20 characters). */
    confirmSendTitle: 'Enviar',
    /** Title of the cancel button of a write preview (Meta limit: 20 characters). */
    confirmCancelTitle: 'Cancelar',
    /** Closing question of every write preview. */
    confirmQuestion: '¿Lo confirmás?',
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

/**
 * Reply to a number with no active link (spec 6.4 step 5): explains how to link
 * and points at the panel.
 *
 * @param input - `panelUrl`: absolute URL of the assistant panel page.
 * @returns The reply text.
 */
export function buildUnlinkedNotice(input: { readonly panelUrl: string }): string {
    return `Hola, soy el asistente de Hospeda. Para usarme tenés que vincular este número con tu cuenta: entrá a ${input.panelUrl}, tocá "Vincular" y mandame el código que te muestro.`;
}

/**
 * Preview of a reply to a guest inquiry (spec 6.6, 8): names the listing and
 * quotes the owner's text verbatim.
 *
 * @param input - `listingName` (`null` when the listing no longer exists) and the owner's literal `text`.
 * @returns The preview shown before the Enviar / Cancelar buttons.
 */
export function buildReplyInquiryPreview(input: {
    readonly listingName: string | null;
    readonly text: string;
}): string {
    const where = input.listingName ? ` de "${input.listingName}"` : '';
    return `Respuesta a la consulta${where}.\nSe va a enviar: '${input.text}'\n\n${WHATSAPP_COPY.confirmQuestion}`;
}

/**
 * Preview of any other write (spec 6.6, 8): the action, the listing it
 * affects when known, and one line per change.
 *
 * @param input - Tool `title`, optional `listingName` and the `lines` that show the new values.
 * @returns The preview shown before the Enviar / Cancelar buttons.
 */
export function buildWritePreviewText(input: {
    readonly title: string;
    readonly listingName: string | null;
    readonly lines: readonly string[];
}): string {
    const where = input.listingName ? ` en "${input.listingName}"` : '';
    const body = input.lines.map((line) => `• ${line}`).join('\n');
    return `${input.title}${where}:\n${body}\n\n${WHATSAPP_COPY.confirmQuestion}`;
}
