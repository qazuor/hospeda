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
    apology: 'Perdoná, no pude responder tu mensaje. ¿Me lo mandás de nuevo?'
} as const;
