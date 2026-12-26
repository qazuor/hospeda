/**
 * @file env-schema.ts
 * @description Pure, zero-side-effect Zod schema for the API environment.
 *
 * This file MUST import ONLY from `zod`. No `dotenv`, no `@repo/logger`, no
 * Node `fs`/`path` helpers, no other app or package imports. That purity is
 * what lets a plain root-level script (`tsx`, no Vite/bundler, no dotenv
 * bootstrap) safely `import` the real API env schema for introspection
 * (HOS-79 — Env Var Management Hardening).
 *
 * `env.ts` re-exports {@link ApiEnvBaseSchema} from here and is responsible
 * for everything with side effects: loading `.env.local`/`.env.test` via
 * `dotenv`, logging via `@repo/logger`, and cross-field validation via
 * `.superRefine`.
 *
 * A guard test (`test/utils/env-schema-purity.guard.test.ts`) asserts this
 * file never re-acquires a non-zod import.
 */
import { z } from 'zod';

/**
 * String→boolean env parser.
 *
 * `z.coerce.boolean()` runs `Boolean(string)`, so ANY non-empty string —
 * including the literal `'false'` — coerces to `true`; the only way to get
 * `false` is an empty string. That footgun silently defeats every
 * `SOMEVAR=false` an operator sets in Coolify.
 *
 * This helper instead treats only the literal `'true'` (case-insensitive) as
 * `true`, everything else (`'false'`, `'0'`, `''`) as `false`, and an unset var
 * as the provided default — matching every operator's mental model. Mirrors the
 * transform already used for `HOSPEDA_DISABLE_AUTH` et al. Kept zod-only so this
 * module stays import-pure (see the file header).
 *
 * @param defaultValue - Value used when the env var is unset.
 */
export const boolEnv = (defaultValue: boolean) =>
    z
        .string()
        .optional()
        .transform((v) => (v === undefined ? defaultValue : v.toLowerCase() === 'true'));

/**
 * Optional env var that treats a blank value as unset.
 *
 * Coolify and dotenv files commonly carry `KEY=` (empty string) for "disabled".
 * Without this, an empty string reaches `.url()` / `.uuid()` / `.min(1)` and
 * fails validation, crashing API boot. This helper maps `''` and whitespace-only
 * strings to `undefined` before running the wrapped schema, so the var behaves
 * exactly like an unset one. Kept zod-only so this module stays import-pure.
 *
 * @param schema - Schema applied to the non-blank value.
 * @returns A schema accepting `undefined`, blank strings (as `undefined`) or a valid value.
 *
 * @example
 * ```ts
 * const url = blankAsUndefined(z.string().url());
 * url.parse('');  // undefined
 * url.parse('https://umami.example.com'); // 'https://umami.example.com'
 * ```
 */
export const blankAsUndefined = <T extends z.ZodType>(schema: T) =>
    z.preprocess(
        (value) => (typeof value === 'string' && value.trim() === '' ? undefined : value),
        schema.optional()
    );

/**
 * Base shape of the API environment schema.
 *
 * Exported separately from the `.superRefine`-wrapped `ApiEnvSchema` (defined
 * in `env.ts`) so consumers (notably the env-registry cross-validation test
 * and the HOS-79 registry-JSON generator) can enumerate `.shape` keys
 * directly, which is not possible on the wrapped `ZodEffects` returned by
 * `.superRefine(...)`.
 *
 * Add new env vars HERE; the `.superRefine` block in `ApiEnvSchema`
 * (`env.ts`) is reserved for cross-field validation.
 */
export const ApiEnvBaseSchema = z.object({
    // Server
    NODE_ENV: z.enum(['development', 'production', 'test']).default('development'),
    API_PORT: z.coerce.number().positive().default(3001),
    API_HOST: z.string().default('localhost'),

    // Required
    HOSPEDA_API_URL: z.string().url('Must be a valid API URL'),
    HOSPEDA_DATABASE_URL: z.string().min(1, 'Database URL is required'),

    // Authentication
    HOSPEDA_BETTER_AUTH_SECRET: z
        .string()
        .min(32, 'HOSPEDA_BETTER_AUTH_SECRET must be at least 32 characters'),
    /**
     * Signing secret of the admin panel Better Auth instance (HOS-2766). Must
     * differ from HOSPEDA_BETTER_AUTH_SECRET; the cross-field check lives in the
     * `.superRefine` of `ApiEnvSchema` (env.ts).
     */
    HOSPEDA_BETTER_AUTH_ADMIN_SECRET: z
        .string({
            error: 'HOSPEDA_BETTER_AUTH_ADMIN_SECRET is required (generate it with: openssl rand -base64 32)'
        })
        .min(
            32,
            'HOSPEDA_BETTER_AUTH_ADMIN_SECRET must be at least 32 characters (generate it with: openssl rand -base64 32)'
        ),
    /** Better Auth base URL used in auth.ts initialization */
    HOSPEDA_BETTER_AUTH_URL: z.string().url('Must be a valid URL for Better Auth'),

    /**
     * Server-only secret used to generate deterministic, irreversible offsets for
     * accommodation location obfuscation (privacy-aware approximate coordinates).
     * Generated with `openssl rand -base64 48`. Rotating this value changes all
     * approximate locations shown to public visitors (expected behavior).
     */
    HOSPEDA_LOCATION_SALT: z
        .string()
        .min(32, 'HOSPEDA_LOCATION_SALT must be at least 32 characters'),
    /**
     * Server-only HMAC secret (pepper) for computing privacy-safe, day-scoped
     * visitor deduplication hashes used by cross-entity view tracking (SPEC-159).
     * Hash form: SHA-256(HMAC-SHA256(secret, 'yyyy-mm-dd') + truncatedIp + UA).
     * Raw IPs are never stored or logged. Min 32 chars; rotating invalidates
     * all current-day hashes (visitors are recounted as new for that day).
     */
    HOSPEDA_VIEWS_HASH_SECRET: z
        .string()
        .min(32, 'HOSPEDA_VIEWS_HASH_SECRET must be at least 32 characters'),
    /**
     * User-Agent header sent to Nominatim and Photon when geocoding addresses
     * for the admin location picker (SPEC-097, Phase 6). Nominatim's usage
     * policy requires an identifiable User-Agent; missing or generic values
     * may result in throttling or banning.
     */
    HOSPEDA_GEOCODING_USER_AGENT: z.string().min(1).default('Hospeda/1.0 (https://hospeda.com.ar)'),

    // OAuth providers
    HOSPEDA_GOOGLE_CLIENT_ID: z.string().optional(),
    HOSPEDA_GOOGLE_CLIENT_SECRET: z.string().optional(),
    HOSPEDA_FACEBOOK_CLIENT_ID: z.string().optional(),
    HOSPEDA_FACEBOOK_CLIENT_SECRET: z.string().optional(),

    // Trusted origins
    HOSPEDA_SITE_URL: z.string().url('Must be a valid URL for the web app'),
    HOSPEDA_ADMIN_URL: z.string().url(),

    /**
     * Dev-only session-cookie domain override (SPEC-182). Set to
     * `.hospeda.local` (with the `/etc/hosts` recipe in
     * docs/guides/auth-local-dev.md) to share the Better Auth cookie across
     * web/admin/api dev hosts, mirroring production cross-subdomain behavior.
     * Ignored in production (the apex is pinned in auth-cookie-domain.ts).
     */
    HOSPEDA_DEV_COOKIE_DOMAIN: z.string().optional(),

    // Test / debug flags (explicit opt-in; use HOSPEDA_* names)
    // NOTE: we use string→boolean transform here instead of z.coerce.boolean()
    // because the latter has a notorious footgun: any non-empty string
    // (including the literal 'false') coerces to true. Using transform with an
    // explicit `=== 'true'` check makes 'false', '0', '', etc. all evaluate
    // to false, which matches every developer's mental model of these flags.
    /** Set true to bypass authentication in test/dev environments */
    HOSPEDA_DISABLE_AUTH: z
        .string()
        .optional()
        .transform((v) => v === 'true'),
    /** Set true to allow mock actor injection in test/dev environments */
    HOSPEDA_ALLOW_MOCK_ACTOR: z
        .string()
        .optional()
        .transform((v) => v === 'true'),
    /** Set true to show detailed error messages and stack traces in 5xx responses */
    HOSPEDA_API_DEBUG_ERRORS: z
        .string()
        .optional()
        .transform((v) => v === 'true'),
    /** Set true to enable rate limiting in test environments */
    HOSPEDA_TESTING_RATE_LIMIT: z
        .string()
        .optional()
        .transform((v) => v === 'true'),
    /** Set true to enable verbose debug output during tests */
    HOSPEDA_DEBUG_TESTS: z
        .string()
        .optional()
        .transform((v) => v === 'true'),
    /** Set true to enforce origin verification in testing */
    HOSPEDA_TESTING_ORIGIN_VERIFICATION: z
        .string()
        .optional()
        .transform((v) => v === 'true'),

    // Platform-injected (set by CI, not user-configured)
    /** Set to "true" by CI environments (GitHub Actions, etc.) */
    CI: z.string().optional(),

    // Build metadata
    /** Git commit SHA for health endpoint and Sentry release tagging */
    HOSPEDA_COMMIT_SHA: z.string().default('unknown'),

    // Logging
    API_LOG_LEVEL: z
        .string()
        .transform((val) => val.toLowerCase())
        .pipe(z.enum(['debug', 'info', 'warn', 'error']))
        .default('info'),
    API_ENABLE_REQUEST_LOGGING: boolEnv(true),
    API_LOG_INCLUDE_TIMESTAMPS: boolEnv(true),
    API_LOG_INCLUDE_LEVEL: boolEnv(true),
    API_LOG_USE_COLORS: boolEnv(true),
    API_LOG_SAVE: boolEnv(false),
    API_LOG_EXPAND_OBJECTS: boolEnv(false),
    API_LOG_TRUNCATE_TEXT: boolEnv(true),
    API_LOG_TRUNCATE_AT: z.coerce.number().default(1000),
    API_LOG_STRINGIFY: boolEnv(false),
    // Console output format. Left OPTIONAL (no static default) on purpose: the
    // effective default is env-aware and resolved at bootstrap in index.ts —
    // unset → `json` in production (clean Coolify console parsing), `pretty` in
    // development. An explicit value always wins. This only affects the CONSOLE;
    // the app_log_entries DB sink is a separate structured hook, unaffected.
    API_LOG_FORMAT: z
        .string()
        .transform((val) => val.toLowerCase())
        .pipe(z.enum(['pretty', 'json']))
        .optional(),

    // CORS
    API_CORS_ORIGINS: z.string().default('http://localhost:3000,http://localhost:4321'),
    API_CORS_ALLOW_CREDENTIALS: boolEnv(true),
    API_CORS_MAX_AGE: z.coerce.number().default(86400),
    API_CORS_ALLOW_METHODS: z.string().default('GET,POST,PUT,DELETE,PATCH,OPTIONS'),
    API_CORS_ALLOW_HEADERS: z.string().default('Content-Type,Authorization,X-Requested-With'),
    API_CORS_EXPOSE_HEADERS: z.string().default('Content-Length,X-Request-ID'),

    // Cache
    API_CACHE_ENABLED: boolEnv(true),
    API_CACHE_DEFAULT_MAX_AGE: z.coerce.number().default(300),
    API_CACHE_DEFAULT_STALE_WHILE_REVALIDATE: z.coerce.number().default(60),
    API_CACHE_DEFAULT_STALE_IF_ERROR: z.coerce.number().default(86400),
    API_CACHE_ETAG_ENABLED: boolEnv(true),
    API_CACHE_LAST_MODIFIED_ENABLED: boolEnv(true),

    // Compression
    API_COMPRESSION_ENABLED: boolEnv(true),
    API_COMPRESSION_LEVEL: z.coerce.number().min(1).max(9).default(6),
    API_COMPRESSION_THRESHOLD: z.coerce.number().default(1024),
    API_COMPRESSION_ALGORITHMS: z.string().default('gzip,deflate'),

    // Rate Limiting - global "general" tier (catch-all for non-auth/admin/public/billing/webhook).
    //
    // This is the tier that covers `/api/v1/protected/*` (authenticated user routes — favorites,
    // collections, preferences, profile reads, etc.). A typical /mi-cuenta visit fires 3–6 API
    // calls just to render one page (SSR + island hydration + counters), so the previous default
    // of 100 / 15 min (≈6.7 req/min average) tripped 429 well below normal interactive use.
    // Bumped to 500 / 15 min (≈33 req/min) which comfortably absorbs human navigation while
    // still leaving headroom over the public tier ceiling.
    API_RATE_LIMIT_ENABLED: boolEnv(true),
    API_RATE_LIMIT_WINDOW_MS: z.coerce.number().default(900000),
    API_RATE_LIMIT_MAX_REQUESTS: z.coerce.number().default(500),
    API_RATE_LIMIT_KEY_GENERATOR: z.string().default('ip'),
    /**
     * Which response classes to exclude from rate-limit counting.
     * - 'none' (default): count every response
     * - 'successful': do not count 2xx responses
     * - 'failed': do not count 4xx/5xx responses
     */
    API_RATE_LIMIT_SKIP: z.enum(['none', 'successful', 'failed']).default('none'),
    /**
     * Which rate-limit response header style to emit.
     * - 'standard' (default): IETF RateLimit-* headers
     * - 'legacy': X-RateLimit-* headers (pre-IETF)
     * - 'both': emit both header families
     * - 'none': emit no rate-limit headers
     */
    API_RATE_LIMIT_HEADERS: z.enum(['standard', 'legacy', 'both', 'none']).default('standard'),
    API_RATE_LIMIT_MESSAGE: z.string().default('Too many requests, please try again later.'),
    /** Trust x-forwarded-for / cf-connecting-ip. Default true — matches Cloudflare/Nginx/Coolify Traefik deploy targets. Set false ONLY for direct-exposed local dev runs. */
    API_RATE_LIMIT_TRUST_PROXY: boolEnv(true),
    API_RATE_LIMIT_TRUSTED_PROXIES: z.string().default(''),
    /**
     * Shared secret that exempts internal server-to-server SSR traffic from the
     * public rate limit (HOS-103). The web app sends it as the `X-Internal-Request`
     * header on SSR fetches; a request whose header matches this value bypasses
     * `rateLimitMiddleware` entirely. MUST equal the web app's
     * `HOSPEDA_INTERNAL_REQUEST_SECRET`. Fails safe: when unset (default empty),
     * NO request is ever exempted — the header is ignored — so a misconfiguration
     * degrades to normal rate limiting, never to an open bypass. Compared in
     * constant time to avoid leaking it via timing.
     */
    HOSPEDA_INTERNAL_REQUEST_SECRET: z.string().default(''),

    // Rate Limiting - auth / public / admin / protected tiers
    API_RATE_LIMIT_AUTH_ENABLED: boolEnv(true),
    API_RATE_LIMIT_AUTH_WINDOW_MS: z.coerce.number().default(300000),
    API_RATE_LIMIT_AUTH_MAX_REQUESTS: z.coerce.number().default(50),
    API_RATE_LIMIT_AUTH_MESSAGE: z
        .string()
        .default('Too many authentication requests, please try again later.'),
    /*
     * HOS-1153: session READS (`GET /api/auth/get-session`,
     * `GET /api/v1/public/auth/me`, `GET /api/v1/public/auth/status`) have their
     * own tier. They accept no credential, so the anti-brute-force ceiling above
     * bought nothing on them while costing a signed-in operator a 429 within a
     * handful of admin navigations. 600 / 5 min = 120 req/min per IP — a coarse
     * anti-abuse ceiling of the same order as the `protected` tier, not a
     * governor. Keep these defaults in sync with env-config-helpers.ts, or the
     * effective ceiling silently depends on whether the vars happen to be set.
     */
    API_RATE_LIMIT_AUTH_SESSION_READ_ENABLED: boolEnv(true),
    API_RATE_LIMIT_AUTH_SESSION_READ_WINDOW_MS: z.coerce.number().default(300000),
    API_RATE_LIMIT_AUTH_SESSION_READ_MAX_REQUESTS: z.coerce.number().default(600),
    API_RATE_LIMIT_AUTH_SESSION_READ_MESSAGE: z
        .string()
        .default('Too many session checks, please try again later.'),
    API_RATE_LIMIT_PUBLIC_ENABLED: boolEnv(true),
    API_RATE_LIMIT_PUBLIC_WINDOW_MS: z.coerce.number().default(3600000),
    API_RATE_LIMIT_PUBLIC_MAX_REQUESTS: z.coerce.number().default(1000),
    API_RATE_LIMIT_PUBLIC_MESSAGE: z
        .string()
        .default('Too many API requests, please try again later.'),
    API_RATE_LIMIT_ADMIN_ENABLED: boolEnv(true),
    // HOS-325: window narrowed 600000 -> 60000 and max raised 200 -> 3000 together.
    // This is the IP-keyed anti-abuse ceiling (3000/min); the real governor is the
    // per-user `admin:user` limiter (300/min) in routes/index.ts. Both must match
    // the defaults in env-config-helpers.ts — see the calibration note there for
    // why the window change is load-bearing and not cosmetic.
    API_RATE_LIMIT_ADMIN_WINDOW_MS: z.coerce.number().default(60000),
    API_RATE_LIMIT_ADMIN_MAX_REQUESTS: z.coerce.number().default(3000),
    API_RATE_LIMIT_ADMIN_MESSAGE: z
        .string()
        .default('Too many admin requests, please try again later.'),
    /*
     * HOS-186: `/api/v1/protected/*` used to fall through to the `general`
     * catch-all (100 req / 15 min per IP), which strangled the 200 req/60s
     * per-user limiter (`prot:user`) meant to govern it. This IP ceiling is
     * deliberately generous — it only catches gross abuse. Keep it well above
     * the per-user burst: any IP-keyed limit on authenticated traffic is
     * hostile to CGNAT (Argentine mobile carriers share one IP across
     * thousands of users).
     */
    API_RATE_LIMIT_PROTECTED_ENABLED: boolEnv(true),
    API_RATE_LIMIT_PROTECTED_WINDOW_MS: z.coerce.number().default(900000),
    API_RATE_LIMIT_PROTECTED_MAX_REQUESTS: z.coerce.number().default(2000),
    API_RATE_LIMIT_PROTECTED_MESSAGE: z
        .string()
        .default('Too many requests, please try again later.'),
    /*
     * Billing + webhook tiers. Read by `getRateLimitConfig()` in
     * env-config-helpers.ts, which goes to `process.env` directly — these Zod
     * entries exist so the vars are validated at startup and stay visible to
     * the registry cross-check + generated .env.example (HOS-186). Defaults
     * mirror env-config-helpers.ts exactly; keep the two in sync.
     *
     * The webhook bucket also backs the `ai-inbound` and `make-callback`
     * tiers (see getEndpointType) — tuning it moves all three.
     */
    API_RATE_LIMIT_WEBHOOK_ENABLED: boolEnv(true),
    API_RATE_LIMIT_WEBHOOK_WINDOW_MS: z.coerce.number().default(60000),
    API_RATE_LIMIT_WEBHOOK_MAX_REQUESTS: z.coerce.number().default(100),
    API_RATE_LIMIT_WEBHOOK_MESSAGE: z
        .string()
        .default('Too many webhook requests, please try again later.'),

    // WhatsApp assistant (HOS-2185). Everything here is optional and a BLANK
    // value (Coolify keeps a key with an empty value) reads as unset, so it can
    // never break API boot, flag on or off. The webhook answers 500 while the
    // app secret is unset and the flag is on; the flag stays off by default.
    /** Master switch for the WhatsApp assistant; webhook still answers (handshake, 200 to POSTs) but nothing is sent when false */
    HOSPEDA_WHATSAPP_ASSISTANT_ENABLED: boolEnv(false),
    /** Permanent System User token for the WhatsApp Cloud API */
    HOSPEDA_WHATSAPP_ACCESS_TOKEN: blankAsUndefined(z.string().trim().min(1)),
    /** Phone number id of the WhatsApp Business number */
    HOSPEDA_WHATSAPP_PHONE_NUMBER_ID: blankAsUndefined(z.string().trim().min(1)),
    /** Meta app secret; verifies X-Hub-Signature-256 */
    HOSPEDA_WHATSAPP_APP_SECRET: blankAsUndefined(z.string().trim().min(1)),
    /** Token Meta echoes in the webhook verification GET */
    HOSPEDA_WHATSAPP_VERIFY_TOKEN: blankAsUndefined(z.string().trim().min(1)),
    /** Pinned Graph API version, format vNN.N; blank falls back to the default */
    HOSPEDA_WHATSAPP_GRAPH_API_VERSION: blankAsUndefined(
        z.string().regex(/^v\d+\.\d+$/, 'Must look like v27.0')
    ).default('v27.0'),
    /** Public number of the assistant in E.164 (builds the wa.me link); optional */
    HOSPEDA_WHATSAPP_DISPLAY_PHONE: blankAsUndefined(
        z
            .string()
            .trim()
            .regex(/^\+[1-9]\d{7,14}$/, 'Must be an E.164 number like +5493442000000')
    ),
    /**
     * Pilot allowlist of the WhatsApp assistant: comma-separated user UUIDs.
     * Unset or blank = every user with `whatsapp_assistant_access` passes; set =
     * only the listed users. It only narrows, it never grants access.
     */
    HOSPEDA_WHATSAPP_PILOT_USER_IDS: blankAsUndefined(
        z
            .string()
            .transform((value) =>
                value
                    .split(',')
                    .map((id) => id.trim().toLowerCase())
                    .filter((id) => id !== '')
            )
            .pipe(z.array(z.string().uuid('Must be comma-separated user UUIDs')))
    ),

    // MCP server (HOS-2184)
    /** Master switch for the MCP server; endpoints are not mounted when false */
    HOSPEDA_MCP_ENABLED: boolEnv(false),
    /** Canonical public MCP URL (token audience). Required when HOSPEDA_MCP_ENABLED is true */
    HOSPEDA_MCP_RESOURCE_URL: z.string().url('Must be a valid MCP resource URL').optional(),
    /**
     * OpenAI apps domain-verification token (ChatGPT directory). Public, served as
     * plain text at `/.well-known/openai-apps-challenge`; the route 404s when unset
     * or empty. Trimmed, so a token pasted with a stray newline still matches.
     */
    HOSPEDA_OPENAI_APPS_CHALLENGE_TOKEN: z.string().trim().optional(),
    /** MCP rate-limit window in milliseconds */
    HOSPEDA_MCP_RATE_LIMIT_WINDOW_MS: z.coerce.number().int().positive().default(60000),
    /** Max MCP requests per rate-limit window */
    HOSPEDA_MCP_RATE_LIMIT_MAX: z.coerce.number().int().positive().default(60),
    /** Per-IP safety-ceiling window for `/mcp` (shared assistant IPs), in ms */
    HOSPEDA_MCP_IP_RATE_LIMIT_WINDOW_MS: z.coerce.number().int().positive().default(900000),
    /** Per-IP safety ceiling for `/mcp` per window */
    HOSPEDA_MCP_IP_RATE_LIMIT_MAX: z.coerce.number().int().positive().default(10000),
    /** Per-IP window of the OAuth token/revoke/introspect tier, in ms */
    HOSPEDA_MCP_OAUTH_RATE_LIMIT_WINDOW_MS: z.coerce.number().int().positive().default(300000),
    /** Per-IP ceiling of the OAuth token/revoke/introspect tier per window */
    HOSPEDA_MCP_OAUTH_RATE_LIMIT_MAX: z.coerce.number().int().positive().default(1000),
    /** Per-IP window of the OAuth dynamic client registration tier, in ms */
    HOSPEDA_MCP_OAUTH_REGISTER_RATE_LIMIT_WINDOW_MS: z.coerce
        .number()
        .int()
        .positive()
        .default(3600000),
    /** Per-IP ceiling of the OAuth dynamic client registration tier per window */
    HOSPEDA_MCP_OAUTH_REGISTER_RATE_LIMIT_MAX: z.coerce.number().int().positive().default(100),

    // Security
    API_SECURITY_ENABLED: boolEnv(true),
    API_SECURITY_CSRF_ENABLED: boolEnv(true),
    API_SECURITY_HEADERS_ENABLED: boolEnv(true),
    // Default CSP for API responses. Note: security.ts middleware hardcodes its own CSP policy.
    API_SECURITY_CONTENT_SECURITY_POLICY: z
        .string()
        .default(
            "default-src 'self'; script-src 'self'; style-src 'self'; object-src 'none'; frame-src 'none';"
        ),
    API_SECURITY_STRICT_TRANSPORT_SECURITY: z
        .string()
        .default('max-age=31536000; includeSubDomains'),
    API_SECURITY_X_FRAME_OPTIONS: z.string().default('SAMEORIGIN'),
    API_SECURITY_REFERRER_POLICY: z.string().default('strict-origin-when-cross-origin'),
    API_SECURITY_PERMISSIONS_POLICY: z.string().default('camera=(), microphone=(), geolocation=()'),

    // Response format
    API_RESPONSE_FORMAT_ENABLED: boolEnv(true),
    API_RESPONSE_INCLUDE_TIMESTAMP: boolEnv(true),
    /**
     * API version string injected into responses. Empty string disables version inclusion.
     * Default '1.0.0' (include version). Set to '' to omit version from response envelope and headers.
     */
    API_RESPONSE_API_VERSION: z.string().default('1.0.0'),
    API_RESPONSE_INCLUDE_REQUEST_ID: boolEnv(true),
    API_RESPONSE_INCLUDE_METADATA: boolEnv(true),
    API_RESPONSE_SUCCESS_MESSAGE: z.string().default('Success'),
    API_RESPONSE_ERROR_MESSAGE: z.string().default('An error occurred'),

    // Validation
    API_VALIDATION_MAX_BODY_SIZE: z.coerce.number().default(10485760),
    API_VALIDATION_MAX_REQUEST_TIME: z.coerce.number().default(30000),
    API_VALIDATION_ALLOWED_CONTENT_TYPES: z
        .string()
        .default('application/json,multipart/form-data'),
    API_VALIDATION_REQUIRED_HEADERS: z.string().default('user-agent'),
    API_VALIDATION_AUTH_ENABLED: boolEnv(true),
    API_VALIDATION_AUTH_HEADERS: z.string().default('authorization'),
    API_VALIDATION_SANITIZE_ENABLED: boolEnv(true),
    API_VALIDATION_SANITIZE_MAX_STRING_LENGTH: z.coerce.number().default(1000),
    API_VALIDATION_SANITIZE_REMOVE_HTML_TAGS: boolEnv(true),
    /**
     * Allowed-chars regex for input sanitization. The default explicitly includes
     * Spanish (á é í ó ú ü ñ + uppercase), Portuguese (ã õ ç + uppercase) and
     * common Latin diacritics (à è ì ò ù â ê î ô û + uppercase) because Hospeda
     * serves es-AR, en, and pt audiences. Stripping accents silently corrupts
     * place names like "Concepción del Uruguay" or "São Paulo" — never default
     * to a regex that excludes them.
     */
    API_VALIDATION_SANITIZE_ALLOWED_CHARS: z
        .string()
        .default('[\\w\\sáéíóúüñÁÉÍÓÚÜÑàèìòùÀÈÌÒÙâêîôûÂÊÎÔÛçÇãõÃÕ\\-.,!?@#$%&*()+=]'),

    // Metrics
    API_METRICS_ENABLED: boolEnv(true),
    API_METRICS_SLOW_REQUEST_THRESHOLD_MS: z.coerce.number().default(1000),
    API_METRICS_SLOW_AUTH_THRESHOLD_MS: z.coerce.number().default(2000),

    // Database pool
    HOSPEDA_DB_POOL_MAX_CONNECTIONS: z.coerce.number().default(10),
    HOSPEDA_DB_POOL_IDLE_TIMEOUT_MS: z.coerce.number().default(30000),
    HOSPEDA_DB_POOL_CONNECTION_TIMEOUT_MS: z.coerce.number().default(5000),

    // Linear / Feedback integration
    HOSPEDA_LINEAR_API_KEY: z.string().optional(),
    /** Kill switch for feedback system. Set to 'false' to disable. */
    HOSPEDA_FEEDBACK_ENABLED: z
        .string()
        .optional()
        .transform((v) => v !== 'false'),
    /** Override fallback email for feedback reports when Linear is down */
    HOSPEDA_FEEDBACK_FALLBACK_EMAIL: z.string().email().optional(),
    /**
     * Cloudflare Turnstile secret key for server-side token verification (SPEC-301).
     * When set, every public feedback submission is verified via the Turnstile siteverify
     * endpoint before creating a Linear issue. Missing token or siteverify failure → 403
     * (fail-closed, R-2). When unset, the route also rejects — dev must set the test key.
     */
    HOSPEDA_TURNSTILE_SECRET_KEY: z.string().optional(),

    // Exchange rates
    HOSPEDA_EXCHANGE_RATE_API_KEY: z.string().default(''),
    /** DolarAPI base URL for ARS exchange rates */
    HOSPEDA_DOLAR_API_BASE_URL: z.string().url().optional(),
    /** ExchangeRate-API base URL for multi-currency rates */
    HOSPEDA_EXCHANGE_RATE_API_BASE_URL: z.string().url().optional(),

    // Cron
    /**
     * Cron scheduler adapter:
     * - 'node-cron': in-process scheduling (production VPS path)
     * - 'manual': no scheduler — used in dev/tests/CI
     */
    HOSPEDA_CRON_ADAPTER: z.enum(['manual', 'node-cron']).default('manual'),
    /** Shared secret for authenticating ISR revalidation requests from the API. Must be at least 32 characters. */
    HOSPEDA_REVALIDATION_SECRET: z.string().min(32),
    /** Cron schedule for automatic page revalidation (default: every hour) */
    HOSPEDA_REVALIDATION_CRON_SCHEDULE: z.string().optional().default('0 * * * *'),
    /**
     * Deploy-environment identifier. Two consumers, one value:
     *
     * - `@repo/media`'s `resolveEnvironment()` picks the Cloudinary folder from it;
     * - since HOS-369 W1-2 it is ALSO the namespace prefixed to every Cloudflare
     *   cache tag this deployment purges (`prod:list-accom`, `preview:home`).
     *
     * Staging and production share one Cloudflare zone, so the web app that
     * EMITS the tags must carry the identical value — a mismatch makes every
     * purge match nothing while reporting success. The web app's
     * `/api/revalidate` endpoint rejects tags whose namespace is not its own,
     * which is what turns that silent failure into a visible one.
     *
     * Optional here only because local dev infers `dev` from `NODE_ENV`; it is
     * REQUIRED on any deployment running `NODE_ENV=production` (both staging
     * and production do), where resolution deliberately refuses to guess.
     */
    HOSPEDA_DEPLOY_ENV: z.enum(['dev', 'test', 'preview', 'prod']).optional(),

    // Billing
    HOSPEDA_MERCADO_PAGO_API_BASE_URL: z
        .string()
        .url()
        .optional()
        .default('https://api.mercadopago.com'),
    HOSPEDA_E2E_CLOCK_FILE: z.string().min(1).optional(),
    HOSPEDA_E2E_MAIL_CAPTURE_URL: z.string().url().optional(),
    HOSPEDA_MERCADO_PAGO_TIMEOUT: z.coerce.number().positive().optional().default(5000),
    /** Mercado Pago traffic governor kill switch and rollout mode (HOS-1999). */
    HOSPEDA_MERCADO_PAGO_GOVERNOR_MODE: z
        .enum(['off', 'observe', 'enforce'])
        .optional()
        .default('observe'),
    /** MercadoPago access token for payment processing */
    HOSPEDA_MERCADO_PAGO_ACCESS_TOKEN: z.string().optional(),
    /** MercadoPago webhook signature secret for verifying incoming IPN notifications */
    HOSPEDA_MERCADO_PAGO_WEBHOOK_SECRET: z.string().optional(),
    /**
     * MercadoPago sandbox/test mode flag. Defaults to true (safer default).
     * Set to 'false' explicitly to enable production charges.
     * Note: MP test and production access tokens both use the `APP_USR-` prefix —
     * sandbox vs prod is determined by this flag plus which credentials section
     * the token was copied from in the MP dashboard.
     */
    HOSPEDA_MERCADO_PAGO_SANDBOX: z
        .string()
        .optional()
        .default('true')
        .transform((v) => v !== 'false'),

    /**
     * Extra trusted origins (CSV of full URLs). Applied to BOTH the
     * Hono CORS allow-list and the Better Auth `trustedOrigins` so
     * operators don't have to keep two lists in sync.
     *
     * Used for hostname aliases beyond the canonical HOSPEDA_SITE_URL /
     * HOSPEDA_ADMIN_URL — e.g. staging.hospeda.com.ar and
     * staging-admin.hospeda.com.ar during pre-launch, where the same
     * containers serve both a prod-naming and a staging hostname.
     * Without this, sign-up and OAuth flows from those aliases get
     * rejected: CORS preflight 204 with no Access-Control-Allow-Origin
     * header (Hono), or origin-not-trusted (Better Auth).
     */
    HOSPEDA_EXTRA_TRUSTED_ORIGINS: z.string().optional(),

    // Email / Notifications (provider-agnostic; currently Brevo via @repo/email)
    HOSPEDA_EMAIL_API_KEY: z.string().optional(),
    HOSPEDA_EMAIL_FROM_EMAIL: z.string().email().optional(),
    HOSPEDA_EMAIL_FROM_NAME: z.string().optional(),
    /**
     * Recipient allowlist for outgoing email (HOS-2751): comma-separated addresses or
     * domains. Unset or empty = no filtering. Read by `@repo/email` at the Brevo send
     * chokepoints; declared here so the value is validated and documented.
     */
    HOSPEDA_EMAIL_RECIPIENT_ALLOWLIST: z.string().optional(),
    /** Sender of admin direct emails (HOS-2685). Unset falls back to HOSPEDA_EMAIL_FROM_EMAIL. */
    HOSPEDA_DIRECT_EMAIL_FROM_EMAIL: z.string().email().optional(),
    /** Comma-separated list of admin emails for system notifications */
    HOSPEDA_ADMIN_NOTIFICATION_EMAILS: z.string().optional(),

    // Newsletter (SPEC-101)
    /** HMAC-SHA256 secret for verification + unsubscribe tokens. Min 32 bytes. */
    HOSPEDA_NEWSLETTER_HMAC_SECRET: z.string().min(32),
    /** Previous HMAC secret, accepted during the rotation window. */
    HOSPEDA_NEWSLETTER_HMAC_SECRET_PREV: z.string().min(32).optional(),
    /** Static secret Brevo echoes in X-Sib-Webhook-Token. Min 10 bytes. */
    HOSPEDA_BREVO_WEBHOOK_SECRET: z.string().min(10).optional(),
    /** Maximum counted newsletter deliveries per subscriber in seven rolling days. */
    HOSPEDA_NEWSLETTER_WEEKLY_CAP: z.coerce.number().int().min(1).default(2),
    /** Recipients per Brevo `messageVersions` batch call (Brevo limit 100). */
    HOSPEDA_NEWSLETTER_BATCH_SIZE: z.coerce.number().int().min(1).max(100).default(100),
    /** BullMQ worker concurrency for the newsletter dispatch queue. */
    HOSPEDA_NEWSLETTER_WORKER_CONCURRENCY: z.coerce.number().int().min(1).max(20).default(5),
    /** WhatsApp channel invite URL. When unset, the welcome-email CTA is hidden. */
    HOSPEDA_NEWSLETTER_WA_CHANNEL_URL: z.string().url().optional(),

    // Sentry
    HOSPEDA_SENTRY_DSN: z.string().optional(),
    // Umami (self-hosted analytics, HOS-2119 — optional, no-op when unset)
    /** Base URL of the self-hosted Umami instance (ingestion + read API). */
    HOSPEDA_UMAMI_URL: blankAsUndefined(z.string().url()),
    /** Umami website id (UUID) of `hospeda-web`; server events about the web surface. */
    HOSPEDA_UMAMI_WEBSITE_ID_WEB: blankAsUndefined(z.string().uuid()),
    /** Umami website id (UUID) of `hospeda-admin`; server events about the admin surface. */
    HOSPEDA_UMAMI_WEBSITE_ID_ADMIN: blankAsUndefined(z.string().uuid()),
    /** Umami API key of a view-only user (`umami_...`), used only to read stats (secret). */
    HOSPEDA_UMAMI_API_KEY: blankAsUndefined(z.string().min(1)),
    /**
     * Postgres URL of the Umami database for the restricted retention role
     * (SELECT and DELETE on `session_replay` and `heatmap_event` only; secret, HOS-2347).
     * Unset disables the recording purge. The only Umami DATABASE write path of the api
     * (the api holds no Umami API write credential since HOS-2583).
     */
    HOSPEDA_UMAMI_DATABASE_URL: blankAsUndefined(z.string().min(1)),
    HOSPEDA_SENTRY_RELEASE: z.string().optional(),
    HOSPEDA_SENTRY_PROJECT: z.string().optional(),
    // Reading Sentry for the admin panel (HOS-3796). All optional: without them the API starts
    // and the panel says Sentry is not configured. Never reuse the build's SENTRY_AUTH_TOKEN.
    /** Sentry API token with only the `event:read` permission (secret). */
    HOSPEDA_SENTRY_API_TOKEN: blankAsUndefined(z.string().trim().min(1)),
    /** Sentry organization slug. */
    HOSPEDA_SENTRY_ORG_SLUG: blankAsUndefined(z.string().trim().min(1)),
    /** Sentry project slugs to read, comma-separated; spaces and empty entries are dropped. */
    HOSPEDA_SENTRY_PROJECT_SLUGS: z
        .string()
        .optional()
        .transform((value) =>
            (value ?? '')
                .split(',')
                .map((slug) => slug.trim())
                .filter((slug) => slug !== '')
        ),
    // Healthchecks.io free cron monitors (HOS-1742). Both vars are required for
    // a ping; with either missing the helper is a deliberate no-op.
    /** Healthchecks.io project ping key (secret). */
    HOSPEDA_HEALTHCHECKS_PING_KEY: z.string().min(1).optional(),
    /** Healthchecks.io check slug prefix; keeps staging and prod apart. */
    HOSPEDA_HEALTHCHECKS_SLUG_PREFIX: z.enum(['staging', 'prod']).optional(),
    /**
     * Payer email of the pending preapprovals the provider watch battery creates and cancels
     * in the same run (HOS-1512). Without it the creating measurements fail and alert.
     */
    HOSPEDA_PROVIDER_WATCH_PAYER_EMAIL: blankAsUndefined(z.string().email()),
    /**
     * Sentry environment tag. When set, takes precedence over NODE_ENV
     * for Sentry event tagging — lets prod and staging both run with
     * NODE_ENV=production (preserving prod-like behavior like
     * tracesSampleRate>0) while still separating events in the Sentry
     * dashboard.
     *
     * Only `production` and `staging` are ever set explicitly (see
     * `docs/runbooks/sentry-setup.md` "Values by Environment" table).
     * Local dev never sets this var — it falls back to `NODE_ENV` instead
     * (see `apps/api/src/lib/sentry.ts`), so `development`/`test` are
     * intentionally NOT valid explicit values here.
     */
    HOSPEDA_SENTRY_ENVIRONMENT: z.enum(['production', 'staging']).optional(),

    // Media / Cloudinary
    /** Cloudinary cloud name (cloud_name in Cloudinary dashboard) */
    HOSPEDA_CLOUDINARY_CLOUD_NAME: z.string().optional(),
    /** Cloudinary API key */
    HOSPEDA_CLOUDINARY_API_KEY: z.string().optional(),
    /** Cloudinary API secret */
    HOSPEDA_CLOUDINARY_API_SECRET: z.string().optional(),
    /**
     * Percentage of the Cloudinary credit limit that raises the usage alert of the
     * `cloudinary-usage-watch` cron (HOS-2952). Integer 1-100, default 80. Staging sets
     * it low to rehearse the alert while real usage is far from the cap.
     */
    HOSPEDA_CLOUDINARY_USAGE_ALERT_THRESHOLD_PCT: z.coerce
        .number()
        .int()
        .min(1)
        .max(100)
        .default(80),
    /**
     * Maximum size in MB of a single entity photo (default: 10).
     *
     * The `.max(10)` is not cosmetic: it is the image provider's own hard
     * ceiling per asset. Above it an upload passes every check of ours, spends
     * the full transfer time, and only then dies at the provider as a generic
     * upstream error — so the value must never be configurable past it. It also
     * restores the structural bound that the global body limit used to provide
     * before the ceiling became per-path.
     *
     * MUST stay in sync with `DEFAULT_ENTITY_MAX_FILE_SIZE_MB` and
     * `PROVIDER_MAX_IMAGE_FILE_SIZE_MB` in `@repo/media`, which is what every
     * client validates against. This file may only import `zod` (see the
     * header), so both numbers are spelled out here and pinned against the
     * shared constants by `test/utils/media-limit-defaults.guard.test.ts`.
     */
    HOSPEDA_MEDIA_MAX_FILE_SIZE_MB: z.coerce.number().positive().max(10).default(10),
    /**
     * Maximum size in MB of a user avatar (default: 5).
     *
     * Deliberately lower than the entity cap — an avatar is cropped to a
     * thumbnail, so a full-size original would be bandwidth and storage spent
     * on discarded pixels. Mirrors `DEFAULT_AVATAR_MAX_FILE_SIZE_MB`, and is
     * bounded by the same provider ceiling.
     */
    HOSPEDA_AVATAR_MAX_FILE_SIZE_MB: z.coerce.number().positive().max(10).default(5),

    // Account lockout (brute-force protection)
    /** Max failed login attempts before temporary lockout (default: 5) */
    HOSPEDA_AUTH_LOCKOUT_MAX_ATTEMPTS: z.coerce.number().int().positive().default(5),
    /** Lockout window in milliseconds (default: 900000 = 15 min) */
    HOSPEDA_AUTH_LOCKOUT_WINDOW_MS: z.coerce.number().int().positive().default(900000),

    // Content moderation blocklists (SPEC-166)
    /**
     * Comma-separated list of word substrings to block in user-generated text
     * (messages, reviews, posts). Case-insensitive substring match.
     * Parsed at startup by @repo/content-moderation. Example: "badword,spam,forbidden"
     */
    HOSPEDA_MESSAGING_BLOCKED_WORDS: z.string().optional(),
    /**
     * Comma-separated list of domain names to block when they appear in URLs
     * inside user-generated text. Matches exact hostname and sub-domain suffixes.
     * Parsed at startup by @repo/content-moderation. Example: "spam.com,evil.org"
     */
    HOSPEDA_MESSAGING_BLOCKED_DOMAINS: z.string().optional(),

    // Content auto-moderation engine (SPEC-195)
    /** Moderation engine provider: 'openai' | 'local' | 'stub' (kill-switch). Default 'stub' preserves v1 binary behavior. */
    HOSPEDA_MODERATION_PROVIDER: z.enum(['openai', 'local', 'stub']).default('stub'),
    /** OpenAI API key for the content-moderation engine. Required when HOSPEDA_MODERATION_PROVIDER=openai. */
    HOSPEDA_MODERATION_OPENAI_API_KEY: z.string().min(1).optional(),
    /** TTL in seconds for the in-memory LRU moderation cache. */
    HOSPEDA_MODERATION_CACHE_TTL_SECONDS: z.coerce.number().int().positive().default(300),
    /** Timeout in ms for the OpenAI Moderation API call before falling back to local. */
    HOSPEDA_MODERATION_TIMEOUT_MS: z.coerce.number().int().positive().default(1500),
    /**
     * Gates the startup moderation-credential healthcheck (SPEC-198). When `true`,
     * the API refuses to start (process.exit(1)) if no resolvable OpenAI credential
     * exists in the AI vault. Default `false` so envs without AI moderation boot
     * normally. Set to `true` in production once the vault credential is provisioned.
     *
     * Uses the string→boolean transform (NOT z.coerce.boolean()) so the literal
     * 'false' evaluates to false — see the footgun note on HOSPEDA_DISABLE_AUTH.
     */
    HOSPEDA_AI_MODERATION_REQUIRED: z
        .string()
        .optional()
        .transform((v) => v === 'true'),

    // Infrastructure
    HOSPEDA_REDIS_URL: z.string().optional(),

    /**
     * Storage backend for the sliding-window per-user rate limiter (SPEC-079).
     * - 'memory': in-process Map (default, suitable for single-instance dev/staging)
     * - 'redis': Redis sorted sets via ioredis (recommended for multi-instance production)
     * Falls back to in-memory automatically when 'redis' is selected but Redis is unavailable.
     */
    HOSPEDA_RATE_LIMIT_BACKEND: z.enum(['memory', 'redis']).default('memory'),

    /**
     * Platform-wide default minimum price-drop percentage (SPEC-286 G-1)
     * that triggers a tourist's price-drop alert when the alert's own
     * `targetPercentDrop` is `null` ("notify on any drop"). Read directly by
     * `PriceDropEvaluatorService` (`@repo/service-core`) via `process.env` —
     * this schema entry exists for registry cross-validation and doc
     * generation, not because the service imports this module. Default: 5.
     */
    HOSPEDA_ALERT_PRICE_DROP_THRESHOLD_PCT: z.coerce.number().default(5),

    // AI / Credential Vault
    // Decision (owner-approved 2026-06-04): base-optional so non-production envs
    // (local dev / test / CI) where the AI feature is not yet active do not fail
    // at boot. In PRODUCTION the key is REQUIRED — enforced by the cross-field
    // `.superRefine` below (NODE_ENV === 'production' + missing → validation
    // error). The vault crypto (T-021) still throws at runtime with a clear
    // error if the key is accessed-but-missing in a non-production env.
    HOSPEDA_AI_VAULT_MASTER_KEY: z
        .string()
        .min(32, 'HOSPEDA_AI_VAULT_MASTER_KEY must be at least 32 characters')
        .optional(),

    // Accommodation import (SPEC-222)
    /** Apify API token for the Airbnb scraper actor and Booking.com fallback adapter */
    HOSPEDA_APIFY_TOKEN: z.string().optional(),
    /**
     * Apify actor ID/slug for the Airbnb rooms/detail scraper (swappable without a code deploy).
     *
     * Defaults to `tri_angle/airbnb-rooms-urls-scraper` — the actor that accepts
     * /rooms/ detail URLs. Do NOT use `tri_angle/airbnb-scraper` (search scraper),
     * which rejects detail URLs and returns an empty dataset.
     */
    HOSPEDA_APIFY_AIRBNB_ACTOR: z.string().default('tri_angle/airbnb-rooms-urls-scraper'),
    /** Apify actor ID/slug for the Booking.com scraper fallback (swappable without a code deploy) */
    HOSPEDA_APIFY_BOOKING_ACTOR: z.string().default('voyager/booking-scraper'),
    /** Google Places API (New) key for the Google Maps import tier */
    HOSPEDA_GOOGLE_PLACES_API_KEY: z.string().optional(),
    /** MercadoLibre OAuth app client ID (HOS-45 OAuth refresh flow). Optional: required only in environments where the ML import tier is enabled. */
    HOSPEDA_MERCADOLIBRE_CLIENT_ID: z.string().optional(),
    /** MercadoLibre OAuth app client secret (HOS-45 OAuth refresh flow) */
    HOSPEDA_MERCADOLIBRE_CLIENT_SECRET: z.string().optional(),
    /** MercadoLibre OAuth redirect URI registered on the ML app (HOS-45 OAuth refresh flow) */
    HOSPEDA_MERCADOLIBRE_REDIRECT_URI: z.string().optional(),
    /** Google OAuth app client ID for the Google Calendar occupancy sync (HOS-157 Phase 2). Optional: required only in environments where the Google Calendar sync tier is enabled. */
    HOSPEDA_GOOGLE_CALENDAR_CLIENT_ID: z.string().optional(),
    /** Google OAuth app client secret for the Google Calendar occupancy sync (HOS-157 Phase 2) */
    HOSPEDA_GOOGLE_CALENDAR_CLIENT_SECRET: z.string().optional(),
    /** Google OAuth redirect URI registered on the Google Calendar sync OAuth client (HOS-157 Phase 2) */
    HOSPEDA_GOOGLE_CALENDAR_REDIRECT_URI: z.string().optional(),
    /**
     * AES-256-GCM master key for the OAuth credentials vault (HOS-45). Provider-agnostic
     * name (NOT ML-specific) because the encrypted credentials table is designed to extend
     * to future OAuth providers beyond MercadoLibre. Optional until the OAuth vault is wired
     * everywhere; required in environments where the ML import tier is enabled.
     */
    HOSPEDA_OAUTH_VAULT_MASTER_KEY: z.string().optional(),
    /** Timeout in milliseconds for the safeExternalFetch utility used in import adapters */
    HOSPEDA_IMPORT_FETCH_TIMEOUT_MS: z.coerce.number().default(8000),
    /** Timeout in milliseconds for synchronous Apify actor runs in import adapters (Airbnb, Booking fallback); actors take 8-120s so they get a longer budget than the fetch timeout */
    HOSPEDA_IMPORT_APIFY_TIMEOUT_MS: z.coerce.number().default(120000),
    /** Maximum response body size in bytes for the safeExternalFetch utility used in import adapters */
    HOSPEDA_IMPORT_FETCH_MAX_BYTES: z.coerce.number().default(3000000),
    /** Per-user rate limit (requests per hour) for the accommodation import endpoint */
    HOSPEDA_IMPORT_RATE_LIMIT_RPH: z.coerce.number().default(10),
    /** Maximum characters of scraped page text sent to the AI Strategy B enrichment step */
    HOSPEDA_IMPORT_AI_MAX_CHARS: z.coerce.number().default(12000),

    // Stock image search (SPEC-274)
    /** Unsplash API access key (Client-ID) for stock image search proxy */
    HOSPEDA_UNSPLASH_ACCESS_KEY: z.string().optional(),
    /** Pexels API key for stock image search proxy */
    HOSPEDA_PEXELS_API_KEY: z.string().optional(),

    // Social Automation (SPEC-254)
    /**
     * AES-256-GCM master key for the social credentials vault (HOS-64 G-4).
     * Separate blast radius from HOSPEDA_AI_VAULT_MASTER_KEY — do not reuse.
     * `.optional()` at the base-schema level so non-production envs (local/test)
     * can run without it. In PRODUCTION the key is REQUIRED — enforced by the
     * cross-field `.superRefine` in env.ts (NODE_ENV === 'production' + missing →
     * validation error), mirroring HOSPEDA_AI_VAULT_MASTER_KEY. Without it the
     * vault crypto throws at runtime and every social credential save/rotate
     * fails with a generic 500 (the bug this guard prevents).
     */
    HOSPEDA_SOCIAL_VAULT_MASTER_KEY: z
        .string()
        .min(32, 'HOSPEDA_SOCIAL_VAULT_MASTER_KEY must be at least 32 characters')
        .optional(),

    // Outbound integrations (HOS-2780)
    /**
     * Master key of the outbound integrations vault: encrypts each client's signing
     * secret and derives the pepper of the client API key hashes. Separate blast
     * radius from the AI and social vault keys. Optional at boot: it is needed only
     * once an integration client exists (creating or rotating one, signing a
     * delivery, authenticating a feed call), and those paths fail closed without it.
     */
    HOSPEDA_INTEGRATION_VAULT_MASTER_KEY: z
        .string()
        .min(32, 'HOSPEDA_INTEGRATION_VAULT_MASTER_KEY must be at least 32 characters')
        .optional(),
    /**
     * Kill switch of outbound integration push. `false` stops the relay's fan-out and
     * delivery steps; translation and the feed keep working. Default true.
     */
    HOSPEDA_INTEGRATIONS_RELAY_ENABLED: boolEnv(true),

    // External reputation / review aggregation (SPEC-237)
    /**
     * How many days a Google Places snippet is considered fresh before the background
     * cron re-fetches it. Lower values keep ratings current at the cost of more API quota.
     * Default 30.
     */
    HOSPEDA_EXTREP_GOOGLE_SNIPPET_TTL_DAYS: z.coerce.number().int().min(1).default(30),
    /**
     * Per-accommodation rate limit for the manual snippet refresh endpoint.
     * Format: "N/S" — N refreshes per S seconds. Default "1/600" (1 per 10 min).
     * A malformed value (not matching N/S) fails fast at boot (FIX L2).
     */
    HOSPEDA_EXTREP_REFRESH_RATE_LIMIT: z
        .string()
        .regex(/^\d+\/\d+$/, 'must be in N/S format e.g. 1/600')
        .default('1/600'),
    /**
     * Cron expression for the background job that refreshes stale Google Places snippets.
     * Default "0 2 * * 1" runs every Monday at 02:00 UTC.
     */
    HOSPEDA_EXTREP_CRON_SCHEDULE: z.string().default('0 2 * * 1'),

    // External reputation async polling (SPEC-250)
    /**
     * Cron expression for the poll-apify-reputation-runs job that checks the status
     * of pending/running Apify actor runs and persists results.
     * Default: every 2 minutes (step-2 cron). See env.example for the exact value.
     */
    HOSPEDA_EXTREP_POLL_SCHEDULE: z.string().default('*/2 * * * *'),
    /**
     * Milliseconds before the poller sweeps a pending/running Apify run as timed out
     * and marks it fetch_status='error'. Default 600000 (10 minutes).
     */
    HOSPEDA_EXTREP_APIFY_RUN_TIMEOUT_MS: z.coerce.number().int().min(1).default(600_000)
});
