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
        'Probaste demasiados códigos. Esperá una hora y generá uno nuevo desde tu panel de Hospeda.'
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
