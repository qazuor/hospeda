/**
 * Helpers for the anonymous guest conversation thread
 * (`/{lang}/guest/messages/{token}/`), which renders on the server (HOS-2779).
 *
 * @module lib/guest-thread
 */

import type { SupportedLocale } from '@/lib/i18n';

/** Market time zone. The SSR process runs in UTC, so it must be passed explicitly. */
const MARKET_TIME_ZONE = 'America/Argentina/Buenos_Aires';

const INTL_LOCALE: Readonly<Record<SupportedLocale, string>> = {
    es: 'es-AR',
    en: 'en-US',
    pt: 'pt-BR'
};

/**
 * Formats a thread date and time in Argentina time.
 *
 * @param params.iso - ISO timestamp.
 * @param params.locale - Page locale.
 * @returns The formatted date, or the input when it is not a valid date.
 */
export function formatGuestThreadDate({
    iso,
    locale
}: {
    readonly iso: string;
    readonly locale: SupportedLocale;
}): string {
    const date = new Date(iso);
    if (Number.isNaN(date.getTime())) return iso;
    return date.toLocaleString(INTL_LOCALE[locale], {
        day: '2-digit',
        month: 'short',
        year: 'numeric',
        hour: '2-digit',
        minute: '2-digit',
        timeZone: MARKET_TIME_ZONE
    });
}

/**
 * Whether to show "read by the host". It describes the guest's own last
 * message, so it only applies when that is the newest message: under a host
 * reply it would read as the host having read their own words.
 *
 * @param params.messages - Thread messages, oldest first.
 * @param params.lastReadAtByOwner - When the host last read, if ever.
 * @returns `true` when the receipt belongs under the last message.
 */
export function shouldShowOwnerReadReceipt({
    messages,
    lastReadAtByOwner
}: {
    readonly messages: readonly { readonly senderType?: string; readonly createdAt: string }[];
    readonly lastReadAtByOwner: string | null | undefined;
}): boolean {
    if (!lastReadAtByOwner) return false;
    const newest = [...messages]
        .reverse()
        .find((m) => (m.senderType ?? '').toLowerCase() !== 'system');
    if (!newest || (newest.senderType ?? '').toLowerCase() !== 'guest') return false;
    return new Date(lastReadAtByOwner) >= new Date(newest.createdAt);
}
