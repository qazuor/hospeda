/**
 * Helpers for the anonymous guest conversation thread
 * (`/{lang}/guest/messages/{token}/`), which renders on the server (HOS-2779).
 *
 * @module lib/guest-thread
 */

import { MARKET_TIMEZONE } from '@repo/utils';
import type { SupportedLocale } from '@/lib/i18n';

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
        timeZone: MARKET_TIMEZONE
    });
}

/**
 * Whether to show "read by the host". It describes the guest's own last
 * message, so it only applies when that is the newest message: under a host
 * reply it would read as the host having read their own words.
 *
 * @param params.messages - Thread messages, oldest first.
 * @param params.lastReadAtByOwner - When the host last read, if ever.
 * @param params.isLatestPage - Whether these are the thread's newest messages (no cursor).
 * @returns `true` when the receipt belongs under the last message.
 */
export function shouldShowOwnerReadReceipt({
    messages,
    lastReadAtByOwner,
    isLatestPage = true
}: {
    readonly messages: readonly { readonly senderType?: string; readonly createdAt: string }[];
    readonly lastReadAtByOwner: string | null | undefined;
    /** `false` on an older-messages page: its newest message is not the thread's newest. */
    readonly isLatestPage?: boolean;
}): boolean {
    if (!lastReadAtByOwner || !isLatestPage) return false;
    const newest = [...messages]
        .reverse()
        .find((m) => (m.senderType ?? '').toLowerCase() !== 'system');
    if (!newest || (newest.senderType ?? '').toLowerCase() !== 'guest') return false;
    return new Date(lastReadAtByOwner) >= new Date(newest.createdAt);
}
