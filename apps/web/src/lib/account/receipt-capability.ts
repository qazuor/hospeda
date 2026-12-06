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

/**
 * Budget shared by EVERY request that arrives without a trusted visitor IP. Without
 * an IP no caller can be told apart, so one conservative bucket protects the route
 * instead of skipping the limit. It is deliberately above the per-IP budget so a
 * couple of real recipients cannot exhaust it alone.
 */
export const RECEIPT_CAPABILITY_NO_IP_LIMIT = { requests: 60, windowMs: 60_000 } as const;

const NO_IP_KEY = '__no-trusted-ip__';

const hits = new Map<string, { count: number; resetAt: number }>();

/**
 * Fixed-window limiter by visitor IP, in memory (one web process).
 *
 * TRUSTED-EDGE ASSUMPTION: the IP comes from `extractVisitorIp`, which reads only
 * `cf-connecting-ip`. That identifies the visitor ONLY because Cloudflare overwrites
 * the header on every request and the origin is reachable through it alone. A client
 * that could reach the origin directly could choose any value, so this limiter is a
 * best-effort throttle, never a security boundary: the token itself (256 bits, hashed,
 * single-receipt) is. The API keeps its own limit, keyed on the route.
 *
 * With no IP header every request shares one conservative bucket
 * ({@link RECEIPT_CAPABILITY_NO_IP_LIMIT}) instead of skipping the limit.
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
    const key = ip ?? NO_IP_KEY;
    const limit = ip ? RECEIPT_CAPABILITY_LIMIT : RECEIPT_CAPABILITY_NO_IP_LIMIT;
    const entry = hits.get(key);
    if (!entry || entry.resetAt <= now) {
        if (hits.size > 10_000) hits.clear();
        hits.set(key, { count: 1, resetAt: now + limit.windowMs });
        return false;
    }
    entry.count += 1;
    return entry.count > limit.requests;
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
        `<!doctype html><html lang="${locale}"><head><meta charset="utf-8"><meta name="robots" content="noindex"><meta name="viewport" content="width=device-width,initial-scale=1"><title>${escaped}</title></head><body><p>${escaped}</p></body></html>`,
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
    unsupportedLocale = false,
    ip,
    fetchImpl
}: {
    readonly receiptId: string;
    readonly token: string;
    readonly locale: SupportedLocale;
    /** The path named a language this site does not serve: always the same 404. */
    readonly unsupportedLocale?: boolean;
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
        !unsupportedLocale && isReceiptId({ value: receiptId }) && token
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
