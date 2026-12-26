/**
 * Configuration helper functions derived from environment variables.
 * These helpers read from process.env directly via safeEnv so they work
 * both before and after validateApiEnv() is called.
 */

/**
 * Helper to safely access process.env with typed defaults.
 * Intentionally duplicated from env.ts to avoid a circular import.
 */
const _safe = {
    get: (key: string, defaultValue = ''): string => process.env[key] || defaultValue,
    getBoolean: (key: string, defaultValue = false): boolean => {
        const value = process.env[key];
        if (value === undefined) return defaultValue;
        return value === 'true';
    },
    getNumber: (key: string, defaultValue = 0): number => {
        const value = process.env[key];
        if (value === undefined) return defaultValue;
        const parsed = Number(value);
        return Number.isNaN(parsed) ? defaultValue : parsed;
    }
};

/**
 * Parse comma-separated string into trimmed array.
 *
 * @param value - Raw comma-separated string or undefined
 * @returns Array of non-empty trimmed strings
 *
 * @example
 * ```ts
 * parseCommaSeparated('a, b, c') // ['a', 'b', 'c']
 * parseCommaSeparated(undefined) // []
 * ```
 */
export const parseCommaSeparated = (value: string | undefined): string[] => {
    if (!value || typeof value !== 'string') return [];
    return value.split(',').map((item) => item.trim());
};

/**
 * Parse CORS origins from environment variable string.
 *
 * @param origins - Comma-separated origin URLs or undefined
 * @returns Array of origin strings; falls back to localhost defaults
 */
export const parseCorsOrigins = (origins: string | undefined): string[] => {
    if (!origins || typeof origins !== 'string')
        return ['http://localhost:3000', 'http://localhost:4321'];
    return origins.split(',').map((origin) => origin.trim());
};

/**
 * Returns the resolved cache configuration from environment variables.
 *
 * Note: endpoint classification (public/private/no-cache) is hardcoded in
 * `apps/api/src/middlewares/cache.constants.ts`. Paths are code, not config.
 */
export const getCacheConfig = () => ({
    enabled: _safe.getBoolean('API_CACHE_ENABLED', true),
    defaultMaxAge: _safe.getNumber('API_CACHE_DEFAULT_MAX_AGE', 300),
    defaultStaleWhileRevalidate: _safe.getNumber('API_CACHE_DEFAULT_STALE_WHILE_REVALIDATE', 60),
    defaultStaleIfError: _safe.getNumber('API_CACHE_DEFAULT_STALE_IF_ERROR', 86400),
    maxAge: _safe.getNumber('API_CACHE_DEFAULT_MAX_AGE', 300),
    staleWhileRevalidate: _safe.getNumber('API_CACHE_DEFAULT_STALE_WHILE_REVALIDATE', 60),
    staleIfError: _safe.getNumber('API_CACHE_DEFAULT_STALE_IF_ERROR', 86400),
    etagEnabled: _safe.getBoolean('API_CACHE_ETAG_ENABLED', true),
    lastModifiedEnabled: _safe.getBoolean('API_CACHE_LAST_MODIFIED_ENABLED', true)
});

/**
 * Returns the resolved CORS configuration from environment variables.
 *
 * The `origins` list merges two env vars so operators don't have to keep
 * two lists in sync:
 *   - `API_CORS_ORIGINS` — canonical CORS allow-list. Localhost dev
 *     origins live here.
 *   - `HOSPEDA_EXTRA_TRUSTED_ORIGINS` — same value also wires Better
 *     Auth's `trustedOrigins`. Used for hostname aliases (e.g. staging)
 *     that the same containers serve.
 *
 * Result is deduplicated and trimmed.
 */
export const getCorsConfig = () => {
    const primary = parseCorsOrigins(
        _safe.get('API_CORS_ORIGINS', 'http://localhost:3000,http://localhost:4321')
    );
    const extraRaw = _safe.get('HOSPEDA_EXTRA_TRUSTED_ORIGINS', '');
    const extra = extraRaw ? parseCorsOrigins(extraRaw) : [];

    const merged: string[] = [...primary];
    for (const origin of extra) {
        if (!merged.includes(origin)) {
            merged.push(origin);
        }
    }

    return {
        origins: merged,
        allowCredentials: _safe.getBoolean('API_CORS_ALLOW_CREDENTIALS', true),
        maxAge: _safe.getNumber('API_CORS_MAX_AGE', 86400),
        allowMethods: parseCommaSeparated(
            _safe.get('API_CORS_ALLOW_METHODS', 'GET,POST,PUT,DELETE,PATCH,OPTIONS')
        ),
        allowHeaders: (() => {
            // Headers a browser mutation MUST be able to send cross-origin, or
            // the preflight silently cancels the request before it ever
            // reaches the API (no server-side log, no client error beyond a
            // generic network failure — the classic "the click did nothing"
            // symptom). We defensively enforce all of them even when an env
            // override omits one, to prevent a misconfigured deploy from
            // silently breaking browser mutations. Each entry's own reason:
            //
            // - (X-Idempotency-Key is NOT here any more: its only enforcer,
            //   `idempotencyKeyMiddleware`, was removed by HOS-1416 and no browser
            //   client sends it. HOS-1885 F7.)
            // - X-Client-Locale: sent by apps/web's API client on every
            //   browser-initiated request (HOS-605) so `resolveReturnUrlLocale`
            //   knows the visitor's actual page locale. Missing it from this
            //   list doesn't just degrade locale resolution — since it is a
            //   NON-simple header, ANY absent entry here fails the whole
            //   preflight for EVERY mutating cross-origin request, not just
            //   the ones that read it (verified against the E2E listing-owner
            //   editor suite, which broke entirely until this was added).
            // - X-Correlation-ID: a client that already holds the correlation
            //   of a business intention sends it back (HOS-1424, NUCLEO/08 §2.1).
            // - X-Hospeda-Surface: the admin panel sends it on every call that
            //   is not under /api/v1/admin/* so the API reads the ADMIN session
            //   (HOS-2766). Non-simple, so a missing entry breaks every
            //   cross-origin admin mutation preflight.
            const parsed = parseCommaSeparated(
                _safe.get(
                    'API_CORS_ALLOW_HEADERS',
                    'Content-Type,Authorization,X-Requested-With,X-Client-Locale'
                )
            );
            // - X-Act-As-Confirm: the web sends it when an operator inside a customer's
            //   account confirmed the dialog of a sensitive action (HOS-354).
            // - sentry-trace and baggage: the admin propagates its trace to the API.
            const REQUIRED_HEADERS = [
                'X-Client-Locale',
                'X-Correlation-ID',
                'X-Hospeda-Surface',
                'X-Act-As-Confirm',
                'sentry-trace',
                'baggage'
            ];
            const lowerParsed = new Set(parsed.map((h) => h.toLowerCase()));
            const missing = REQUIRED_HEADERS.filter((h) => !lowerParsed.has(h.toLowerCase()));
            return [...parsed, ...missing];
        })(),
        exposeHeaders: (() => {
            // X-Correlation-ID is enforced like the required allow headers: a
            // browser can only read the correlation minted for its intention
            // (HOS-1424) when the header is exposed, whatever an env override says.
            const parsed = parseCommaSeparated(
                _safe.get('API_CORS_EXPOSE_HEADERS', 'Content-Length,X-Request-ID')
            );
            const lowerParsed = new Set(parsed.map((h) => h.toLowerCase()));
            return lowerParsed.has('x-correlation-id') ? parsed : [...parsed, 'X-Correlation-ID'];
        })()
    };
};

/**
 * Returns the resolved compression configuration from environment variables.
 *
 * Note: chunk size, MIME filter, and excluded endpoints are hardcoded
 * (see compression middleware and `cache.constants.ts`). Operators tune
 * the kill switch (`enabled`), `level`, and `threshold` only.
 */
export const getCompressionConfig = () => ({
    enabled: _safe.getBoolean('API_COMPRESSION_ENABLED', true),
    level: _safe.getNumber('API_COMPRESSION_LEVEL', 6),
    threshold: _safe.getNumber('API_COMPRESSION_THRESHOLD', 1024),
    algorithms: _safe.get('API_COMPRESSION_ALGORITHMS', 'gzip,deflate')
});

/**
 * Returns the resolved rate limiting configuration from environment variables.
 */
export const getRateLimitConfig = () => ({
    enabled: _safe.getBoolean('API_RATE_LIMIT_ENABLED', true),
    windowMs: _safe.getNumber('API_RATE_LIMIT_WINDOW_MS', 900000),
    maxRequests: _safe.getNumber('API_RATE_LIMIT_MAX_REQUESTS', 100),
    keyGenerator: _safe.get('API_RATE_LIMIT_KEY_GENERATOR', 'ip'),
    skip: _safe.get('API_RATE_LIMIT_SKIP', 'none') as 'none' | 'successful' | 'failed',
    headers: _safe.get('API_RATE_LIMIT_HEADERS', 'standard') as
        | 'standard'
        | 'legacy'
        | 'both'
        | 'none',
    message: _safe.get('API_RATE_LIMIT_MESSAGE', 'Too many requests, please try again later.'),
    trustProxy: _safe.getBoolean('API_RATE_LIMIT_TRUST_PROXY', true),
    trustedProxies: parseCommaSeparated(_safe.get('API_RATE_LIMIT_TRUSTED_PROXIES', '')),
    authEnabled: _safe.getBoolean('API_RATE_LIMIT_AUTH_ENABLED', true),
    authWindowMs: _safe.getNumber('API_RATE_LIMIT_AUTH_WINDOW_MS', 300000),
    authMaxRequests: _safe.getNumber('API_RATE_LIMIT_AUTH_MAX_REQUESTS', 50),
    authMessage: _safe.get(
        'API_RATE_LIMIT_AUTH_MESSAGE',
        'Too many authentication requests, please try again later.'
    ),
    // HOS-1153: session READS (`GET /api/auth/get-session`,
    // `GET /api/v1/public/auth/me`, `GET /api/v1/public/auth/status`) used to
    // share the `auth` bucket above. They accept no credential, so a tight
    // anti-brute-force ceiling buys nothing there — and it cost a lot: the admin
    // panel fires TWO of them per route `beforeLoad`, so one operator exhausted
    // 50/5min within a handful of navigations and the API answered 429.
    //
    // CALIBRATION — this stays an IP-keyed CEILING, never the governor. Its
    // effective rate is `max / (windowMs / 60_000)`: 600 over 5 minutes is
    // 120 req/min, deliberately the same order of magnitude as the `protected`
    // tier's 133 req/min (see its own note below) because both carry
    // authenticated browsing, and any IP-keyed limit on that is hostile to
    // CGNAT — Argentine mobile carriers put thousands of users behind one
    // address. For comparison the previous shared `auth` tier gave these reads
    // 10 req/min. Server-side SSR callers do not pay from this bucket at all:
    // they carry `X-Internal-Request` and are exempted upstream (HOS-103).
    //
    // What did NOT move: the real anti-brute-force control is the per-EMAIL
    // lockout in `auth-lockout.ts`, which is independent of every counter here,
    // and the `auth` tier still covers every credential-accepting POST.
    authSessionReadEnabled: _safe.getBoolean('API_RATE_LIMIT_AUTH_SESSION_READ_ENABLED', true),
    authSessionReadWindowMs: _safe.getNumber('API_RATE_LIMIT_AUTH_SESSION_READ_WINDOW_MS', 300000),
    authSessionReadMaxRequests: _safe.getNumber(
        'API_RATE_LIMIT_AUTH_SESSION_READ_MAX_REQUESTS',
        600
    ),
    authSessionReadMessage: _safe.get(
        'API_RATE_LIMIT_AUTH_SESSION_READ_MESSAGE',
        'Too many session checks, please try again later.'
    ),
    // HOS-2184: MCP traffic and the OAuth machine endpoints. Claude and ChatGPT
    // call from a few shared server IPs, so every Hospeda user of an assistant
    // shares one IP bucket. These tiers are therefore CEILINGS, not governors:
    // `/mcp` is governed per (client, user) by `rl:mcp:<clientId>:<userId>`
    // (HOSPEDA_MCP_RATE_LIMIT_*), and each token exchange is already bound to a
    // single-use authorization code or refresh token.
    //   - mcp:            10000 / 15 min (about 11 req/s per IP) - safety net.
    //   - oauth:          1000 / 5 min. Login keeps 50/5min; token calls are
    //                     machine traffic (a refresh per user per hour, plus
    //                     connect bursts), 20x the credential-attempt budget.
    //   - oauth-register: 100 / 60 min. Open DCR with no login and one DB row
    //                     per call, so it stays strict. 100/h is above any real
    //                     rollout (one registration per assistant setup) and
    //                     still caps a scripted flood to 2400 rows/day per IP.
    // Keep these defaults in sync with the Zod defaults in `env-schema.ts`.
    mcpWindowMs: _safe.getNumber('HOSPEDA_MCP_IP_RATE_LIMIT_WINDOW_MS', 900000),
    mcpMaxRequests: _safe.getNumber('HOSPEDA_MCP_IP_RATE_LIMIT_MAX', 10000),
    mcpMessage: 'Too many MCP requests, please try again later.',
    oauthWindowMs: _safe.getNumber('HOSPEDA_MCP_OAUTH_RATE_LIMIT_WINDOW_MS', 300000),
    oauthMaxRequests: _safe.getNumber('HOSPEDA_MCP_OAUTH_RATE_LIMIT_MAX', 1000),
    oauthMessage: 'Too many OAuth requests, please try again later.',
    oauthRegisterWindowMs: _safe.getNumber(
        'HOSPEDA_MCP_OAUTH_REGISTER_RATE_LIMIT_WINDOW_MS',
        3600000
    ),
    oauthRegisterMaxRequests: _safe.getNumber('HOSPEDA_MCP_OAUTH_REGISTER_RATE_LIMIT_MAX', 100),
    oauthRegisterMessage: 'Too many client registrations, please try again later.',
    publicEnabled: _safe.getBoolean('API_RATE_LIMIT_PUBLIC_ENABLED', true),
    publicWindowMs: _safe.getNumber('API_RATE_LIMIT_PUBLIC_WINDOW_MS', 3600000),
    publicMaxRequests: _safe.getNumber('API_RATE_LIMIT_PUBLIC_MAX_REQUESTS', 1000),
    publicMessage: _safe.get(
        'API_RATE_LIMIT_PUBLIC_MESSAGE',
        'Too many API requests, please try again later.'
    ),
    // HOS-325: `/api/v1/admin/*` was the only broad authenticated path tier with
    // NO per-user governor — 200 req / 10 min keyed by IP was the whole control.
    // One operator working normally exhausted it and got 429s, and two operators
    // behind one office egress IP shared that single budget.
    //
    // The fix mirrors HOS-186 on `/protected/*`: a per-user limiter (`admin:user`,
    // 300 req/60 s, mounted in routes/index.ts) is now the real governor, and this
    // IP tier survives only to catch gross abuse — many accounts scripted from one
    // host.
    //
    // CALIBRATION — this is the part that is easy to get wrong. The IP tier is a
    // FIXED window, so its effective rate is `max / (windowMs / 60_000)` req/min.
    // For it to be a ceiling rather than the binding constraint, that rate must
    // exceed `perUserMax × operators-sharing-one-IP`. The window is 60 s here (not
    // 10 min) precisely so the comparison is a direct one: 3000/min IP vs 300/min
    // per user leaves room for 10 concurrent operators on one egress IP before the
    // IP tier — not the per-user limiter — starts governing. Raising `max` while
    // leaving a 10-minute window would NOT have achieved this: 2000/10 min is
    // 200/min, still below the 300/min per-user budget.
    //
    // Keep both values in sync with the Zod defaults in `env-schema.ts`, or the
    // effective ceiling silently depends on whether the env vars happen to be set.
    adminEnabled: _safe.getBoolean('API_RATE_LIMIT_ADMIN_ENABLED', true),
    adminWindowMs: _safe.getNumber('API_RATE_LIMIT_ADMIN_WINDOW_MS', 60000),
    adminMaxRequests: _safe.getNumber('API_RATE_LIMIT_ADMIN_MAX_REQUESTS', 3000),
    adminMessage: _safe.get(
        'API_RATE_LIMIT_ADMIN_MESSAGE',
        'Too many admin requests, please try again later.'
    ),
    // HOS-186: `/api/v1/protected/*` used to fall through to the `general`
    // catch-all (100 req / 15 min per IP). That ceiling was ~30x tighter than
    // the 200 req / 60s per-user budget (`prot:user`, see routes/index.ts) meant
    // to govern authenticated traffic, so the per-user limiter could never fire
    // and a signed-in user had a smaller budget than an anonymous visitor.
    // This IP ceiling is deliberately generous: it only catches gross abuse
    // (many accounts scripted from one host). Any IP-keyed limit on
    // authenticated traffic is hostile to CGNAT — Argentine mobile carriers put
    // thousands of users behind one IP — so `prot:user` is the real governor.
    protectedEnabled: _safe.getBoolean('API_RATE_LIMIT_PROTECTED_ENABLED', true),
    protectedWindowMs: _safe.getNumber('API_RATE_LIMIT_PROTECTED_WINDOW_MS', 900000),
    protectedMaxRequests: _safe.getNumber('API_RATE_LIMIT_PROTECTED_MAX_REQUESTS', 2000),
    protectedMessage: _safe.get(
        'API_RATE_LIMIT_PROTECTED_MESSAGE',
        'Too many requests, please try again later.'
    ),
    webhookEnabled: _safe.getBoolean('API_RATE_LIMIT_WEBHOOK_ENABLED', true),
    webhookWindowMs: _safe.getNumber('API_RATE_LIMIT_WEBHOOK_WINDOW_MS', 60000),
    webhookMaxRequests: _safe.getNumber('API_RATE_LIMIT_WEBHOOK_MAX_REQUESTS', 100),
    webhookMessage: _safe.get(
        'API_RATE_LIMIT_WEBHOOK_MESSAGE',
        'Too many webhook requests, please try again later.'
    )
});

/**
 * Returns the resolved security configuration from environment variables.
 */
export const getSecurityConfig = () => ({
    enabled: _safe.getBoolean('API_SECURITY_ENABLED', true),
    csrfEnabled: _safe.getBoolean('API_SECURITY_CSRF_ENABLED', true),
    /**
     * CSRF trusted origins are derived from API_CORS_ORIGINS (single source of truth).
     * Both serve the same allowlist purpose for cross-origin requests.
     */
    csrfOrigins: parseCorsOrigins(_safe.get('API_CORS_ORIGINS', '')),
    headersEnabled: _safe.getBoolean('API_SECURITY_HEADERS_ENABLED', true),
    // Default CSP for API responses. Note: security.ts middleware hardcodes its own CSP policy.
    contentSecurityPolicy: _safe.get(
        'API_SECURITY_CONTENT_SECURITY_POLICY',
        "default-src 'self'; script-src 'self'; style-src 'self'; object-src 'none'; frame-src 'none';"
    ),
    strictTransportSecurity: _safe.get(
        'API_SECURITY_STRICT_TRANSPORT_SECURITY',
        'max-age=31536000; includeSubDomains'
    ),
    xFrameOptions: _safe.get('API_SECURITY_X_FRAME_OPTIONS', 'SAMEORIGIN'),
    referrerPolicy: _safe.get('API_SECURITY_REFERRER_POLICY', 'strict-origin-when-cross-origin'),
    permissionsPolicy: _safe.get(
        'API_SECURITY_PERMISSIONS_POLICY',
        'camera=(), microphone=(), geolocation=()'
    )
});

/**
 * Returns the resolved validation configuration from environment variables.
 */
export const getValidationConfig = () => ({
    maxBodySize: _safe.getNumber('API_VALIDATION_MAX_BODY_SIZE', 10485760),
    maxRequestTime: _safe.getNumber('API_VALIDATION_MAX_REQUEST_TIME', 30000),
    allowedContentTypes: parseCommaSeparated(
        _safe.get('API_VALIDATION_ALLOWED_CONTENT_TYPES', 'application/json,multipart/form-data')
    ),
    requiredHeaders: parseCommaSeparated(
        _safe.get('API_VALIDATION_REQUIRED_HEADERS', 'user-agent')
    ),
    authEnabled: _safe.getBoolean('API_VALIDATION_AUTH_ENABLED', true),
    authHeaders: parseCommaSeparated(_safe.get('API_VALIDATION_AUTH_HEADERS', 'authorization')),
    sanitizeEnabled: _safe.getBoolean('API_VALIDATION_SANITIZE_ENABLED', true),
    sanitizeMaxStringLength: _safe.getNumber('API_VALIDATION_SANITIZE_MAX_STRING_LENGTH', 1000),
    sanitizeRemoveHtmlTags: _safe.getBoolean('API_VALIDATION_SANITIZE_REMOVE_HTML_TAGS', true),
    sanitizeAllowedChars: _safe.get(
        'API_VALIDATION_SANITIZE_ALLOWED_CHARS',
        '[\\w\\s\\-.,!?@#$%&*()+=]'
    )
});

/**
 * Returns the resolved response format configuration from environment variables.
 */
export const getResponseConfig = () => ({
    formatEnabled: _safe.getBoolean('API_RESPONSE_FORMAT_ENABLED', true),
    includeTimestamp: _safe.getBoolean('API_RESPONSE_INCLUDE_TIMESTAMP', true),
    /**
     * `apiVersion` is included when non-empty. Empty string disables version inclusion.
     */
    apiVersion: _safe.get('API_RESPONSE_API_VERSION', '1.0.0'),
    includeVersion: _safe.get('API_RESPONSE_API_VERSION', '1.0.0').length > 0,
    includeRequestId: _safe.getBoolean('API_RESPONSE_INCLUDE_REQUEST_ID', true),
    includeMetadata: _safe.getBoolean('API_RESPONSE_INCLUDE_METADATA', true),
    successMessage: _safe.get('API_RESPONSE_SUCCESS_MESSAGE', 'Success'),
    errorMessage: _safe.get('API_RESPONSE_ERROR_MESSAGE', 'An error occurred')
});

/**
 * Session-level Postgres timeouts applied to every connection of the API pool
 * (HOS-2781), in milliseconds. They are sized for HTTP requests: a hung
 * transaction otherwise holds its locks and the vacuum horizon indefinitely.
 *
 * - `statement_timeout`: no single statement may run longer. Work that is
 *   legitimately longer must raise it for its own transaction with
 *   `SET LOCAL statement_timeout` (see `search-index-refresh.job.ts`).
 * - `lock_timeout`: give up waiting for a lock instead of queueing behind it.
 * - `idle_in_transaction_session_timeout`: kill a session that opened a
 *   transaction and stopped talking (a hung `await` or an external call made
 *   inside the transaction).
 *
 * Code constants, not env vars: changing them is a review decision, and
 * production works without setting anything.
 */
export const DATABASE_SESSION_TIMEOUTS_MS = {
    statement_timeout: 30_000,
    lock_timeout: 10_000,
    idle_in_transaction_session_timeout: 30_000
} as const;

/**
 * Returns the resolved database pool configuration.
 * Defaults are tuned for the long-running Node server on the VPS — override
 * via env vars when scaling up or running test fixtures. Includes the
 * session timeouts of {@link DATABASE_SESSION_TIMEOUTS_MS}.
 */
export const getDatabasePoolConfig = () => {
    return {
        ...DATABASE_SESSION_TIMEOUTS_MS,
        max: _safe.getNumber('HOSPEDA_DB_POOL_MAX_CONNECTIONS', 10),
        idleTimeoutMillis: _safe.getNumber('HOSPEDA_DB_POOL_IDLE_TIMEOUT_MS', 30000),
        connectionTimeoutMillis: _safe.getNumber('HOSPEDA_DB_POOL_CONNECTION_TIMEOUT_MS', 2000)
    };
};
