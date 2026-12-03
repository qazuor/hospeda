/**
 * Conversation email links (HOS-2769)
 *
 * The single place that turns a conversation into the web URL an email button
 * points at. Each builder mirrors one page under `apps/web/src/pages/[lang]/`;
 * `apps/api/test/cron/conversation-email-urls.test.ts` fails if a builder points at
 * a path with no page behind it.
 *
 * Before this module the notification cron linked to `/es/mensajes/{id}` and
 * `/guest/messages/{id}`, neither of which exists, so every "Ver conversación"
 * button opened a 404.
 *
 * @module cron/jobs/conversation-email-urls
 */

import { z } from 'zod';

/** Locales the web app serves under `/{lang}/`. */
const SUPPORTED_LOCALES = ['es', 'en', 'pt'] as const;

/** Locale used when the conversation has none, or an unknown one. */
const DEFAULT_LOCALE = 'es';

/** A locale the web app serves. */
export type ConversationEmailLocale = (typeof SUPPORTED_LOCALES)[number];

const LocaleSchema = z.enum(SUPPORTED_LOCALES);

/**
 * Narrows a stored locale to one the web app serves, falling back to `es`.
 *
 * @param input - `{ locale }`, the raw value stored on the conversation.
 * @returns `{ locale }`, always a served locale.
 */
export function resolveConversationEmailLocale(input: {
    readonly locale: string | null | undefined;
}): { readonly locale: ConversationEmailLocale } {
    const parsed = LocaleSchema.safeParse(input.locale);
    return { locale: parsed.success ? parsed.data : DEFAULT_LOCALE };
}

/** Who the email goes to, which decides the page the button opens. */
export type ConversationEmailAudience = 'owner' | 'registered-guest' | 'anonymous-guest';

/** Input for {@link buildConversationEmailUrl}. */
export interface BuildConversationEmailUrlInput {
    /** `HOSPEDA_SITE_URL`, with or without a trailing slash. */
    readonly siteUrl: string;
    /** Raw locale stored on the conversation. */
    readonly locale: string | null | undefined;
    readonly audience: ConversationEmailAudience;
    readonly conversationId: string;
}

/**
 * Builds the URL a conversation email button opens.
 *
 * - `owner` → the host inbox thread, `/{lang}/mi-cuenta/consultas-propietario/{id}/`.
 * - `registered-guest` → the guest inbox thread, `/{lang}/mi-cuenta/consultas/{id}/`.
 * - `anonymous-guest` → `/{lang}/guest/messages/request-access/`. The thread page
 *   needs the raw access token, which is never persisted (only its hash is), so
 *   a cron cannot link to it. The guest enters their email there and receives a
 *   fresh magic link.
 *
 * @param input - See {@link BuildConversationEmailUrlInput}.
 * @returns `{ url }`, absolute.
 */
export function buildConversationEmailUrl(input: BuildConversationEmailUrlInput): {
    readonly url: string;
} {
    const base = input.siteUrl.replace(/\/+$/, '');
    const { locale } = resolveConversationEmailLocale({ locale: input.locale });
    const id = encodeURIComponent(input.conversationId);

    switch (input.audience) {
        case 'owner':
            return { url: `${base}/${locale}/mi-cuenta/consultas-propietario/${id}/` };
        case 'registered-guest':
            return { url: `${base}/${locale}/mi-cuenta/consultas/${id}/` };
        case 'anonymous-guest':
            return { url: `${base}/${locale}/guest/messages/request-access/` };
    }
}
