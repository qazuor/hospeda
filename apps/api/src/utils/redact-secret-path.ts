/**
 * Redaction of credentials that travel inside a request path (HOS-2754).
 *
 * Some third-party webhooks cannot send an auth header, so their shared secret
 * lives in the URL itself (Brevo's free plan: `POST /api/v1/public/webhooks/brevo/<secret>`).
 * Every sink that writes the request path or URL (the access log, error logs,
 * the request-context store that feeds `app_log_entries`, the metrics store and
 * Sentry) must pass it through {@link redactSecretPaths} first, or the secret
 * lands in plain text wherever those sinks end up.
 *
 * Matching is anchored on the route TEMPLATE, segment by segment: a value is
 * only rewritten where the literal segments of a registered route appear in
 * order, and only the parameter segments of that route are replaced. A generic
 * "long hex segment" regex would also swallow ids and slugs of unrelated paths.
 *
 * What this cannot reach: the Coolify/Traefik proxy and Cloudflare log the URL
 * before the request gets here.
 *
 * @module utils/redact-secret-path
 */

import { ADMIN_AUTH_BASE_PATH, WEB_AUTH_BASE_PATH } from '@repo/config';

/** The text that replaces a secret path segment. */
export const REDACTED_SEGMENT = '[redacted]' as const;

/**
 * Full route templates whose `:param` segments carry a credential. EVERY
 * parameter of a template listed here is treated as secret and redacted.
 *
 * Add a route here when it authenticates with a secret in its path.
 */
export const SECRET_PATH_ROUTE_TEMPLATES: readonly string[] = [
    /** Brevo newsletter/transactional event webhook (`routes/webhooks/brevo.ts`). */
    '/api/v1/public/webhooks/brevo/:token',
    /**
     * Emailed receipt link (HOS-2765). The id is not a credential, but redacting it
     * makes every sink and the rate-limit store key see ONE route, so a caller cannot
     * get a fresh bucket per receipt id.
     */
    '/api/v1/public/billing-subscription/receipts/:receiptId/pdf',
    /** Owner iCal feed (HOS-2588). The token (with its `.ics` suffix) IS the credential. */
    '/api/v1/public/calendar-exports/:tokenFile',
    /**
     * Better Auth's password-reset redirect (HOS-3137): `GET <auth base>/reset-password/:token`
     * carries the reset token in the path.
     */
    `${WEB_AUTH_BASE_PATH}/reset-password/:token`,
    `${ADMIN_AUTH_BASE_PATH}/reset-password/:token`
] as const;

/**
 * A parameter segment ends at the next path separator, query, fragment, or any
 * character that cannot appear unencoded in a URL path (whitespace, quotes,
 * angle brackets). That keeps a match inside one path segment even when the
 * path is embedded in a longer log message. `:` is legal inside a segment, so a
 * colon glued to the secret is redacted with it: over-redacting beats leaking.
 */
const PARAM_SEGMENT_PATTERN = '[^/?#\\s"\'`<>]+';

const escapeRegExp = (text: string): string => text.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');

interface CompiledSecretRoute {
    readonly pattern: RegExp;
    /** Index (in the template's `/`-split segments) of every segment to redact. */
    readonly secretSegmentIndexes: readonly number[];
}

/**
 * Compiles a template into a case-insensitive pattern that tolerates repeated
 * slashes between segments. Neither form routes to the handler, but a request
 * sent with them (a typo in the provider's dashboard, say) still carries the
 * secret into the access log, so it is redacted too.
 */
const compileTemplate = (template: string): CompiledSecretRoute => {
    const segments = template.split('/');
    const secretSegmentIndexes: number[] = [];
    const source = segments
        .map((segment, index) => {
            if (segment.startsWith(':')) {
                secretSegmentIndexes.push(index);
                return PARAM_SEGMENT_PATTERN;
            }
            return escapeRegExp(segment);
        })
        .join('/+');
    return { pattern: new RegExp(source, 'gi'), secretSegmentIndexes };
};

const COMPILED_ROUTES: readonly CompiledSecretRoute[] =
    SECRET_PATH_ROUTE_TEMPLATES.map(compileTemplate);

/**
 * Control characters (C0, DEL, C1) and the Unicode line/paragraph separators.
 * A decoded value can carry them from `%0A`-style escapes; written raw they
 * would forge log lines.
 */
// biome-ignore lint/suspicious/noControlCharactersInRegex: matching them is the point.
const CONTROL_CHARACTERS = /[\u0000-\u001f\u007f-\u009f\u2028\u2029]/g;

/** Re-encodes control characters so a decoded value cannot inject log lines. */
const encodeControlCharacters = (value: string): string =>
    value.replace(CONTROL_CHARACTERS, (char) => encodeURIComponent(char));

/**
 * Query parameters whose VALUE is a credential (HOS-3019, HOS-3137). Meta's webhook
 * handshake sends `hub.verify_token` in the query string of
 * `GET /api/v1/webhooks/whatsapp`; the value is the shared secret we configured.
 * Meta also repeats every `hub.*` param as `hub_*` in the same URL (observed in
 * production, 2026-12-15), so the token arrives twice and both copies are listed.
 * (`hub.challenge` is an echoed nonce, not a credential.) Names are matched
 * case-insensitively, as a whole name, and only right after `?` or `&`.
 */
export const SECRET_QUERY_PARAMS: readonly string[] = [
    'hub.verify_token',
    'hub_verify_token',
    /**
     * HOS-3137. A bare `token` is the credential of every token-in-query route:
     * `GET /api/v1/public/auth/reset-password/check?token=` (password reset),
     * Better Auth's `GET /api/auth/verify-email?token=` and magic-link verify, and
     * the newsletter confirm/unsubscribe links (`routes/newsletter/public`).
     * Matched on the name alone so a new token-in-query route is covered by default.
     */
    'token',
    /** OAuth authorization code and token params (Better Auth `/api/auth/callback/:provider`, MCP OAuth). */
    'code',
    'access_token',
    'id_token',
    'refresh_token',
    'client_secret'
] as const;

const SECRET_QUERY_PATTERN = new RegExp(
    `([?&](?:${SECRET_QUERY_PARAMS.map(escapeRegExp).join('|')})=)[^&#\\s"'\`<>]*`,
    'gi'
);

/**
 * Query parameters that contain private data only on a specific route.
 *
 * Keep route-scoped names such as `q` out of {@link SECRET_QUERY_PARAMS}: the
 * same name is a harmless search term on many other routes.
 */
export const PRIVATE_QUERY_PARAMS_BY_ROUTE: readonly {
    readonly template: string;
    readonly params: readonly string[];
}[] = [
    {
        template: '/api/v1/admin/commercial-proposals',
        params: ['q']
    }
] as const;

interface CompiledPrivateQueryRoute {
    readonly routePattern: RegExp;
    readonly paramPattern: RegExp;
}

const COMPILED_PRIVATE_QUERY_ROUTES: readonly CompiledPrivateQueryRoute[] =
    PRIVATE_QUERY_PARAMS_BY_ROUTE.map(({ template, params }) => ({
        routePattern: new RegExp(
            `(${template.split('/').map(escapeRegExp).join('/+')}/*\\?[^\\s"'\`<>#]*)`,
            'gi'
        ),
        paramPattern: new RegExp(
            `([?&](?:${params.map(escapeRegExp).join('|')})=)[^&#\\s"'\`<>]*`,
            'gi'
        )
    }));

/**
 * OAuth callback routes whose `state` query param is the CSRF/session binding
 * nonce (HOS-3137). `state` is NOT in {@link SECRET_QUERY_PARAMS} because other
 * routes use that name for a harmless filter (media lifecycle state, geocoding
 * province), so it is redacted only on these paths. `code` is already covered
 * globally. Paths are matched as a suffix of the URL path, before the query.
 */
export const OAUTH_CALLBACK_PATHS: readonly string[] = [
    /** Google Calendar connect callback (`routes/accommodation/protected/calendarGoogleCallback.ts`). */
    '/calendar-sync/google/callback',
    /** MercadoLibre OAuth callback (`routes/integrations/mercadolibre-oauth/callback.ts`). */
    '/api/v1/admin/mercadolibre-oauth/callback',
    /** Better Auth social login callbacks (web and admin instances). */
    `${WEB_AUTH_BASE_PATH}/callback/:provider`,
    `${ADMIN_AUTH_BASE_PATH}/callback/:provider`
] as const;

const OAUTH_CALLBACK_QUERY_PATTERNS: readonly RegExp[] = OAUTH_CALLBACK_PATHS.map(
    (path) =>
        new RegExp(
            `(${path
                .split('/')
                .map((segment) =>
                    segment.startsWith(':') ? '[^/?#\\s"\'`<>]+' : escapeRegExp(segment)
                )
                .join('/+')}\\?[^\\s"'\`<>#]*)`,
            'gi'
        )
);

const STATE_PARAM_PATTERN = /([?&]state=)[^&#\s"'`<>]*/gi;

const redactRaw = (value: string): string => {
    let result = value.replace(SECRET_QUERY_PATTERN, `$1${REDACTED_SEGMENT}`);
    for (const { routePattern, paramPattern } of COMPILED_PRIVATE_QUERY_ROUTES) {
        result = result.replace(routePattern, (match) =>
            match.replace(paramPattern, `$1${REDACTED_SEGMENT}`)
        );
    }
    for (const callbackPattern of OAUTH_CALLBACK_QUERY_PATTERNS) {
        result = result.replace(callbackPattern, (match) =>
            match.replace(STATE_PARAM_PATTERN, `$1${REDACTED_SEGMENT}`)
        );
    }
    for (const { pattern, secretSegmentIndexes } of COMPILED_ROUTES) {
        result = result.replace(pattern, (match) => {
            // Splitting on the separators (kept) puts template segment `i` at `2 * i`.
            const tokens = match.split(/(\/+)/);
            for (const index of secretSegmentIndexes) {
                tokens[2 * index] = REDACTED_SEGMENT;
            }
            return tokens.join('');
        });
    }
    return result;
};

/**
 * Replaces the secret segments of every registered secret-bearing route found
 * in `value` (and the value of every {@link SECRET_QUERY_PARAMS} query param) with {@link REDACTED_SEGMENT}. Accepts a bare path, a full URL, or
 * any text that embeds one (a log line, a Sentry transaction name). Text that
 * contains no registered route is returned unchanged.
 *
 * Hono routes on the percent-DECODED path, so `/webhooks/%62revo/<secret>`
 * reaches the handler while its raw URL does not match the template. When the
 * raw text has no match but its decoded form does, the decoded form is
 * returned, redacted, with its control characters re-encoded so a `%0A` in the
 * URL cannot forge a log line.
 *
 * @param params - Options object (RO-RO).
 * @param params.value - The path, URL or text to scrub.
 * @returns The same text with every secret path segment replaced.
 *
 * @example
 * ```ts
 * redactSecretPaths({ value: 'POST https://api.example/api/v1/public/webhooks/brevo/abc123?x=1' });
 * // => 'POST https://api.example/api/v1/public/webhooks/brevo/[redacted]?x=1'
 * ```
 */
export const redactSecretPaths = (params: { readonly value: string }): string => {
    const redacted = redactRaw(params.value);
    if (!params.value.includes('%')) {
        return redacted;
    }
    let decoded: string;
    try {
        decoded = decodeURIComponent(redacted);
    } catch {
        return redacted;
    }
    const redactedDecoded = redactRaw(decoded);
    return redactedDecoded === decoded ? redacted : encodeControlCharacters(redactedDecoded);
};
