/**
 * @file receipt-capability.ts
 * @description Answers the emailed «Ver recibo» link (HOS-2765) from the middleware,
 * BEFORE the session and every account gate.
 *
 * The token in `?t=` is the only credential. A request that carries a `t` param is a
 * capability request and is decided here and nowhere else:
 *
 * - the token opens the receipt: the PDF, `200`;
 * - anything the API refuses (unknown, altered, expired, revoked, another receipt's,
 *   malformed, empty): a localized `404`, whether or not there is a session. The
 *   session never rescues a rejected link and never redirects it to sign in;
 * - the API could not answer: a `503` that says so, never the «not found» of a
 *   rejected link.
 *
 * Every outcome is `private, no-store` and `no-referrer`, and the token never appears
 * in a redirect. No session is read, created or extended.
 */

import { createTranslations, type SupportedLocale } from '@/lib/i18n';
import { isReceiptId, openReceiptPdfWithToken } from './receipt-direct';

/** Requests per visitor IP and window on the capability URL. */
export const RECEIPT_CAPABILITY_LIMIT = { requests: 20, windowMs: 60_000 } as const;

const hits = new Map<string, { count: number; resetAt: number }>();

/**
 * Fixed-window limiter by trusted visitor IP, in memory (one web process). The API
 * keeps its own per-IP limit for direct callers. Without a trusted IP nothing is
 * limited here: a shared bucket would let one client lock everybody out.
 *
 * @param params.ip - The trusted visitor IP, or `undefined`.
 * @param params.now - Current epoch ms.
 * @returns `true` when the request is over the limit.
 */
export function isReceiptCapabilityRateLimited({
    ip,
    now
}: {
    readonly ip: string | undefined;
    readonly now: number;
}): boolean {
    if (!ip) return false;
    const entry = hits.get(ip);
    if (!entry || entry.resetAt <= now) {
        if (hits.size > 10_000) hits.clear();
        hits.set(ip, { count: 1, resetAt: now + RECEIPT_CAPABILITY_LIMIT.windowMs });
        return false;
    }
    entry.count += 1;
    return entry.count > RECEIPT_CAPABILITY_LIMIT.requests;
}

/** Test helper: forgets every counted request. */
export function resetReceiptCapabilityRateLimit(): void {
    hits.clear();
}

const PRIVATE_HEADERS = {
    'Cache-Control': 'private, no-store',
    'Referrer-Policy': 'no-referrer',
    'X-Robots-Tag': 'noindex, nofollow'
} as const;

function htmlPage({
    status,
    locale,
    message
}: {
    readonly status: 404 | 429 | 503;
    readonly locale: SupportedLocale;
    readonly message: string;
}): Response {
    const escaped = message.replace(/[&<>"']/g, (c) => `&#${c.charCodeAt(0)};`);
    return new Response(
        `<!doctype html><html lang="${locale}"><head><meta charset="utf-8"><meta name="robots" content="noindex"><meta name="viewport" content="width=device-width,initial-scale=1"><title>${escaped}</title></head><body style="font-family:system-ui,sans-serif;max-width:32rem;margin:4rem auto;padding:0 1rem"><p>${escaped}</p></body></html>`,
        {
            status,
            headers: {
                ...PRIVATE_HEADERS,
                'Content-Type': 'text/html; charset=utf-8',
                'Content-Security-Policy': "default-src 'none'; style-src 'unsafe-inline'"
            }
        }
    );
}

/**
 * Decides one capability request.
 *
 * @param params.receiptId - The id segment of the path (not yet validated).
 * @param params.token - The raw `t` value (may be empty or malformed).
 * @param params.locale - The path locale, for the message.
 * @param params.ip - The trusted visitor IP, when there is one.
 * @param params.fetchImpl - Injected `fetch`, for tests.
 * @returns The final response; never throws.
 */
export async function answerReceiptCapabilityRequest({
    receiptId,
    token,
    locale,
    ip,
    fetchImpl
}: {
    readonly receiptId: string;
    readonly token: string;
    readonly locale: SupportedLocale;
    readonly ip: string | undefined;
    readonly fetchImpl?: typeof fetch;
}): Promise<Response> {
    const { t } = createTranslations(locale);
    if (isReceiptCapabilityRateLimited({ ip, now: Date.now() })) {
        return htmlPage({
            status: 429,
            locale,
            message: t('account.subscription.receipts.page.error')
        });
    }
    const outcome =
        isReceiptId({ value: receiptId }) && token
            ? await openReceiptPdfWithToken({
                  receiptId,
                  token,
                  ...(fetchImpl ? { fetchImpl } : {})
              })
            : ({ kind: 'notFound' } as const);
    if (outcome.kind === 'pdf') {
        for (const [name, value] of Object.entries(PRIVATE_HEADERS)) {
            outcome.response.headers.set(name, value);
        }
        return outcome.response;
    }
    if (outcome.kind === 'error') {
        return htmlPage({
            status: 503,
            locale,
            message: t('account.subscription.receipts.page.error')
        });
    }
    // `notFound`, and `signIn` (which the public route never answers): one «not found».
    return htmlPage({
        status: 404,
        locale,
        message: t('account.subscription.receipts.page.notFound')
    });
}
