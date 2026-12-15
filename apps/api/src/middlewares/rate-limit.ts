/**
 * Rate limiting middleware with differentiated limits per endpoint type.
 * Uses Redis when available for multi-instance support, falls back to in-memory Map.
 */
import { createHash, timingSafeEqual } from 'node:crypto';
import { isIP } from 'node:net';
import { getConnInfo } from '@hono/node-server/conninfo';
import { ADMIN_AUTH_BASE_PATH, WEB_AUTH_BASE_PATH } from '@repo/config';
import type { Context, Next } from 'hono';
import { env, getRateLimitConfig as getBaseRateLimitConfig } from '../utils/env';
import { apiLogger } from '../utils/logger';
import { redactSecretPaths } from '../utils/redact-secret-path';
import { getRedisClient } from '../utils/redis';

/** Rate limit entry stored in-memory or serialized to Redis */
interface RateLimitEntry {
    readonly count: number;
    readonly windowStart: number;
}

/**
 * Header style for rate-limit response headers.
 * - 'standard' emits IETF `RateLimit-*` headers
 * - 'legacy' emits `X-RateLimit-*` headers
 * - 'both' emits both families
 * - 'none' emits no rate-limit headers
 */
type RateLimitHeaderStyle = 'standard' | 'legacy' | 'both' | 'none';

/**
 * Sets rate-limit response headers on the given target according to the
 * configured header style. The target may be a `Headers` instance (for direct
 * Response building) or a Hono `Context` (for middleware-style header setting).
 *
 * @param params - Target, header style, limit/remaining/reset values, and an
 *   optional debug type tag.
 */
const setRateLimitHeaders = ({
    target,
    style,
    limit,
    remaining,
    reset,
    typeTag
}: {
    readonly target: Headers | Context;
    readonly style: RateLimitHeaderStyle;
    readonly limit: string;
    readonly remaining: string;
    readonly reset: string;
    readonly typeTag?: string;
}): void => {
    if (style === 'none') return;
    const setHeader = (name: string, value: string): void => {
        if (target instanceof Headers) {
            target.set(name, value);
        } else {
            target.header(name, value);
        }
    };
    const emitStandard = style === 'standard' || style === 'both';
    const emitLegacy = style === 'legacy' || style === 'both';
    if (emitStandard) {
        setHeader('RateLimit-Limit', limit);
        setHeader('RateLimit-Remaining', remaining);
        setHeader('RateLimit-Reset', reset);
    }
    if (emitLegacy) {
        setHeader('X-RateLimit-Limit', limit);
        setHeader('X-RateLimit-Remaining', remaining);
        setHeader('X-RateLimit-Reset', reset);
    }
    if (typeTag) {
        setHeader('X-RateLimit-Type', typeTag);
    }
};

/** Abstract rate limit store interface */
interface RateLimitStore {
    get(key: string): Promise<RateLimitEntry | undefined>;
    set(key: string, entry: RateLimitEntry, windowMs: number): Promise<void>;
    has(key: string): Promise<boolean>;
    clear(): Promise<void>;
    deleteByIp(ip: string): Promise<void>;
}

// ─── In-Memory Store ──────────────────────────────────────────────────────────

const memoryStore = new Map<string, RateLimitEntry>();

/** Interval in ms between cleanup sweeps of expired in-memory entries */
const CLEANUP_INTERVAL_MS = 5 * 60 * 1000; // 5 minutes

/** Maximum entry lifetime before cleanup (matches longest window: public 1 hour) */
const MAX_ENTRY_LIFETIME_MS = 60 * 60 * 1000;

/**
 * Removes expired entries from the in-memory store to prevent memory leaks.
 * An entry is considered expired when its windowStart is older than MAX_ENTRY_LIFETIME_MS.
 */
export function cleanupExpiredEntries(): void {
    const now = Date.now();
    for (const [key, entry] of memoryStore.entries()) {
        if (now - entry.windowStart > MAX_ENTRY_LIFETIME_MS) {
            memoryStore.delete(key);
        }
    }
}

/** Handle for the periodic cleanup interval (undefined in test env) */
let cleanupInterval: ReturnType<typeof setInterval> | undefined;

// pre-validation: must use process.env directly (module-level, before validateApiEnv() runs)
if (process.env.NODE_ENV !== 'test') {
    cleanupInterval = setInterval(cleanupExpiredEntries, CLEANUP_INTERVAL_MS);
    cleanupInterval.unref(); // Don't prevent process exit
}

/**
 * Stops the periodic cleanup interval. Call during graceful shutdown.
 */
export function stopCleanupInterval(): void {
    if (cleanupInterval) {
        clearInterval(cleanupInterval);
        cleanupInterval = undefined;
    }
}

const inMemoryStore: RateLimitStore = {
    async get(key: string) {
        return memoryStore.get(key);
    },
    async set(key: string, entry: RateLimitEntry) {
        memoryStore.set(key, entry);
    },
    async has(key: string) {
        return memoryStore.has(key);
    },
    async clear() {
        memoryStore.clear();
    },
    async deleteByIp(ip: string) {
        for (const key of memoryStore.keys()) {
            if (key.endsWith(`:${ip}`)) {
                memoryStore.delete(key);
            }
        }
    }
};

// ─── Redis Store ──────────────────────────────────────────────────────────────

const REDIS_KEY_PREFIX = 'rl:';

const createRedisStore = (): RateLimitStore => ({
    async get(key: string): Promise<RateLimitEntry | undefined> {
        try {
            const redis = await getRedisClient();
            if (!redis) return inMemoryStore.get(key);

            const data = await redis.get(`${REDIS_KEY_PREFIX}${key}`);
            if (!data) return undefined;
            return JSON.parse(data) as RateLimitEntry;
        } catch (error) {
            apiLogger.warn({ error }, 'Redis unavailable, falling back to in-memory store');
            return inMemoryStore.get(key);
        }
    },
    async set(key: string, entry: RateLimitEntry, windowMs: number): Promise<void> {
        try {
            const redis = await getRedisClient();
            if (!redis) {
                await inMemoryStore.set(key, entry, windowMs);
                return;
            }

            const ttlSeconds = Math.ceil(windowMs / 1000);
            await redis.set(`${REDIS_KEY_PREFIX}${key}`, JSON.stringify(entry), 'EX', ttlSeconds);
        } catch (error) {
            apiLogger.warn({ error }, 'Redis unavailable, falling back to in-memory store');
            await inMemoryStore.set(key, entry, windowMs);
        }
    },
    async has(key: string): Promise<boolean> {
        try {
            const redis = await getRedisClient();
            if (!redis) return inMemoryStore.has(key);

            const exists = await redis.exists(`${REDIS_KEY_PREFIX}${key}`);
            return exists === 1;
        } catch (error) {
            apiLogger.warn({ error }, 'Redis unavailable, falling back to in-memory store');
            return inMemoryStore.has(key);
        }
    },
    async clear(): Promise<void> {
        try {
            const redis = await getRedisClient();
            if (!redis) {
                await inMemoryStore.clear();
                return;
            }

            // Use SCAN to find and delete all rate limit keys
            let cursor = '0';
            do {
                const [nextCursor, keys] = await redis.scan(
                    cursor,
                    'MATCH',
                    `${REDIS_KEY_PREFIX}*`,
                    'COUNT',
                    100
                );
                cursor = nextCursor;
                if (keys.length > 0) {
                    await redis.del(...keys);
                }
            } while (cursor !== '0');
        } catch (error) {
            apiLogger.warn({ error }, 'Redis unavailable, falling back to in-memory store');
            await inMemoryStore.clear();
        }
    },
    async deleteByIp(ip: string): Promise<void> {
        try {
            const redis = await getRedisClient();
            if (!redis) {
                await inMemoryStore.deleteByIp(ip);
                return;
            }

            let cursor = '0';
            do {
                const [nextCursor, keys] = await redis.scan(
                    cursor,
                    'MATCH',
                    `${REDIS_KEY_PREFIX}*:${ip}`,
                    'COUNT',
                    100
                );
                cursor = nextCursor;
                if (keys.length > 0) {
                    await redis.del(...keys);
                }
            } while (cursor !== '0');
        } catch (error) {
            apiLogger.warn({ error }, 'Redis unavailable, falling back to in-memory store');
            await inMemoryStore.deleteByIp(ip);
        }
    }
});

// Active store (lazy-initialized)
let activeStore: RateLimitStore | undefined;

const getStore = (): RateLimitStore => {
    if (!activeStore) {
        const redisUrl = env.HOSPEDA_REDIS_URL;
        if (!redisUrl && env.NODE_ENV === 'production') {
            throw new Error(
                'HOSPEDA_REDIS_URL is required in production for effective rate limiting. ' +
                    'In-memory rate limiting is ineffective in serverless environments.'
            );
        }
        activeStore = redisUrl ? createRedisStore() : inMemoryStore;
    }
    return activeStore;
};

/**
 * Clears the rate limit store (useful for testing)
 */
export const clearRateLimitStore = async () => {
    await getStore().clear();
    memoryStore.clear();
};

/**
 * Clears rate limit entries for a specific IP address only.
 * Used during signout to clear only the requesting user's rate limits.
 *
 * @param params - Object containing the IP address to clear
 */
export const clearRateLimitForIp = async ({ ip }: { ip: string }): Promise<void> => {
    await getStore().deleteByIp(ip);
};

/**
 * Resets the store selection (useful for testing)
 */
export const resetRateLimitStore = () => {
    activeStore = undefined;
    memoryStore.clear();
};

// ─── Shared IP Extraction ─────────────────────────────────────────────────────

/**
 * Loopback patterns: IPv4 127.0.0.0/8, IPv6 ::1, and IPv4-mapped IPv6 loopback.
 * These match container-internal traffic (Docker healthchecks, in-container probes).
 */
const LOOPBACK_PATTERNS: readonly RegExp[] = [/^127\./, /^::1$/, /^::ffff:127\./];

/**
 * Private/internal IP patterns: RFC1918 IPv4 (10/8, 172.16/12, 192.168/16),
 * IPv4-mapped IPv6 of the same, and IPv6 unique-local fc00::/7 (fc**: and fd**:).
 * These match traffic from a trusted reverse proxy (Traefik, internal mesh).
 */
const PRIVATE_IP_PATTERNS: readonly RegExp[] = [
    /^10\./,
    /^172\.(1[6-9]|2[0-9]|3[01])\./,
    /^192\.168\./,
    /^::ffff:10\./,
    /^::ffff:172\.(1[6-9]|2[0-9]|3[01])\./,
    /^::ffff:192\.168\./,
    /^f[cd][0-9a-f]{2}:/i
];

/**
 * Paths considered healthcheck endpoints. Loopback traffic to these paths bypasses
 * rate limiting entirely to avoid filling shared buckets with internal probe traffic.
 */
const HEALTHCHECK_PATHS: ReadonlySet<string> = new Set([
    '/',
    '/health',
    '/healthz',
    '/readyz',
    '/livez'
]);

/**
 * Returns true when `ip` is a loopback address (IPv4 127.x, IPv6 ::1, or IPv4-mapped IPv6 loopback).
 *
 * @param ip - The IP string to test.
 */
export const isLoopbackIp = (ip: string): boolean => LOOPBACK_PATTERNS.some((p) => p.test(ip));

/**
 * Returns true when `ip` is a private/internal address (RFC1918 IPv4 or IPv6 unique-local).
 *
 * @param ip - The IP string to test.
 */
export const isPrivateIp = (ip: string): boolean => PRIVATE_IP_PATTERNS.some((p) => p.test(ip));

/**
 * Determines whether forwarded-IP headers from a request should be trusted.
 * A socket source is trusted when it is loopback, RFC1918 private, or appears in the
 * explicit `API_RATE_LIMIT_TRUSTED_PROXIES` list.
 *
 * @param socketIp - The IP from the raw TCP socket.
 * @param explicitProxies - Extra trusted proxy IPs from configuration.
 */
const isTrustedSource = (socketIp: string, explicitProxies: readonly string[]): boolean =>
    isLoopbackIp(socketIp) || isPrivateIp(socketIp) || explicitProxies.includes(socketIp);

/**
 * Reads the socket remote address from a Hono context when available.
 *
 * Tries multiple sources in order so the IP is detected across runtimes:
 *
 *   1. `@hono/node-server/conninfo` (`getConnInfo`) — the official adapter
 *      API in `@hono/node-server` 1.19+. Exposes the underlying socket's
 *      remote address.
 *   2. `c.env.incoming.socket.remoteAddress` — direct access to Node's
 *      `IncomingMessage` (older adapter pattern, kept as fallback).
 *   3. `c.req.raw.socket.remoteAddress` — legacy path that worked when
 *      `c.req.raw` was a Node `IncomingMessage`. Modern @hono/node-server
 *      passes a Web `Request` here (no `.socket`), so this path now only
 *      helps custom test harnesses that monkey-patch the raw.
 *
 * Returns `undefined` only in edge/test runtimes that expose none of the
 * above (the caller falls back to header-based IP extraction, then to the
 * literal string `'unknown'`).
 *
 * @param c - The Hono context.
 */
const getSocketIp = (c: Context): string | undefined => {
    // 1) Adapter-provided getConnInfo (preferred under @hono/node-server).
    try {
        const info = getConnInfo(c);
        const address = info?.remote?.address;
        if (typeof address === 'string' && address.length > 0) return address;
    } catch {
        // getConnInfo throws when the adapter doesn't support it (edge, tests).
        // Fall through to the legacy paths.
    }

    // 2) Node `IncomingMessage` exposed via `c.env.incoming` (legacy adapter).
    // TYPE-WORKAROUND: Hono's `Context.env` is generic and untyped at our integration layer; older adapters surface the Node IncomingMessage via `c.env.incoming.socket.remoteAddress`, which the framework does not type. The cast lets us inspect that shape defensively when present.
    const env = (c as unknown as { env?: { incoming?: { socket?: { remoteAddress?: string } } } })
        .env;
    const envAddress = env?.incoming?.socket?.remoteAddress;
    if (typeof envAddress === 'string' && envAddress.length > 0) return envAddress;

    // 3) `c.req.raw.socket.remoteAddress` (only when `raw` is a Node IncomingMessage).
    const raw = c.req.raw as unknown;
    if (raw && typeof raw === 'object' && 'socket' in raw) {
        const socket = (raw as { socket?: { remoteAddress?: string } }).socket;
        const rawAddress = socket?.remoteAddress;
        if (typeof rawAddress === 'string' && rawAddress.length > 0) return rawAddress;
    }

    return undefined;
};

/**
 * Reads the client IP from proxy headers in priority order:
 * cf-connecting-ip → first hop of x-forwarded-for → x-real-ip.
 * Returns undefined when no proxy header is present.
 *
 * @param c - The Hono context.
 */
const readHeaderIp = (c: Context): string | undefined => {
    const cf = c.req.header('cf-connecting-ip');
    if (cf) return cf;

    const xff = c.req.header('x-forwarded-for');
    if (xff) {
        const first = xff.split(',')[0]?.trim();
        if (first) return first;
    }

    const xri = c.req.header('x-real-ip');
    if (xri) return xri;

    return undefined;
};

/**
 * Extracts a stable rate-limit identifier from the request, applying a trust-chain
 * validation against the raw socket source.
 *
 * Behaviour:
 * 1. `trustProxy === false`: use the socket IP directly (each client gets its own bucket).
 * 2. No socket available (tests, edge runtimes): fall back to header-based extraction.
 * 3. Socket is loopback (Docker healthcheck, in-container probe): returns `internal:<ip>`.
 *    Combined with the healthcheck-path bypass in {@link rateLimitMiddleware}, this prevents
 *    internal probes from sharing a bucket with anonymous traffic.
 * 4. Socket is a trusted source (RFC1918 / explicit list): trust the proxy headers
 *    (`cf-connecting-ip`, `x-forwarded-for[0]`, `x-real-ip`). When trusted but no headers
 *    present, returns `proxy:<socket-ip>`.
 * 5. Socket is an untrusted source (direct external hit bypassing the reverse proxy):
 *    proxy headers are IGNORED to prevent spoofing. Returns `untrusted:<socket-ip>`.
 *
 * The prefixes (`internal:`, `proxy:`, `untrusted:`) are part of the rate-limit key, so
 * different source classes never collide in one bucket. They also surface in log lines
 * via `getClientIp` callers in auth handlers, making request origin obvious in audit logs.
 *
 * @param params - Object containing the Hono context.
 * @returns The rate-limit identifier string.
 */
export const getClientIp = ({ c }: { c: Context }): string => resolveClientIp({ c }).key;

/** Resolve the rate-limit key and separately expose only vetted client addresses for auditing. */
export function resolveClientIp({ c }: { readonly c: Context }): {
    readonly key: string;
    readonly trustedIp?: string;
} {
    const baseRateLimitConfig = getBaseRateLimitConfig();
    const trustProxy = baseRateLimitConfig.trustProxy;
    const trustedProxies: readonly string[] = baseRateLimitConfig.trustedProxies ?? [];
    const socketIp = getSocketIp(c);

    if (!trustProxy) {
        return {
            key: socketIp ?? readHeaderIp(c) ?? 'unknown',
            trustedIp: socketIp && isIP(socketIp) ? socketIp : undefined
        };
    }

    if (!socketIp) {
        return { key: readHeaderIp(c) ?? 'unknown' };
    }

    if (isLoopbackIp(socketIp)) {
        return { key: `internal:${socketIp}` };
    }

    if (isTrustedSource(socketIp, trustedProxies)) {
        const headerIp = readHeaderIp(c);
        if (headerIp) return { key: headerIp, trustedIp: isIP(headerIp) ? headerIp : undefined };
        return { key: `proxy:${socketIp}` };
    }

    return { key: `untrusted:${socketIp}` };
}

// ─── Per-Route Rate Limit Middleware ──────────────────────────────────────────

/**
 * Creates a per-route rate limit middleware that enforces custom limits.
 * This runs as a route-level middleware, AFTER the global rate limiter,
 * applying stricter per-route limits on top of the global tier limits.
 *
 * By default the bucket is keyed on the request path, so `/r/A` and `/r/B`
 * count separately. A route whose path carries a caller-chosen value (a code,
 * a slug) passes `bucketKey` to share ONE bucket per method and IP across
 * every value (HOS-3056); otherwise cycling the value defeats the limit.
 *
 * @param params - Custom rate limit configuration
 * @param params.bucketKey - Optional fixed key replacing the path in the bucket
 * @returns Hono middleware handler
 */
export const createPerRouteRateLimitMiddleware = ({
    requests,
    windowMs,
    bucketKey
}: {
    requests: number;
    windowMs: number;
    bucketKey?: string;
}): ((c: Context, next: Next) => Promise<undefined | Response>) => {
    return async (c: Context, next: Next) => {
        // Skip in test environment unless explicitly testing
        if (env.NODE_ENV === 'test' && !env.HOSPEDA_TESTING_RATE_LIMIT) {
            await next();
            return;
        }

        const baseRateLimitConfig = getBaseRateLimitConfig();
        const clientIp = getClientIp({ c });
        // HOS-2754: the path is part of the store key (a Redis key name); a webhook
        // secret in it must not be stored. Every token shares one bucket per IP.
        const path = bucketKey ?? redactSecretPaths({ value: c.req.path });
        const method = c.req.method.toUpperCase();
        const store = getStore();
        const now = Date.now();
        const windowStart = Math.floor(now / windowMs) * windowMs;
        const resetTime = windowStart + windowMs;

        // Per-route limits are method-scoped so endpoints sharing a path
        // (e.g. GET vs PATCH /users/:id) keep independent buckets. Without
        // the method in the key, a flurry of reads would tighten the bucket
        // for writes on the same path — especially painful when the read
        // limit (e.g. 100/min) is higher than the write limit (e.g. 20/min).
        const storeKey = `route:${method}:${path}:${clientIp}`;

        const currentData = await store.get(storeKey);
        let count = 0;

        if (currentData && currentData.windowStart === windowStart) {
            count = currentData.count;
        }

        if (count >= requests) {
            const responseBody = {
                success: false,
                error: {
                    code: 'RATE_LIMIT_EXCEEDED',
                    message: 'Too many requests to this endpoint. Please try again later.',
                    reason: 'RATE_LIMIT_EXCEEDED'
                }
            };

            const responseHeaders = new Headers();
            responseHeaders.set('Content-Type', 'application/json');
            responseHeaders.set('Retry-After', Math.ceil((resetTime - now) / 1000).toString());
            setRateLimitHeaders({
                target: responseHeaders,
                style: baseRateLimitConfig.headers,
                limit: requests.toString(),
                remaining: '0',
                reset: Math.floor(resetTime / 1000).toString(),
                typeTag: 'per-route'
            });

            return new Response(JSON.stringify(responseBody), {
                status: 429,
                headers: responseHeaders
            });
        }

        await store.set(storeKey, { count: count + 1, windowStart }, windowMs);

        setRateLimitHeaders({
            target: c,
            style: baseRateLimitConfig.headers,
            limit: requests.toString(),
            remaining: (requests - count - 1).toString(),
            reset: Math.floor(resetTime / 1000).toString(),
            typeTag: 'per-route'
        });

        await next();
    };
};

/** Supported rate limit endpoint categories */
export type RateLimitEndpointType =
    | 'auth'
    | 'auth-session-read'
    | 'mcp'
    | 'oauth'
    | 'oauth-register'
    | 'public'
    | 'admin'
    | 'protected'
    | 'webhook'
    | 'ai-inbound'
    | 'make-callback'
    | 'general';

/**
 * Endpoints whose GET form is a SESSION READ (HOS-1153).
 *
 * A session read accepts no credential: it answers "who is the bearer of this
 * cookie?" and nothing more. A legitimately signed-in client repeats it dozens
 * of times in a normal session — the admin panel issues two of them
 * (`get-session` + `auth/me`) on every route `beforeLoad`, and every
 * server-rendered page of the web app reads `auth/me` once.
 *
 * That traffic profile is the exact opposite of an authentication ATTEMPT, so
 * the two must not share a budget: see {@link getEndpointType}.
 *
 * Matched EXACTLY, never by prefix — `/api/v1/public/auth/menu` is not a
 * session read, and a future `/api/v1/public/auth/me/something` would have to
 * be added here deliberately rather than inherit the looser tier by accident.
 */
const SESSION_READ_PATHS: ReadonlySet<string> = new Set([
    // Better Auth's own session lookup, one per instance (HOS-2766): the web
    // polls its own, the admin panel polls the admin one.
    `${WEB_AUTH_BASE_PATH}/get-session`,
    `${ADMIN_AUTH_BASE_PATH}/get-session`,
    // The actor/roles/permissions snapshot every authenticated surface reads.
    '/api/v1/public/auth/me',
    // The lightweight "am I signed in?" probe.
    '/api/v1/public/auth/status'
]);

/**
 * Mount paths of every Better Auth instance (HOS-2766): web and admin. Each
 * one's credential endpoints spend the `auth` tier.
 */
export const AUTH_BASE_PATHS: readonly string[] = [WEB_AUTH_BASE_PATH, ADMIN_AUTH_BASE_PATH];

/**
 * Strips a single trailing slash so `/api/v1/public/auth/me/` classifies like
 * `/api/v1/public/auth/me`. The root path is left alone.
 *
 * @param path - The raw request path.
 * @returns The path without a trailing slash.
 */
const stripTrailingSlash = (path: string): string =>
    path.length > 1 && path.endsWith('/') ? path.slice(0, -1) : path;

/**
 * Returns true when the request is a session READ rather than an
 * authentication ATTEMPT (HOS-1153).
 *
 * The discriminator is the METHOD as well as the path. A POST to one of the
 * {@link SESSION_READ_PATHS} is not a read — it carries a body and must keep
 * the tight anti-brute-force ceiling — and a GET to any other auth path
 * (`reset-password/check`, which probes a token) is not a read either.
 *
 * @param params - RO: `{ path, method }` straight off the request.
 * @returns `true` only for a GET on an exact session-read path.
 */
export const isSessionReadRequest = ({
    path,
    method
}: {
    readonly path: string;
    readonly method: string;
}): boolean => method.toUpperCase() === 'GET' && SESSION_READ_PATHS.has(stripTrailingSlash(path));

/** Better Auth OAuth endpoints that machine clients (the AI assistants) call. */
const OAUTH_TOKEN_PATHS: ReadonlySet<string> = new Set([
    `${WEB_AUTH_BASE_PATH}/oauth2/token`,
    `${WEB_AUTH_BASE_PATH}/oauth2/revoke`,
    `${WEB_AUTH_BASE_PATH}/oauth2/introspect`
]);

/** Dynamic Client Registration endpoint. */
const OAUTH_REGISTER_PATH = `${WEB_AUTH_BASE_PATH}/oauth2/register`;

/**
 * True for the MCP endpoint (`/mcp`, `/mcp/...`) and the root-level
 * `/.well-known/*` discovery documents (HOS-2184).
 *
 * @param path - The raw request path.
 */
const isMcpPath = (path: string): boolean =>
    path === '/mcp' || path.startsWith('/mcp/') || path.startsWith('/.well-known/');

/**
 * Classifies the OAuth machine endpoints into their own tiers (HOS-2184).
 * Only a POST counts: the paths are POST-only, and any other method must keep
 * the strict `auth` tier it has today.
 *
 * @param params - RO: `{ path, method }` straight off the request.
 * @returns The tier, or `null` when the path is not one of these endpoints.
 */
const classifyOauthPath = ({
    path,
    method
}: {
    readonly path: string;
    readonly method: string;
}): 'oauth' | 'oauth-register' | null => {
    if (method.toUpperCase() !== 'POST') return null;
    const normalized = stripTrailingSlash(path);
    if (normalized === OAUTH_REGISTER_PATH) return 'oauth-register';
    if (OAUTH_TOKEN_PATHS.has(normalized)) return 'oauth';
    return null;
};

/**
 * Determines the endpoint type based on the request path and method.
 *
 * The order matters: more specific categories are checked before broader ones
 * so that machine-to-machine endpoints (`ai-inbound`, `make-callback`) are
 * classified before the broad `admin`/`public` buckets.
 *
 * Classification order (first match wins):
 *   1. `webhook`      — paths containing `/webhooks/` or `/webhook/`
 *   2. `ai-inbound`   — `/api/v1/ai/*` (Custom GPT inbound calls)
 *   3. `make-callback` — `/api/v1/integrations/make/*` (Make.com callbacks)
 *   4. `mcp`          — `/mcp` and the `/.well-known/*` discovery documents (HOS-2184)
 *   5. `oauth-register` — `POST /api/auth/oauth2/register` (open DCR)
 *   6. `oauth`        — `/api/auth/oauth2/{token,revoke,introspect}`
 *   7. `auth-session-read` — GET on an exact session-read path
 *   8. `auth`         — auth paths
 *   9. `admin`        — `/api/v1/admin/*`
 *  10. `public`       — `/api/v1/public/*`
 *  11. `protected`    — `/api/v1/protected/*`
 *  12. `general`      — everything else
 *
 * @param path - The request path
 * @param method - The HTTP method (uppercase)
 * @returns The endpoint type for rate limiting configuration
 */
export const getEndpointType = (path: string, method: string): RateLimitEndpointType => {
    // Webhook endpoints get their own high-throughput bucket
    if (path.includes('/webhooks/') || path.includes('/webhook/')) {
        return 'webhook';
    }
    // Custom GPT inbound calls: catalog GET, drafts POST, etc.
    // Paths are /api/v1/ai/* — does NOT contain "/webhook" so no collision above.
    if (path.startsWith('/api/v1/ai/')) {
        return 'ai-inbound';
    }
    // Make.com callbacks: /claim, /result, dispatch, etc.
    // Paths are /api/v1/integrations/make/* — no "/webhook" segment, no collision above.
    if (path.startsWith('/api/v1/integrations/make/')) {
        return 'make-callback';
    }
    // HOS-2184: MCP traffic. Claude and ChatGPT call from a handful of shared
    // server IPs, so a per-IP budget on `/mcp` would be one budget for every
    // Hospeda user of that assistant. The real governor is the per-(client,
    // user) limiter `rl:mcp:<clientId>:<userId>`; this tier is only a high
    // safety ceiling. The discovery documents ride along because every
    // connection attempt fetches several of them from the same shared IPs.
    if (isMcpPath(path)) {
        return 'mcp';
    }
    // HOS-2184: the OAuth machine endpoints. Same shared-IP reasoning as above,
    // so they must not spend the 50/5min credential-attempt budget of `auth`.
    // Registration is carved out first because it is open (no login) and each
    // call writes a row.
    const oauthTier = classifyOauthPath({ path, method });
    if (oauthTier) {
        return oauthTier;
    }
    // HOS-1153: session READS leave the anti-brute-force bucket. They must be
    // checked BEFORE the `auth` prefix match below, which is what used to claim
    // them. The `auth` tier (50 req / 5 min per IP) is calibrated for
    // credential-accepting attempts; a signed-in operator navigating the admin
    // panel spends two of those per `beforeLoad` and hits 429 within a few
    // clicks, while the real anti-brute-force control — the per-EMAIL lockout in
    // `auth-lockout.ts` — is untouched by this split.
    if (isSessionReadRequest({ path, method })) {
        return 'auth-session-read';
    }
    if (
        AUTH_BASE_PATHS.some((basePath) => path.startsWith(`${basePath}/`)) ||
        path.startsWith('/api/v1/auth/') ||
        path.startsWith('/api/v1/public/auth/') ||
        path.startsWith('/api/v1/protected/auth/')
    ) {
        return 'auth';
    }
    if (path.startsWith('/api/v1/admin/')) {
        return 'admin';
    }
    if (path.startsWith('/api/v1/public/')) {
        return 'public';
    }
    // HOS-186: authenticated user traffic. Falls here only after the `auth`
    // check above has claimed `/protected/auth/*`, which keeps its own tighter bucket. The real governor for this tier is
    // the per-user sliding window (`prot:user`, 200/60s) applied in
    // routes/index.ts — this IP bucket is only a coarse anti-abuse ceiling.
    if (path.startsWith('/api/v1/protected/')) {
        return 'protected';
    }
    return 'general';
};

/**
 * Gets rate limiting configuration for a specific endpoint type.
 *
 * @param endpointType - The category of endpoint
 * @returns Rate limiting configuration for the endpoint type
 */
const getRateLimitConfig = (endpointType: RateLimitEndpointType) => {
    const baseConfig = getBaseRateLimitConfig();

    switch (endpointType) {
        case 'auth':
            return {
                enabled: baseConfig.authEnabled,
                windowMs: baseConfig.authWindowMs,
                maxRequests: baseConfig.authMaxRequests,
                message: baseConfig.authMessage,
                headers: baseConfig.headers
            };
        case 'mcp':
            // HOS-2184. High per-IP safety ceiling only; see getEndpointType.
            return {
                enabled: true,
                windowMs: baseConfig.mcpWindowMs,
                maxRequests: baseConfig.mcpMaxRequests,
                message: baseConfig.mcpMessage,
                headers: baseConfig.headers
            };
        case 'oauth':
            return {
                enabled: true,
                windowMs: baseConfig.oauthWindowMs,
                maxRequests: baseConfig.oauthMaxRequests,
                message: baseConfig.oauthMessage,
                headers: baseConfig.headers
            };
        case 'oauth-register':
            return {
                enabled: true,
                windowMs: baseConfig.oauthRegisterWindowMs,
                maxRequests: baseConfig.oauthRegisterMaxRequests,
                message: baseConfig.oauthRegisterMessage,
                headers: baseConfig.headers
            };
        case 'auth-session-read':
            // HOS-1153. A ceiling, not an exemption: it still caps a single IP,
            // it just stops ordinary session polling from spending the
            // anti-brute-force budget.
            return {
                enabled: baseConfig.authSessionReadEnabled,
                windowMs: baseConfig.authSessionReadWindowMs,
                maxRequests: baseConfig.authSessionReadMaxRequests,
                message: baseConfig.authSessionReadMessage,
                headers: baseConfig.headers
            };
        case 'public':
            return {
                enabled: baseConfig.publicEnabled,
                windowMs: baseConfig.publicWindowMs,
                maxRequests: baseConfig.publicMaxRequests,
                message: baseConfig.publicMessage,
                headers: baseConfig.headers
            };
        case 'admin':
            return {
                enabled: baseConfig.adminEnabled,
                windowMs: baseConfig.adminWindowMs,
                maxRequests: baseConfig.adminMaxRequests,
                message: baseConfig.adminMessage,
                headers: baseConfig.headers
            };
        case 'protected':
            return {
                enabled: baseConfig.protectedEnabled,
                windowMs: baseConfig.protectedWindowMs,
                maxRequests: baseConfig.protectedMaxRequests,
                message: baseConfig.protectedMessage,
                headers: baseConfig.headers
            };
        case 'webhook':
            return {
                enabled: baseConfig.webhookEnabled,
                windowMs: baseConfig.webhookWindowMs,
                maxRequests: baseConfig.webhookMaxRequests,
                message: baseConfig.webhookMessage,
                headers: baseConfig.headers
            };
        case 'ai-inbound':
            // Intentionally maps to the webhook bucket: high-throughput machine-to-machine
            // traffic with the same traffic profile as webhooks. No new env vars required.
            return {
                enabled: baseConfig.webhookEnabled,
                windowMs: baseConfig.webhookWindowMs,
                maxRequests: baseConfig.webhookMaxRequests,
                message: baseConfig.webhookMessage,
                headers: baseConfig.headers
            };
        case 'make-callback':
            // Intentionally maps to the webhook bucket: Make.com callbacks are machine-to-machine
            // traffic with the same profile as webhooks. No new env vars / Coolify actions needed.
            return {
                enabled: baseConfig.webhookEnabled,
                windowMs: baseConfig.webhookWindowMs,
                maxRequests: baseConfig.webhookMaxRequests,
                message: baseConfig.webhookMessage,
                headers: baseConfig.headers
            };
        default:
            return {
                enabled: baseConfig.enabled,
                windowMs: baseConfig.windowMs,
                maxRequests: baseConfig.maxRequests,
                message: baseConfig.message,
                headers: baseConfig.headers
            };
    }
};

/**
 * Returns true when the request carries a valid internal-request secret (HOS-103).
 *
 * The web app sends `X-Internal-Request: <secret>` on server-to-server SSR
 * fetches over the internal API URL. When it matches the configured
 * `HOSPEDA_INTERNAL_REQUEST_SECRET`, the request is trusted internal traffic and
 * is exempted from the public rate limit — otherwise all SSR traffic (from every
 * visitor) shares one egress-IP bucket and exhausts the public tier.
 *
 * Fail-safe: when the secret is unset (default empty) or the header is
 * missing/mismatched, this returns false and normal rate limiting applies — a
 * misconfiguration can never open a bypass. Both sides are SHA-256-hashed before
 * comparison so the constant-time check runs over fixed-length digests, leaking
 * neither the secret's length nor its content via timing.
 *
 * @param c - The Hono context.
 */
const isTrustedInternalRequest = (c: Context): boolean => {
    const secret = env.HOSPEDA_INTERNAL_REQUEST_SECRET;
    if (!secret) return false;

    const provided = c.req.header('x-internal-request');
    if (!provided) return false;

    const providedHash = createHash('sha256').update(provided).digest();
    const secretHash = createHash('sha256').update(secret).digest();
    return timingSafeEqual(providedHash, secretHash);
};

/**
 * Rate limiting middleware with environment-based configuration.
 * Uses Redis when HOSPEDA_REDIS_URL is configured, otherwise falls back to in-memory.
 */
export const rateLimitMiddleware = async (c: Context, next: Next) => {
    // Skip rate limiting in test environment UNLESS explicitly testing it
    if (env.NODE_ENV === 'test' && !env.HOSPEDA_TESTING_RATE_LIMIT) {
        await next();
        return;
    }

    // (0) HOS-103: exempt trusted internal SSR traffic. Server-to-server calls
    // from the web app carry the shared X-Internal-Request secret; without this
    // bypass, all SSR traffic (from every visitor) collapses into a single
    // egress-IP bucket for the whole public tier and exhausts it. Fail-safe: no
    // secret configured → no request is ever exempted (see isTrustedInternalRequest).
    if (isTrustedInternalRequest(c)) {
        await next();
        return;
    }

    const path = c.req.path;
    // HOS-2754: the warn logs below get a redacted copy. Classification and the
    // healthcheck bypass keep the raw path, so redaction can never move a request
    // to another tier.
    const logPath = redactSecretPaths({ value: path });
    const method = c.req.method.toUpperCase();
    const endpointType = getEndpointType(path, method);
    const config = getRateLimitConfig(endpointType);

    // Skip if rate limiting is disabled for this endpoint type
    if (!config.enabled) {
        await next();
        return;
    }

    // Get client IP using shared extraction utility
    const clientIp = getClientIp({ c });

    // (A) Bypass rate limiting for loopback healthcheck traffic. Docker/Coolify probe the
    // container every ~30s via http://localhost:3001/ — those hits should never fill a bucket.
    // We only bypass when BOTH the source is loopback AND the path is a known healthcheck,
    // so a compromised process opening a local socket can't trivially bypass external limits.
    if (clientIp.startsWith('internal:') && HEALTHCHECK_PATHS.has(path)) {
        await next();
        return;
    }

    // (D) Surface any remaining 'unknown' fallback in logs. With the trust-chain rewrite this
    // should be near-impossible in prod (only fires when there is no socket AND no proxy
    // headers — e.g. a misconfigured test harness). If it appears in monitoring, investigate.
    if (clientIp === 'unknown') {
        apiLogger.warn(
            {
                event: 'rate_limit.unknown_source',
                path: logPath,
                method,
                hasCfConnectingIp: c.req.header('cf-connecting-ip') !== undefined,
                hasForwardedFor: c.req.header('x-forwarded-for') !== undefined,
                hasRealIp: c.req.header('x-real-ip') !== undefined
            },
            'Rate limiter could not identify request source — falling back to shared "unknown" bucket'
        );
    }

    const store = getStore();
    const now = Date.now();
    const windowStart = Math.floor(now / config.windowMs) * config.windowMs;
    const resetTime = windowStart + config.windowMs;

    // Composite key: endpointType + IP for proper per-tier rate limiting
    const storeKey = `${endpointType}:${clientIp}`;

    // Get current rate limit data
    const currentData = await store.get(storeKey);
    let count = 0;

    if (currentData && currentData.windowStart === windowStart) {
        // Still in the same window
        count = currentData.count;
    }

    // Check if rate limit exceeded
    if (count >= config.maxRequests) {
        // Preserve existing CORS headers before setting rate limit headers
        const existingCorsHeaders = [
            'Access-Control-Allow-Origin',
            'Access-Control-Allow-Methods',
            'Access-Control-Allow-Headers',
            'Access-Control-Allow-Credentials',
            'Access-Control-Max-Age'
        ];

        const corsHeaders: Record<string, string> = {};
        for (const corsHeader of existingCorsHeaders) {
            const existingValue = c.res.headers.get(corsHeader);
            if (existingValue) {
                corsHeaders[corsHeader] = existingValue;
            }
        }

        // Create response manually with proper status code and headers
        const responseBody = {
            success: false,
            error: {
                code: 'RATE_LIMIT_EXCEEDED',
                message: config.message,
                reason: 'RATE_LIMIT_EXCEEDED'
            }
        };

        // Create headers object with all necessary headers
        const responseHeaders = new Headers();
        responseHeaders.set('Content-Type', 'application/json');

        setRateLimitHeaders({
            target: responseHeaders,
            style: config.headers,
            limit: config.maxRequests.toString(),
            remaining: '0',
            reset: Math.floor(resetTime / 1000).toString(),
            typeTag: endpointType
        });

        // Add preserved CORS headers
        for (const [header, value] of Object.entries(corsHeaders)) {
            responseHeaders.set(header, value);
        }
        return new Response(JSON.stringify(responseBody), {
            status: 429,
            headers: responseHeaders
        });
    }

    // Update rate limit data
    await store.set(storeKey, { count: count + 1, windowStart }, config.windowMs);

    // Set rate limit headers for successful requests based on configured header style.
    setRateLimitHeaders({
        target: c,
        style: config.headers,
        limit: config.maxRequests.toString(),
        remaining: (config.maxRequests - count - 1).toString(),
        reset: Math.floor(resetTime / 1000).toString(),
        typeTag: endpointType
    });

    // Log rate limit activity for monitoring
    if (count > config.maxRequests * 0.8) {
        // Warn when approaching limit
        apiLogger.warn({
            message: `Rate limit approaching for ${endpointType} endpoint`,
            clientIp,
            path: logPath,
            endpointType,
            count: count + 1,
            limit: config.maxRequests,
            remaining: config.maxRequests - count - 1
        });
    }

    // Continue to next middleware
    await next();
};

// ─── Keyed Rate Limit Middleware ──────────────────────────────────────────────

/**
 * Options for the email-keyed (or any-key-keyed) rate limit middleware.
 *
 * @property requests - Maximum requests allowed in the window.
 * @property windowMs - Window duration in milliseconds.
 * @property keyPrefix - Unique prefix to avoid key collisions across different routes.
 * @property keyExtractor - Returns the raw key for the current request (e.g. email address).
 *   Return `null` to SKIP this limiter for the current request (IP limiter still applies upstream).
 *   The raw key is normalised with `SHA-256` before being stored, so no PII is persisted.
 */
export interface KeyedRateLimitOptions {
    readonly requests: number;
    readonly windowMs: number;
    readonly keyPrefix: string;
    readonly keyExtractor: (c: Context) => string | null;
}

/**
 * Creates a keyed rate-limit middleware that limits requests per an arbitrary
 * key extracted from the request context (e.g. the guest's email address).
 *
 * Behaviour:
 * - `keyExtractor` returns `null` → middleware is a no-op for this request.
 * - The raw key is hashed with SHA-256 before writing to the store, ensuring
 *   that email addresses (PII) are never persisted in plaintext.
 * - Final Redis/memory key: `ratelimit:{keyPrefix}:{sha256hex(rawKey)}`.
 * - On limit exceeded: returns HTTP 429 with `Retry-After` header and a JSON
 *   body containing `{ success: false, error: { code: 'RATE_LIMIT_EXCEEDED', reason: 'RATE_LIMIT_EXCEEDED' } }`.
 *
 * @param options - Rate-limit configuration.
 * @returns Hono middleware handler.
 *
 * @example
 * ```ts
 * const emailLimiter = createKeyedRateLimitMiddleware({
 *   requests: 5,
 *   windowMs: 60 * 60 * 1000, // 1 hour
 *   keyPrefix: 'conv:initiate:email',
 *   keyExtractor: (c) => (c.req.valid('json').email ?? '').toLowerCase().trim() || null,
 * });
 * ```
 */
export const createKeyedRateLimitMiddleware = (
    options: KeyedRateLimitOptions
): ((c: Context, next: Next) => Promise<Response | undefined>) => {
    const { requests, windowMs, keyPrefix, keyExtractor } = options;

    return async (c: Context, next: Next): Promise<Response | undefined> => {
        // Skip in test environment unless explicitly testing
        if (env.NODE_ENV === 'test' && !env.HOSPEDA_TESTING_RATE_LIMIT) {
            await next();
            return undefined;
        }

        // Extract the raw key; null means skip this limiter
        const rawKey = keyExtractor(c);
        if (rawKey === null) {
            await next();
            return undefined;
        }

        // Hash the raw key so PII is never stored in plaintext
        const keyHash = createHash('sha256').update(rawKey).digest('hex');
        const storeKey = `ratelimit:${keyPrefix}:${keyHash}`;

        const baseRateLimitConfig = getBaseRateLimitConfig();
        const store = getStore();
        const now = Date.now();
        const windowStart = Math.floor(now / windowMs) * windowMs;
        const resetTime = windowStart + windowMs;

        const currentData = await store.get(storeKey);
        let count = 0;

        if (currentData && currentData.windowStart === windowStart) {
            count = currentData.count;
        }

        if (count >= requests) {
            const retryAfterSec = Math.ceil((resetTime - now) / 1000);
            const responseBody = {
                success: false,
                error: {
                    code: 'RATE_LIMIT_EXCEEDED',
                    message: 'Too many requests. Please try again later.',
                    reason: 'RATE_LIMIT_EXCEEDED'
                }
            };

            const headers = new Headers();
            headers.set('Content-Type', 'application/json');
            headers.set('Retry-After', retryAfterSec.toString());
            setRateLimitHeaders({
                target: headers,
                style: baseRateLimitConfig.headers,
                limit: requests.toString(),
                remaining: '0',
                reset: Math.floor(resetTime / 1000).toString(),
                typeTag: 'keyed'
            });

            return new Response(JSON.stringify(responseBody), {
                status: 429,
                headers
            });
        }

        await store.set(storeKey, { count: count + 1, windowStart }, windowMs);

        setRateLimitHeaders({
            target: c,
            style: baseRateLimitConfig.headers,
            limit: requests.toString(),
            remaining: (requests - count - 1).toString(),
            reset: Math.floor(resetTime / 1000).toString(),
            typeTag: 'keyed'
        });

        await next();
        return undefined;
    };
};

// ─── Sliding-Window Per-User Rate Limiter ─────────────────────────────────────

/**
 * Options for the per-user sliding-window rate limiter.
 *
 * @property windowMs - Width of the sliding window in milliseconds (e.g. 60_000 for 1 min).
 * @property max - Maximum number of requests allowed inside the window.
 * @property keyPrefix - Unique prefix for this limiter instance (avoids key collisions
 *   between different protected endpoints). Defaults to `"sw"`.
 */
export interface SlidingWindowPerUserOptions {
    readonly windowMs: number;
    readonly max: number;
    readonly keyPrefix?: string;
    readonly buildExceededMessage?: (params: { readonly retryAfterSec: number }) => string;
}

/**
 * In-memory store for per-user sliding-window rate limiting.
 *
 * Each value is an array of request timestamps (epoch ms) recorded during the
 * current window. Timestamps older than `windowMs` are pruned on every check so
 * the array never grows without bound during a session, and the periodic cleanup
 * sweep below removes stale keys that have had no recent activity.
 *
 * NOTE: This store is PROCESS-LOCAL. When the API runs across multiple instances
 * (e.g. multiple Coolify replicas behind a load balancer) each instance maintains
 * its own counters, so the effective per-user limit is `max * instanceCount`.
 *
 * TODO(SPEC-079-redis): Replace the in-memory backend with a Redis sorted-set
 * implementation (ZADD / ZREMRANGEBYSCORE / ZCARD) when multi-instance traffic
 * is observed. The `SlidingWindowStore` interface below is the contract for that
 * backend. Selection via `HOSPEDA_RATE_LIMIT_BACKEND=redis`.
 */
const slidingWindowMemoryStore = new Map<string, number[]>();

/** Interval in ms between cleanup sweeps of the sliding-window store. */
const SW_CLEANUP_INTERVAL_MS = 60_000; // 1 minute

/**
 * Removes entries whose entire timestamp array is older than `maxAgeMs`.
 * Called by the periodic sweep and exported for test use.
 *
 * @param maxAgeMs - Entries untouched for longer than this are deleted.
 */
export function cleanupSlidingWindowEntries(maxAgeMs: number): void {
    const now = Date.now();
    for (const [key, timestamps] of slidingWindowMemoryStore.entries()) {
        if (timestamps.length === 0 || now - (timestamps[timestamps.length - 1] ?? 0) > maxAgeMs) {
            slidingWindowMemoryStore.delete(key);
        }
    }
}

/** Handle for the sliding-window cleanup interval (undefined in test env). */
let swCleanupInterval: ReturnType<typeof setInterval> | undefined;

// pre-validation: must use process.env directly (module-level, before validateApiEnv() runs)
if (process.env.NODE_ENV !== 'test') {
    swCleanupInterval = setInterval(
        () => cleanupSlidingWindowEntries(SW_CLEANUP_INTERVAL_MS * 10),
        SW_CLEANUP_INTERVAL_MS
    );
    swCleanupInterval.unref();
}

/**
 * Stops the sliding-window cleanup interval. Call during graceful shutdown.
 */
export function stopSlidingWindowCleanupInterval(): void {
    if (swCleanupInterval) {
        clearInterval(swCleanupInterval);
        swCleanupInterval = undefined;
    }
}

/**
 * Clears the entire sliding-window in-memory store. Useful for test isolation.
 */
export function clearSlidingWindowStore(): void {
    slidingWindowMemoryStore.clear();
}

/**
 * Abstract store contract for the sliding-window rate limiter.
 *
 * The in-memory implementation is the default. A Redis implementation using
 * sorted sets (ZADD / ZREMRANGEBYSCORE / ZCARD) satisfies this interface for
 * multi-instance deployments. Select via `HOSPEDA_RATE_LIMIT_BACKEND=redis`.
 */
export interface SlidingWindowStore {
    /**
     * Records a new request timestamp for `key` and returns the number of
     * requests recorded inside the `[now - windowMs, now]` window (after
     * pruning expired entries).
     */
    record(key: string, windowMs: number): Promise<number>;

    /**
     * Returns the number of requests recorded inside the window without
     * adding a new entry.
     */
    count(key: string, windowMs: number): Promise<number>;

    /** Returns the timestamp (ms) of the oldest request inside the window, or undefined. */
    oldestInWindow(key: string, windowMs: number): Promise<number | undefined>;

    /** Atomically records only while the active request count is below max. */
    consumeIfBelow(key: string, windowMs: number, max: number): Promise<boolean>;
}

/**
 * Conditional per-identity consumer backed by the API's sliding-window store.
 * The configured store enforces the cap atomically. Memory mode is per process;
 * multi-instance deployments must use Redis. Redis failure follows the existing
 * fail-open policy and falls back to a per-process cap until Redis recovers.
 */
export function createConditionalSlidingWindowConsumer(opts: {
    readonly windowMs: number;
    readonly max: number;
    readonly keyPrefix: string;
}): {
    readonly count: (identity: string) => Promise<number>;
    readonly consume: (identity: string) => Promise<boolean>;
} {
    const store = (): SlidingWindowStore => resolveDefaultSlidingWindowStore();
    const keyFor = (identity: string) => `${opts.keyPrefix}:${identity}`;
    return {
        count(identity) {
            return store().count(keyFor(identity), opts.windowMs);
        },
        async consume(identity) {
            const key = keyFor(identity);
            return store().consumeIfBelow(key, opts.windowMs, opts.max);
        }
    };
}

// ─── Redis Sliding-Window Store ───────────────────────────────────────────────

/**
 * Key prefix namespace for sliding-window sorted sets in Redis.
 * Concatenated with the caller-supplied `keyPrefix` and user identity to form
 * the full Redis key, e.g. `rl:slide:upload:protected:user-uuid`.
 */
const REDIS_SW_NAMESPACE = 'rl:slide:';

/**
 * Redis sorted-set implementation of {@link SlidingWindowStore}.
 *
 * Each key stores a sorted set where every member is a unique request token
 * (epoch-ms + random suffix to allow duplicate timestamps) and the score is
 * the request timestamp in epoch milliseconds.
 *
 * Operations performed per request (sequential individual commands):
 *   1. ZREMRANGEBYSCORE — prune entries older than the window (O(log N + M))
 *   2. ZADD             — record the new request (O(log N))
 *   3. ZCARD            — count remaining entries (O(1))
 *   4. EXPIRE           — refresh TTL (O(1))
 *
 * ### Fail-open behaviour
 * If Redis is unavailable (connection error, timeout, or `getRedisClient()`
 * returns `undefined`), every operation falls back to the in-memory store and
 * logs a warning. The rate limit is NOT enforced from Redis in that case, but
 * the API request is NEVER blocked solely because of a Redis failure.
 */
export class RedisSlidingWindowStore implements SlidingWindowStore {
    /** Atomically prunes, checks the cap, records and refreshes TTL in Redis. */
    async consumeIfBelow(key: string, windowMs: number, max: number): Promise<boolean> {
        const redisKey = `${REDIS_SW_NAMESPACE}${key}`;
        const now = Date.now();
        const cutoff = now - windowMs;
        const member = `${now}-${Math.random().toString(36).slice(2, 8)}`;
        const ttlSeconds = Math.ceil(windowMs / 1000) + 10;
        try {
            const redis = await getRedisClient();
            if (!redis) return inMemorySlidingWindowStore.consumeIfBelow(key, windowMs, max);
            const result = await redis.eval(
                "redis.call('ZREMRANGEBYSCORE', KEYS[1], '-inf', ARGV[1]); local n = redis.call('ZCARD', KEYS[1]); if n >= tonumber(ARGV[2]) then return 0 end; redis.call('ZADD', KEYS[1], ARGV[3], ARGV[4]); redis.call('EXPIRE', KEYS[1], ARGV[5]); return 1",
                1,
                redisKey,
                String(cutoff),
                String(max),
                String(now),
                member,
                String(ttlSeconds)
            );
            return Number(result) === 1;
        } catch (error) {
            apiLogger.warn(
                { error, key },
                'RedisSlidingWindowStore.consumeIfBelow: Redis unavailable, using in-memory fallback'
            );
            return inMemorySlidingWindowStore.consumeIfBelow(key, windowMs, max);
        }
    }

    /**
     * Records a new request and returns the count within the window.
     * Uses sequential ZREMRANGEBYSCORE -> ZADD -> ZCARD -> EXPIRE commands.
     *
     * @param key - Store key (already includes keyPrefix + identity).
     * @param windowMs - Sliding window width in milliseconds.
     * @returns Number of requests in [now - windowMs, now] after recording.
     */
    async record(key: string, windowMs: number): Promise<number> {
        const redisKey = `${REDIS_SW_NAMESPACE}${key}`;
        const now = Date.now();
        const cutoff = now - windowMs;
        // TTL = window + 10 s buffer to handle clock skew
        const ttlSeconds = Math.ceil(windowMs / 1000) + 10;
        // Unique member: timestamp + 6-char random suffix prevents collision on same ms
        const member = `${now}-${Math.random().toString(36).slice(2, 8)}`;

        try {
            const redis = await getRedisClient();
            if (!redis) {
                apiLogger.warn(
                    { key },
                    'RedisSlidingWindowStore.record: Redis unavailable, using in-memory fallback'
                );
                return inMemorySlidingWindowStore.record(key, windowMs);
            }

            await redis.zremrangebyscore(redisKey, '-inf', cutoff);
            await redis.zadd(redisKey, now, member);
            const count = await redis.zcard(redisKey);
            await redis.expire(redisKey, ttlSeconds);

            return count;
        } catch (error) {
            apiLogger.warn(
                { error, key },
                'RedisSlidingWindowStore.record: unexpected error, using in-memory fallback'
            );
            return inMemorySlidingWindowStore.record(key, windowMs);
        }
    }

    /**
     * Returns the count of requests within the window without recording a new one.
     * Uses ZREMRANGEBYSCORE (prune expired) then ZCARD (count active).
     *
     * @param key - Store key.
     * @param windowMs - Sliding window width in milliseconds.
     * @returns Number of requests in [now - windowMs, now].
     */
    async count(key: string, windowMs: number): Promise<number> {
        const redisKey = `${REDIS_SW_NAMESPACE}${key}`;
        const now = Date.now();
        const cutoff = now - windowMs;

        try {
            const redis = await getRedisClient();
            if (!redis) {
                apiLogger.warn(
                    { key },
                    'RedisSlidingWindowStore.count: Redis unavailable, using in-memory fallback'
                );
                return inMemorySlidingWindowStore.count(key, windowMs);
            }

            await redis.zremrangebyscore(redisKey, '-inf', cutoff);
            const count = await redis.zcard(redisKey);
            return count;
        } catch (error) {
            apiLogger.warn(
                { error, key },
                'RedisSlidingWindowStore.count: unexpected error, using in-memory fallback'
            );
            return inMemorySlidingWindowStore.count(key, windowMs);
        }
    }

    /**
     * Returns the timestamp (ms) of the oldest request inside the window, or undefined.
     * Uses ZRANGEBYSCORE with LIMIT 0 1 to fetch only the lowest-score member.
     *
     * @param key - Store key.
     * @param windowMs - Sliding window width in milliseconds.
     * @returns Oldest request timestamp in ms, or undefined if no entries in window.
     */
    async oldestInWindow(key: string, windowMs: number): Promise<number | undefined> {
        const redisKey = `${REDIS_SW_NAMESPACE}${key}`;
        const now = Date.now();
        const cutoff = now - windowMs;

        try {
            const redis = await getRedisClient();
            if (!redis) {
                return inMemorySlidingWindowStore.oldestInWindow(key, windowMs);
            }

            const members = await redis.zrangebyscore(redisKey, cutoff, '+inf', 'LIMIT', 0, 1);
            if (!members || members.length === 0) {
                return undefined;
            }

            // Member format: "<timestamp>-<random>". Extract the timestamp prefix.
            const member = members[0];
            if (!member) return undefined;
            const dashIdx = member.indexOf('-');
            if (dashIdx === -1) return undefined;
            const ts = Number(member.slice(0, dashIdx));
            return Number.isFinite(ts) ? ts : undefined;
        } catch (error) {
            apiLogger.warn(
                { error, key },
                'RedisSlidingWindowStore.oldestInWindow: unexpected error, using in-memory fallback'
            );
            return inMemorySlidingWindowStore.oldestInWindow(key, windowMs);
        }
    }
}

/**
 * Singleton Redis sliding-window store instance.
 * Created lazily on first use; shared across all middleware instances that
 * select the Redis backend.
 */
let redisSlidingWindowStoreInstance: RedisSlidingWindowStore | undefined;

/**
 * Returns the singleton {@link RedisSlidingWindowStore} instance.
 * Creates it on first call.
 */
function getRedisSlidingWindowStore(): RedisSlidingWindowStore {
    if (!redisSlidingWindowStoreInstance) {
        redisSlidingWindowStoreInstance = new RedisSlidingWindowStore();
    }
    return redisSlidingWindowStoreInstance;
}

/**
 * Resets the Redis sliding-window store singleton. For testing only.
 */
export function resetRedisSlidingWindowStore(): void {
    redisSlidingWindowStoreInstance = undefined;
}

// ─── In-memory Sliding-Window Store ──────────────────────────────────────────

/** In-memory implementation of {@link SlidingWindowStore}. */
const inMemorySlidingWindowStore: SlidingWindowStore = {
    async consumeIfBelow(key: string, windowMs: number, max: number): Promise<boolean> {
        const now = Date.now();
        const cutoff = now - windowMs;
        const existing = slidingWindowMemoryStore.get(key) ?? [];
        const pruned = existing.filter((ts) => ts > cutoff);
        if (pruned.length >= max) {
            slidingWindowMemoryStore.set(key, pruned);
            return false;
        }
        pruned.push(now);
        slidingWindowMemoryStore.set(key, pruned);
        return true;
    },
    async record(key: string, windowMs: number): Promise<number> {
        const now = Date.now();
        const cutoff = now - windowMs;
        const existing = slidingWindowMemoryStore.get(key) ?? [];
        // Prune timestamps outside the window
        const pruned = existing.filter((ts) => ts > cutoff);
        pruned.push(now);
        slidingWindowMemoryStore.set(key, pruned);
        return pruned.length;
    },

    async count(key: string, windowMs: number): Promise<number> {
        const now = Date.now();
        const cutoff = now - windowMs;
        const existing = slidingWindowMemoryStore.get(key) ?? [];
        return existing.filter((ts) => ts > cutoff).length;
    },

    async oldestInWindow(key: string, windowMs: number): Promise<number | undefined> {
        const now = Date.now();
        const cutoff = now - windowMs;
        const existing = slidingWindowMemoryStore.get(key) ?? [];
        const inWindow = existing.filter((ts) => ts > cutoff);
        return inWindow[0];
    }
};

/**
 * Resolves the default {@link SlidingWindowStore} based on the env var
 * `HOSPEDA_RATE_LIMIT_BACKEND`.
 *
 * - `'redis'` → {@link RedisSlidingWindowStore} (with automatic fail-open fallback
 *   to in-memory when Redis is unavailable).
 * - `'memory'` (default) → in-process {@link inMemorySlidingWindowStore}.
 *
 * Resolved on the FIRST REQUEST, not when the factory is called (HOS-325).
 *
 * The established pattern in this codebase is a module-level
 * `const limiter = createSlidingWindowPerUserRateLimit({...})`, so "factory call
 * time" is really "module import time" — which happens before `validateApiEnv()`
 * runs. Reading `env` there threw `Cannot read properties of undefined` for any
 * route file that mounts a limiter at module scope and is imported directly by a
 * unit test, and in the app it meant the backend was picked from an env that was
 * not validated yet. Deferring to the first request keeps the single-lookup
 * optimisation (the result is memoised) while removing both problems.
 */
let memoizedDefaultStore: SlidingWindowStore | undefined;

function resolveDefaultSlidingWindowStore(): SlidingWindowStore {
    if (memoizedDefaultStore === undefined) {
        // `env` is optional-chained on purpose: this can still run before
        // validation in a test that imports a route module directly, and the
        // documented default (memory) is the right degradation.
        memoizedDefaultStore =
            env?.HOSPEDA_RATE_LIMIT_BACKEND === 'redis'
                ? getRedisSlidingWindowStore()
                : inMemorySlidingWindowStore;
    }
    return memoizedDefaultStore;
}

/**
 * Test-only reset of the memoised default store, so a suite that changes
 * `HOSPEDA_RATE_LIMIT_BACKEND` is not served a store resolved by an earlier one.
 */
export function resetDefaultSlidingWindowStore(): void {
    memoizedDefaultStore = undefined;
}

/**
 * Factory that creates a Hono middleware enforcing a per-user sliding-window
 * rate limit on the decorated endpoint.
 *
 * Usage:
 * ```ts
 * import { createSlidingWindowPerUserRateLimit } from '../middlewares/rate-limit';
 *
 * export const adminUploadRoute = createAdminRoute({
 *   // ...
 *   options: {
 *     middlewares: [
 *       createSlidingWindowPerUserRateLimit({ windowMs: 60_000, max: 30 })
 *     ]
 *   }
 * });
 * ```
 *
 * ### Behaviour
 * - Extracts the authenticated user ID from the Hono context via `c.get('actor')`.
 *   Falls back to the client IP when no actor is available (should not happen on
 *   authenticated endpoints, but prevents a hard crash).
 * - Returns HTTP 429 with `Retry-After` and `X-RateLimit-*` headers when the
 *   window is full.
 * - Continues normally and sets informational headers on allowed requests.
 *
 * ### Backend selection
 * When `store` is omitted the backend is selected from `HOSPEDA_RATE_LIMIT_BACKEND`:
 * - `'redis'` → {@link RedisSlidingWindowStore} with fail-open fallback to in-memory.
 * - `'memory'` (default) → process-local in-memory store.
 * Passing an explicit `store` overrides the env-based selection entirely, which is
 * useful for tests and custom backends.
 *
 * @param opts - Configuration: windowMs, max, optional keyPrefix.
 * @param store - Optional storage backend. When omitted, selected from env.
 * @returns A Hono `MiddlewareHandler`.
 */
export function createSlidingWindowPerUserRateLimit(
    opts: SlidingWindowPerUserOptions,
    store?: SlidingWindowStore
): (c: Context, next: Next) => Promise<Response | undefined> {
    // The store is resolved on first use, NOT here: a module-level
    // `createSlidingWindowPerUserRateLimit(...)` runs at import time, before
    // `validateApiEnv()`. An explicitly injected store still wins outright.
    // `resolveDefaultSlidingWindowStore` memoises, so this stays a single lookup.
    const getStoreForRequest = (): SlidingWindowStore =>
        store ?? resolveDefaultSlidingWindowStore();
    const { windowMs, max, keyPrefix = 'sw', buildExceededMessage } = opts;

    return async (c: Context, next: Next): Promise<Response | undefined> => {
        // Skip in test environment unless explicitly testing
        if (env.NODE_ENV === 'test' && !env.HOSPEDA_TESTING_RATE_LIMIT) {
            await next();
            return undefined;
        }

        // ── Extract identity ──────────────────────────────────────────────────
        // Prefer actor.id (authenticated user) so the limit is per-user, not
        // per-IP. Fall back to IP for belt-and-suspenders safety.
        const actor = c.get('actor') as { id?: string } | undefined;
        const identity =
            actor?.id && actor.id !== '00000000-0000-4000-8000-000000000000'
                ? actor.id
                : getClientIp({ c });

        const storeKey = `${keyPrefix}:${identity}`;

        // ── Check current count BEFORE recording ──────────────────────────────
        const currentCount = await getStoreForRequest().count(storeKey, windowMs);

        if (currentCount >= max) {
            // Calculate Retry-After from the oldest timestamp in the window
            const oldest = await getStoreForRequest().oldestInWindow(storeKey, windowMs);
            const retryAfterMs = oldest === undefined ? windowMs : windowMs - (Date.now() - oldest);
            const retryAfterSec = Math.max(1, Math.ceil(retryAfterMs / 1000));
            const resetEpochSec = Math.ceil((Date.now() + retryAfterMs) / 1000);

            apiLogger.warn(
                {
                    event: 'rate_limit.exceeded',
                    identity,
                    path: redactSecretPaths({ value: c.req.path }),
                    keyPrefix,
                    count: currentCount,
                    max
                },
                'Per-user sliding-window rate limit exceeded'
            );

            const responseBody = {
                success: false,
                error: {
                    code: 'RATE_LIMIT_EXCEEDED',
                    message:
                        buildExceededMessage?.({ retryAfterSec }) ??
                        'Too many requests. Please try again later.',
                    reason: 'RATE_LIMIT_EXCEEDED',
                    details: {
                        retryAfter: retryAfterSec
                    }
                }
            };

            const headers = new Headers();
            headers.set('Content-Type', 'application/json');
            headers.set('Retry-After', retryAfterSec.toString());
            setRateLimitHeaders({
                target: headers,
                style: getBaseRateLimitConfig().headers,
                limit: max.toString(),
                remaining: '0',
                reset: resetEpochSec.toString()
            });

            return new Response(JSON.stringify(responseBody), {
                status: 429,
                headers
            });
        }

        // ── Record request and set informational headers ──────────────────────
        const newCount = await getStoreForRequest().record(storeKey, windowMs);
        const remaining = Math.max(0, max - newCount);
        const resetEpochSec = Math.ceil((Date.now() + windowMs) / 1000);

        setRateLimitHeaders({
            target: c,
            style: getBaseRateLimitConfig().headers,
            limit: max.toString(),
            remaining: remaining.toString(),
            reset: resetEpochSec.toString()
        });

        await next();
        return undefined;
    };
}
