/**
 * Server-side session validation for Better Auth.
 *
 * Provides a TanStack Start server function that validates the current
 * user session by forwarding cookies to the ADMIN Better Auth instance
 * (`ADMIN_AUTH_BASE_PATH`, HOS-2766) with the admin surface header.
 * Used by route beforeLoad guards to protect authenticated routes.
 *
 * @module auth-session
 */

import { ADMIN_AUTH_BASE_PATH } from '@repo/config';
import { createServerFn } from '@tanstack/react-start';
import { getRequest } from '@tanstack/react-start/server';
import { adminFetch } from './api/admin-fetch';

/**
 * Auth state returned by the session validation
 */
export interface AuthState {
    readonly userId: string | null;
    readonly isAuthenticated: boolean;
    /**
     * Every role the authenticated user holds (HOS-296). Sourced from
     * `/api/v1/public/auth/me`'s `data.actor.roles` — NOT from Better Auth's
     * `get-session`, which no longer carries any role at all (the
     * `additionalFields` column mapping is gone with the dropped `users.role`
     * column). Empty on an unauthenticated session or a failed/unparseable
     * `/auth/me` response — the lowest-privilege default.
     */
    readonly roles: readonly string[];
    readonly permissions: readonly string[];
    readonly passwordChangeRequired: boolean;
    readonly displayName: string | null;
    readonly email: string | null;
    readonly avatar: string | null;
    readonly emailVerified: boolean;
    /**
     * The account's saved web-locale preference (`user.settings.languageWeb`),
     * read off the Better Auth session's `settings` additionalField (HOS-609).
     * `null` for a guest, an account with no stored preference, or an
     * unparseable `settings` value — callers treat `null` as "no signal" and
     * fall through to the next precedence step.
     */
    readonly languageWeb: string | null;
    /**
     * The account's saved admin-panel locale preference
     * (`user.settings.languageAdmin`, falling back to the legacy
     * `user.settings.language`), read off the same session `settings` field
     * (HOS-992). `null` when nothing is stored. Seeds the panel's locale on the
     * server render; the live value comes from the user profile.
     */
    readonly languageAdmin: string | null;
    /**
     * The session, or the permissions that come with it, could not be read: the
     * API did not answer, timed out or failed with a 5xx (HOS-4465). Always
     * comes with `isAuthenticated: false` and no permissions, so a caller that
     * ignores it stays closed.
     */
    readonly isUnreadable?: boolean;
}

/**
 * Server function to validate the current session via Better Auth API.
 *
 * Forwards the request cookies to the Better Auth get-session endpoint.
 * Returns the authentication state including the user ID.
 *
 * @returns Auth state with userId and isAuthenticated flag
 */
/**
 * Default unauthenticated state
 */
const UNAUTHENTICATED_STATE: AuthState = {
    userId: null,
    isAuthenticated: false,
    roles: [],
    permissions: [],
    passwordChangeRequired: false,
    displayName: null,
    email: null,
    avatar: null,
    emailVerified: false,
    languageWeb: null,
    languageAdmin: null
} as const;

/** The closed state of a session that could not be read (HOS-4465). */
export const UNREADABLE_STATE: AuthState = {
    ...UNAUTHENTICATED_STATE,
    isUnreadable: true
} as const;

/** How long one session read may take before it counts as not answered. */
const SESSION_READ_TIMEOUT_MS = 10_000;

/** An upstream answer, or `null` when it could not be read. */
type SessionAnswer = { readonly ok: boolean; readonly body: unknown } | null;

/**
 * Performs one of the two session reads. A network error, a timeout or a 5xx is
 * `null`; anything the API did say (401 included) is an answer. A body that is
 * not JSON is an answer without data.
 *
 * @param params - RO: `{ url, headers, timeoutMs }`.
 * @returns The {@link SessionAnswer}.
 */
async function readSessionAnswer({
    url,
    headers,
    timeoutMs
}: {
    readonly url: string;
    readonly headers: Record<string, string>;
    readonly timeoutMs: number;
}): Promise<SessionAnswer> {
    let text: string;
    let ok: boolean;
    try {
        const response = await adminFetch({
            url,
            init: { headers, signal: AbortSignal.timeout(timeoutMs) }
        });
        if (response.status >= 500) return null;
        ok = response.ok;
        text = await response.text();
    } catch {
        return null;
    }
    try {
        return { ok, body: JSON.parse(text) };
    } catch {
        return { ok, body: null };
    }
}

/**
 * Parses the Better Auth session's `settings` additionalField into a plain
 * record. The field is mapped as a plain column on the `users` table, but
 * nothing here assumes a fixed wire shape: it may arrive already parsed (a
 * plain object, over an in-process call) or as a JSON string (a stringified
 * column value serialized across the HTTP hop `resolveAuthSession` makes to
 * the admin `get-session`). Anything else resolves to `null`.
 *
 * @param rawSettings - The session user's raw `settings` value, of unknown shape.
 * @returns The settings record, or `null`.
 */
function parseSettings(rawSettings: unknown): Record<string, unknown> | null {
    let settings: unknown = rawSettings;

    if (typeof settings === 'string') {
        try {
            settings = JSON.parse(settings);
        } catch {
            return null;
        }
    }

    if (!settings || typeof settings !== 'object') {
        return null;
    }

    return settings as Record<string, unknown>;
}

/**
 * Extracts `languageWeb` out of the session `settings` (HOS-609). Absent,
 * malformed JSON or a non-string value resolves to `null`, treated by every
 * caller as "no account preference".
 *
 * @param rawSettings - The session user's raw `settings` value, of unknown shape.
 * @returns The saved web-locale preference, or `null`.
 */
function extractLanguageWeb(rawSettings: unknown): string | null {
    const languageWeb = parseSettings(rawSettings)?.languageWeb;
    return typeof languageWeb === 'string' ? languageWeb : null;
}

/**
 * Extracts the admin-panel locale out of the session `settings` (HOS-992):
 * `languageAdmin`, else the legacy single `language` field, else `null`. The
 * fallback mirrors the preferences page, which shows the legacy value as the
 * selected one until a per-surface value is saved.
 *
 * @param rawSettings - The session user's raw `settings` value, of unknown shape.
 * @returns The saved admin-locale preference, or `null`.
 */
function extractLanguageAdmin(rawSettings: unknown): string | null {
    const settings = parseSettings(rawSettings);
    const value = settings?.languageAdmin ?? settings?.language;
    return typeof value === 'string' ? value : null;
}

/**
 * Resolve the admin auth state by talking to the API, given an already-known
 * API base URL and the forwarded request cookie.
 *
 * Extracted from {@link fetchAuthSession} so the network/parse logic can be
 * unit-tested without a TanStack Start request context.
 *
 * Both upstream calls (`get-session` and `/auth/me`) depend only on the cookie,
 * not on each other, so they run in parallel (BETA-71 — removes one sequential
 * round-trip per protected navigation). The `/auth/me` result is consumed ONLY
 * after the session is confirmed valid, so an unauthenticated cookie never
 * yields roles/permissions.
 *
 * **HOS-4465 — "could not read" is not "no session".** A network error, a
 * timeout or a 5xx in `get-session` yields {@link UNREADABLE_STATE}. So does one
 * in `/auth/me` when the session is good: permissions that could not be read are
 * not "no permissions", which would send the person to the access-denied page.
 * Both states are closed. A 401, an empty session and any other 4xx keep their
 * meaning.
 *
 * **HOS-1153 — why the internal-request secret belongs here.** This function
 * runs SERVER-side (it is the body of a `createServerFn`), so every admin user
 * reaches the API from the same container. The API sees the container's private
 * address on the socket and no `cf-connecting-ip`/`x-forwarded-for`, so it keys
 * the rate-limit bucket as `proxy:<admin-container-ip>` — ONE bucket for the
 * whole panel rather than one per operator. Sending the shared
 * `X-Internal-Request` secret is exactly the fix HOS-103 shipped for `apps/web`:
 * the API recognises the traffic as trusted server-to-server and exempts it.
 *
 * **The secret must only ever travel over the INTERNAL URL.** This function
 * honours whatever its caller hands it; {@link fetchAuthSession} is where that
 * gate is applied. The gate is not hygiene — a leaked secret does not merely
 * cost the admin its exemption: `isTrustedInternalRequest` runs at step (0) of
 * `rateLimitMiddleware`, before the endpoint is even classified, and calls
 * `next()` without emitting a single limit header. A leaked secret disables
 * rate limiting for the WHOLE API. `hospeda-admin-prod` holds
 * `HOSPEDA_API_URL=https://api.hospeda.com.ar` (read 2026-09-21), which is
 * fronted by Cloudflare — and Cloudflare terminates TLS, so on that hop the
 * header would be readable in edge logs, WAF rules and any capture. HOS-103
 * confined this secret to the internal network by design; the admin keeps that
 * confinement instead of quietly widening it.
 *
 * Fails safe at both ends: no internal URL means no header, and no secret means
 * no header — never an open bypass.
 *
 * @param params - RO: `{ apiUrl, cookieHeader, internalRequestSecret? }`. The
 *   secret is optional: when absent (local dev, an environment with no internal
 *   URL, or one that has not configured it) the calls go out unchanged and are
 *   rate-limited normally.
 * @param params.timeoutMs - How long each read may take.
 * @returns The resolved {@link AuthState}, or a closed state.
 */
export async function resolveAuthSession({
    apiUrl,
    cookieHeader,
    internalRequestSecret,
    timeoutMs = SESSION_READ_TIMEOUT_MS
}: {
    readonly apiUrl: string;
    readonly cookieHeader: string;
    readonly internalRequestSecret?: string | undefined;
    readonly timeoutMs?: number;
}): Promise<AuthState> {
    const headers: Record<string, string> = { cookie: cookieHeader };
    if (internalRequestSecret) {
        headers['X-Internal-Request'] = internalRequestSecret;
    }

    // HOS-2766: the admin has its own Better Auth instance. adminFetch adds
    // the admin surface header, so `/auth/me` also resolves the ADMIN
    // session (the web session of the same browser is never read here).
    const [session, me] = await Promise.all([
        readSessionAnswer({
            url: `${apiUrl}${ADMIN_AUTH_BASE_PATH}/get-session`,
            headers,
            timeoutMs
        }),
        readSessionAnswer({ url: `${apiUrl}/api/v1/public/auth/me`, headers, timeoutMs })
    ]);

    if (!session) {
        return UNREADABLE_STATE;
    }

    const user = (
        session.body as {
            user?: {
                id?: string;
                name?: string;
                email?: string;
                image?: string;
                emailVerified?: boolean;
                settings?: unknown;
            };
        } | null
    )?.user;

    if (!session.ok || !user?.id) {
        return UNAUTHENTICATED_STATE;
    }

    if (!me) {
        return UNREADABLE_STATE;
    }

    // Roles + permissions + password-change flag, consumed only here, after the
    // session validated. An answer without them is still a valid (low-privilege)
    // state: the panel-access check refuses it.
    const meData = (me.ok ? me.body : null) as {
        success?: boolean;
        data?: {
            actor?: { roles?: unknown; permissions?: string[] };
            passwordChangeRequired?: boolean;
        };
    } | null;
    const rawRoles = meData?.data?.actor?.roles;

    return {
        userId: user.id,
        isAuthenticated: true,
        roles: Array.isArray(rawRoles)
            ? rawRoles.filter((r): r is string => typeof r === 'string')
            : [],
        permissions: (meData?.success && meData.data?.actor?.permissions) || [],
        passwordChangeRequired: meData?.data?.passwordChangeRequired ?? false,
        displayName: user.name || null,
        email: user.email || null,
        avatar: user.image || null,
        emailVerified: user.emailVerified ?? false,
        languageWeb: extractLanguageWeb(user.settings),
        languageAdmin: extractLanguageAdmin(user.settings)
    };
}

/**
 * Decides which base URL the two session reads go to, and whether the shared
 * `X-Internal-Request` secret may ride along (HOS-1153).
 *
 * This is the whole gate, mirroring `apps/web/src/lib/api/client.ts`: the
 * secret is attached ONLY when an internal API URL is configured, and the
 * request then goes to that internal URL. Without it, the calls go to the
 * public URL exactly as they did before HOS-1153 and carry no secret — so the
 * shared credential never crosses Cloudflare, which terminates TLS and would
 * otherwise see it in the clear (see {@link resolveAuthSession}'s docblock for
 * why a leak is an API-wide problem, not an admin-only one).
 *
 * Kept as a pure exported function so the gate itself is unit-testable without
 * a TanStack Start request context or a live `process.env`.
 *
 * @param params - RO: the raw env values, exactly as read from `process.env`.
 * @returns The base URL to call, and the secret to send (or `undefined`).
 */
export function resolveInternalRequestTarget({
    publicApiUrl,
    internalApiUrl,
    internalRequestSecret
}: {
    readonly publicApiUrl: string;
    readonly internalApiUrl?: string | undefined;
    readonly internalRequestSecret?: string | undefined;
}): { readonly apiUrl: string; readonly internalRequestSecret: string | undefined } {
    if (!internalApiUrl) {
        return { apiUrl: publicApiUrl, internalRequestSecret: undefined };
    }

    return { apiUrl: internalApiUrl, internalRequestSecret: internalRequestSecret || undefined };
}

export const fetchAuthSession = createServerFn({ method: 'GET' }).handler(
    async (): Promise<AuthState> => {
        const request = getRequest();
        if (!request) {
            return UNAUTHENTICATED_STATE;
        }

        const publicApiUrl = process.env.HOSPEDA_API_URL;
        if (!publicApiUrl) {
            throw new Error('HOSPEDA_API_URL environment variable is required');
        }
        const cookieHeader = request.headers.get('cookie') || '';

        // HOS-1153: read straight off `process.env`, like `HOSPEDA_API_URL`
        // above. This handler only ever runs on the server and neither var
        // carries a `VITE_` prefix, so no value reaches the browser bundle.
        const { apiUrl, internalRequestSecret } = resolveInternalRequestTarget({
            publicApiUrl,
            internalApiUrl: process.env.HOSPEDA_INTERNAL_API_URL,
            internalRequestSecret: process.env.HOSPEDA_INTERNAL_REQUEST_SECRET
        });

        return resolveAuthSession({ apiUrl, cookieHeader, internalRequestSecret });
    }
);
