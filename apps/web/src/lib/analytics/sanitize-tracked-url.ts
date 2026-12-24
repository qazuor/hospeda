/**
 * @file sanitize-tracked-url.ts
 * @description The ONE sanitizer every URL and referrer passes through before it
 * reaches Umami (HOS-3216 security review; supersedes HOS-2765's
 * `stripReceiptToken`).
 *
 * Why it matters: in the `all` tracking mode visitors who never consented are
 * measured, so a credential or an email sitting in a query string (password
 * reset, email verification, unsubscribe and notice tokens, signed receipts,
 * the newsletter confirmation page, payment-provider return params) would be
 * stored in Umami for people who never agreed to anything. The same holds for
 * the `referrer`, which carries the previous page's full URL.
 *
 * It is a DENYLIST: the web has dozens of legitimate listing filters (`page`,
 * `q`, `sortBy`, `minPrice`, `destinationId`, ...), and an allowlist would
 * silently drop new ones from the stats. The list is exported so a test
 * enumerates it, and the URL fragment is always dropped (OAuth fragments carry
 * tokens and no analytics report reads it).
 *
 * Applied at two points so no call path can skip it: the pageview builder
 * (`umami-pageview.ts`) and the tracker's `data-before-send` hook
 * (`umami-before-send.ts`), which sees EVERY request (pageview, event,
 * identify).
 */

/**
 * Query parameters removed from every tracked URL and referrer. Lowercase:
 * matching is case-insensitive.
 */
export const DENIED_QUERY_PARAMS: readonly string[] = [
    // Credentials and capabilities (reset, verify, unsubscribe, notices, receipts).
    'token',
    't',
    'code',
    'key',
    'signature',
    'sig',
    'claim',
    'lead',
    'secret',
    'password',
    'pass',
    'pwd',
    'otp',
    'auth',
    'jwt',
    'access_token',
    'id_token',
    'refresh_token',
    'api_key',
    'apikey',
    'session',
    'sessionid',
    'state',
    // Personal data.
    'email',
    'phone',
    'acceso',
    // Where to go next: can embed another URL that carries one of the above.
    'returnurl',
    'callbackurl',
    'redirect',
    'next',
    // Payment provider return params (ids that identify a charge or a payer).
    'preapproval_id',
    'payment_id',
    'collection_id',
    'external_reference',
    'merchant_order_id'
];

const DENIED = new Set(DENIED_QUERY_PARAMS);

/**
 * Fail-safe for a param nobody listed yet: any name CONTAINING one of these
 * (case-insensitive) is dropped too, so `reset_token`, `claimId` or `x-signature`
 * cannot slip through.
 */
export const DENIED_QUERY_PARAM_FRAGMENTS: readonly string[] = [
    'token',
    'secret',
    'claim',
    'password',
    'signature'
];

/** Replacement for a credential path segment. */
export const REDACTED_PATH_SEGMENT = ':token';

/**
 * Routes whose LAST dynamic path segment is a credential. `prefix` is the
 * static path (after the optional locale) and the next segment is redacted,
 * unless it is one of the static `except` pages. Every dynamic route in
 * `src/pages` named `[token]` must have a rule here (guard test).
 */
export const TOKEN_PATH_RULES: readonly {
    readonly prefix: readonly string[];
    readonly except: readonly string[];
}[] = [
    { prefix: ['guest', 'messages'], except: ['request-access', 'verify-expired'] },
    { prefix: ['grupo'], except: [] }
];

const LOCALES = new Set(['es', 'en', 'pt']);

/** Redacts the credential segment of a token route, with or without locale prefix. */
function redactTokenPath(pathname: string): string {
    const segments = pathname.split('/');
    // segments[0] is '' for a leading slash.
    const start = LOCALES.has(segments[1] ?? '') ? 2 : 1;
    for (const rule of TOKEN_PATH_RULES) {
        const matches = rule.prefix.every((part, i) => segments[start + i] === part);
        const index = start + rule.prefix.length;
        const value = segments[index];
        if (matches && value && !rule.except.includes(value)) {
            segments[index] = REDACTED_PATH_SEGMENT;
            break;
        }
    }
    return segments.join('/');
}
const PLACEHOLDER_ORIGIN = 'https://hospeda.invalid';

/**
 * Removes credential and PII query params, and the fragment, from a URL.
 *
 * @param input.url - Absolute URL or a path with optional query, as the tracker sends it.
 * @returns The same shape (absolute stays absolute, a path stays a path) without the
 *   denied params. An empty string for input that cannot be parsed, never the original.
 */
export function sanitizeTrackedUrl({ url }: { readonly url: string }): string {
    if (url === '') return url;
    try {
        const parsed = new URL(url, PLACEHOLDER_ORIGIN);
        for (const name of [...parsed.searchParams.keys()]) {
            const lower = name.toLowerCase();
            if (DENIED.has(lower) || DENIED_QUERY_PARAM_FRAGMENTS.some((f) => lower.includes(f))) {
                parsed.searchParams.delete(name);
            }
        }
        parsed.pathname = redactTokenPath(parsed.pathname);
        parsed.hash = '';
        return /^[a-z][a-z0-9+.-]*:\/\//i.test(url)
            ? parsed.toString()
            : `${parsed.pathname}${parsed.search}`;
    } catch {
        return '';
    }
}
