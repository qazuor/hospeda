/**
 * @file sanitize-tracked-url.ts
 * @description The ONE sanitizer every URL and referrer passes through before it
 * reaches Umami (HOS-3216 security review; supersedes HOS-2765's
 * `stripReceiptToken`).
 *
 * Why it matters: in the `all` tracking mode visitors who never consented are
 * measured, so a credential, an email or free text sitting in a query string
 * (password reset, email verification, unsubscribe and notice tokens, signed
 * receipts, the newsletter confirmation page, payment-provider return params,
 * the owner FAQ prefill `pregunta`/`respuesta`/`mensaje`, the contact form
 * `message`, OAuth `error_description` and any unknown `error`, `referral`) would be stored in
 * Umami for people who never agreed to anything. The same holds for the
 * `referrer`, which carries the previous page's full URL.
 *
 * It is a DENYLIST: the web has dozens of legitimate listing filters (`page`,
 * `sortBy`, `minPrice`, `destinationId`, ...), and an allowlist would silently
 * drop new ones from the stats. `q` (the search term) is KEPT on purpose: it is
 * normal analytics and the listing search is public content, not personal data.
 * The list is exported, and a guard test (`query-param-inventory.guard.test.ts`)
 * forces every query param the web reads to be either stripped here or on an
 * explicit allowed list with a reason. The URL fragment is always dropped (OAuth
 * fragments carry tokens and no analytics report reads it).
 *
 * Note: the URL is re-serialised, so a `%20` in the query comes out as `+`.
 * Both decode to a space; only the raw string differs.
 *
 * Applied at two points so no call path can skip it: the pageview builder
 * (`umami-pageview.ts`) and the tracker's `data-before-send` hook
 * (`umami-before-send.ts`), which sees EVERY request (pageview, event,
 * identify).
 */

/**
 * The only values of `error` that reach Umami: machine codes of a failed sign-in,
 * sign-up, verification or password reset. Anything else under that name (free
 * text, an email, a provider message) is dropped. Matched exactly, case included.
 */
export const TRACKED_ERROR_CODES: readonly string[] = [
    // OAuth provider codes (RFC 6749) and the sign-in banner keys (`auth-ui.signIn.errors.oauth`).
    'access_denied',
    'invalid_request',
    'invalid_scope',
    'redirect_uri_mismatch',
    'server_error',
    'temporarily_unavailable',
    'unauthorized_client',
    'unsupported_response_type',
    'oauth_state_mismatch',
    'unknown',
    // Hospeda: Google sign-in on an account that still has to be claimed.
    'account_unclaimed',
    // Better Auth OAuth callback.
    'account_already_linked_to_different_user',
    'account_not_linked',
    'banned',
    'email_does_not_match',
    'email_not_found',
    'email_not_verified',
    'internal_server_error',
    'invalid_code',
    'issuer_mismatch',
    'issuer_missing',
    'no_callback_url',
    'no_code',
    'nonce_binding_missing',
    'oauth_provider_not_found',
    'signup_disabled',
    'state_invalid',
    'state_mismatch',
    'state_not_found',
    'unable_to_create_session',
    'unable_to_create_user',
    'unable_to_get_user_info',
    'unable_to_link_account',
    'unable_to_update_account',
    // Better Auth email verification and password reset redirects.
    'INVALID_TOKEN',
    'INVALID_USER',
    'TOKEN_EXPIRED',
    'USER_NOT_FOUND'
] as const;

const TRACKED_ERRORS = new Set(TRACKED_ERROR_CODES);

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
    // OAuth authorization requests (MCP clients reach /auth/signin and
    // /auth/consent with them) may carry the user's email as a login hint.
    'login_hint',
    'phone',
    'referral',
    // Visitor location.
    'latitude',
    'longitude',
    'lat',
    'lng',
    'long',
    'lon',
    // Feedback widget / error reports: free text, stacks and the reported URL.
    'url',
    'description',
    'title',
    'stack',
    // Free text typed by a person or prefilled from an owner/contact flow.
    'pregunta',
    'respuesta',
    'mensaje',
    'message',
    // OAuth error responses echo provider text. `error` survives only with a
    // value in TRACKED_ERROR_CODES.
    'error',
    'error_description',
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
/**
 * Defence in depth for a param nobody listed: drop it when its DECODED value
 * is an absolute http(s) URL (it can carry anything) or looks like a query
 * string that names a denied param (`a=1&token=x`).
 */
function hasRiskyValue(value: string): boolean {
    if (/^https?:\/\//i.test(value.trim())) return true;
    if (!value.includes('=')) return false;
    return value.split(/[&?;]/).some((pair) => {
        const name = pair.split('=')[0]?.trim().toLowerCase() ?? '';
        return (
            pair.includes('=') &&
            (DENIED.has(name) || DENIED_QUERY_PARAM_FRAGMENTS.some((f) => name.includes(f)))
        );
    });
}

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
        for (const [name, value] of [...parsed.searchParams.entries()]) {
            const lower = name.toLowerCase();
            // `delete` removes every occurrence, so one unknown value drops them all.
            if (lower === 'error' && TRACKED_ERRORS.has(value)) continue;
            if (
                DENIED.has(lower) ||
                DENIED_QUERY_PARAM_FRAGMENTS.some((f) => lower.includes(f)) ||
                hasRiskyValue(value)
            ) {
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
