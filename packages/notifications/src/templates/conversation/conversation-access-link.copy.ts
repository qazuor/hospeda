/**
 * Localized copy of the conversation access-link email (HOS-2779). The other
 * conversation emails are Spanish-only; this one is localized end to end because
 * the service already passes the guest's effective locale.
 *
 * @module templates/conversation/conversation-access-link.copy
 */

/** Locales the access-link email is written in. */
export type ConversationAccessLinkLocale = 'es' | 'en' | 'pt';

/** Every localized string of the access-link email. */
export interface ConversationAccessLinkCopy {
    readonly subject: string;
    readonly previewText: string;
    readonly heading: string;
    /** Greeting; `{name}` is replaced by the guest name. */
    readonly greeting: string;
    /** Intro; `{accommodation}` marks where the bold accommodation name goes. */
    readonly intro: readonly [before: string, after: string];
    readonly button: string;
    readonly privateNote: string;
    readonly ignoreNote: string;
}

/** Copy per locale. */
export const CONVERSATION_ACCESS_LINK_COPY: Readonly<
    Record<ConversationAccessLinkLocale, ConversationAccessLinkCopy>
> = {
    es: {
        subject: 'Tu enlace de acceso a la conversación — Hospeda',
        previewText: 'Tu enlace de acceso a la conversación — Hospeda',
        heading: 'Tu enlace de acceso',
        greeting: 'Hola {name},',
        intro: [
            'Pediste volver a tu conversación sobre ',
            '. Usá el botón para abrirla y ver los mensajes o responder.'
        ],
        button: 'Ver mi conversación',
        privateNote: 'Este enlace es personal. No lo compartas: da acceso a tu conversación.',
        ignoreNote: 'Si no pediste este enlace, podés ignorar este mensaje con tranquilidad.'
    },
    en: {
        subject: 'Your link to the conversation — Hospeda',
        previewText: 'Your link to the conversation — Hospeda',
        heading: 'Your access link',
        greeting: 'Hi {name},',
        intro: [
            'You asked to get back to your conversation about ',
            '. Use the button to open it, read the messages or reply.'
        ],
        button: 'View my conversation',
        privateNote:
            'This link is personal. Do not share it: it gives access to your conversation.',
        ignoreNote: 'If you did not ask for this link, you can safely ignore this message.'
    },
    pt: {
        subject: 'Seu link de acesso à conversa — Hospeda',
        previewText: 'Seu link de acesso à conversa — Hospeda',
        heading: 'Seu link de acesso',
        greeting: 'Olá {name},',
        intro: [
            'Você pediu para voltar à sua conversa sobre ',
            '. Use o botão para abri-la, ler as mensagens ou responder.'
        ],
        button: 'Ver minha conversa',
        privateNote: 'Este link é pessoal. Não o compartilhe: ele dá acesso à sua conversa.',
        ignoreNote: 'Se você não pediu este link, pode ignorar esta mensagem com tranquilidade.'
    }
};
