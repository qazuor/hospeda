/**
 * @file auth-cache.ts
 * @description Shared client-side `/auth/me` cache: constants, types, and
 * the read/write/fetch functions. `UserMenu.client.tsx` was the original
 * producer (populating the cache after first hydration); the rest of the
 * client islands (`MobileMenu.client.tsx`, `NewsletterForm.client.tsx`,
 * `AuthedPreferenceSync.client.tsx`, `auth-client.ts`) consume it to
 * short-circuit `/auth/me` fetches.
 *
 * Centralising the cache key, TTL, and fetch/parse logic in a single module
 * prevents the silent drift that happens when they're duplicated across
 * files: a rename or response-shape change in one place would otherwise
 * leave the others reading a stale/incompatible snapshot.
 *
 * Invalidated by `refreshBetterAuthSession()` after operations that mutate
 * the underlying user record (e.g. profile completion).
 */

import { getApiUrl } from '@/lib/env';
import type { SupportedLocale } from '@/lib/i18n';
import { AUTH_CLEARED_EVENT } from './auth-cleared-event';
import {
    clearAccountLocale,
    isLocaleValue,
    readAccountLocale,
    storeAccountLocale
} from './locale-preference';

/**
 * sessionStorage key under which the `/auth/me` snapshot is cached.
 *
 * Producers write `{ isAuthenticated, user, permissions, roles, cachedAt }`
 * as JSON via `writeCachedAuthMe`. Consumers read and TTL-check via
 * `readCachedAuthMe` (or, for the minimal user-id-only case, their own
 * narrow parse — see `AuthedPreferenceSync.client.tsx`).
 */
export const AUTH_ME_CACHE_KEY = 'authMeSnapshot' as const;

/** Cache TTL — see `readCachedAuthMe` for the expiry check. */
export const AUTH_ME_CACHE_TTL_MS = 60 * 1000;

/** Minimal user shape carried in the `/auth/me` snapshot. */
export interface AuthMeUser {
    readonly id: string;
    readonly name: string;
    readonly email: string;
    readonly avatarUrl?: string;
}

/** Full `/auth/me` snapshot cached in `sessionStorage`. */
export interface AuthMeSnapshot {
    readonly isAuthenticated: boolean;
    readonly user: AuthMeUser | null;
    readonly permissions: ReadonlyArray<string>;
    /**
     * Every role the actor holds (e.g. `['USER', 'HOST', 'VENUE_OWNER']`).
     * Empty for guests. HOS-296 replaced the former `role` scalar: an account
     * can wear several hats and there is no derived "primary role", so
     * consumers must ask `roles.includes(X)`.
     */
    readonly roles: ReadonlyArray<string>;
    /**
     * Whether the account owns a host-trade directory listing (provider,
     * H-158), from the top-level `ownsHostTradeListing` of `/auth/me`. Optional
     * so a snapshot written by an older bundle still reads (as `false`).
     * HOS-2551: gates the «Administrar ficha de proveedor» menu shortcut.
     */
    readonly ownsHostTradeListing?: boolean;
    /**
     * Whether the account owns a live (not revoked) partner listing, from the
     * top-level `ownsPartner` of `/auth/me` (HOS-2551). Optional for the same
     * reason as `ownsHostTradeListing`. Gates «Administrar ficha de aliado».
     */
    readonly ownsPartner?: boolean;
    /**
     * Language saved on the account, or `null` when none was chosen (HOS-3226).
     * Optional so a snapshot written by an older bundle still reads.
     */
    readonly languageWeb?: SupportedLocale | null;
    /**
     * `true` when `/auth/me` actually answered (HOS-3226). A failed request
     * also yields a guest snapshot, without this flag: that guest is unknown,
     * not signed out, and must never clear account state.
     */
    readonly isConfirmed?: boolean;
    readonly cachedAt: number;
}

/**
 * Reads the cached `/auth/me` snapshot from `sessionStorage`, if present,
 * still within `AUTH_ME_CACHE_TTL_MS`, AND shaped like the current schema.
 *
 * **Why the shape check.** `sessionStorage` outlives a deploy: a tab opened
 * before HOS-296 holds a snapshot with the old `role: string | null` scalar
 * and NO `roles` array. Trusting it blind would hand consumers
 * `roles === undefined` and blow up the first `roles.includes(...)` gate.
 * A snapshot that fails the check is treated exactly like a cache miss, so
 * the caller refetches `/auth/me` and rewrites it in the current shape.
 *
 * @returns The cached snapshot, or `null` if absent, expired, unparsable, or
 *   written by an incompatible (older) bundle.
 */
export function readCachedAuthMe(): AuthMeSnapshot | null {
    try {
        const raw = sessionStorage.getItem(AUTH_ME_CACHE_KEY);
        if (!raw) return null;
        const parsed = JSON.parse(raw) as AuthMeSnapshot;
        if (typeof parsed?.cachedAt !== 'number') return null;
        if (Date.now() - parsed.cachedAt > AUTH_ME_CACHE_TTL_MS) return null;
        if (!Array.isArray(parsed.roles) || !Array.isArray(parsed.permissions)) return null;
        return parsed;
    } catch {
        return null;
    }
}

/**
 * Writes a `/auth/me` snapshot to `sessionStorage`. Silently no-ops on
 * quota-exceeded or unavailable storage.
 *
 * @param snapshot - The snapshot to persist.
 */
export function writeCachedAuthMe(snapshot: AuthMeSnapshot): void {
    try {
        sessionStorage.setItem(AUTH_ME_CACHE_KEY, JSON.stringify(snapshot));
    } catch {
        // Quota exceeded or unavailable — ignore.
    }
}

/**
 * Drops the cached `/auth/me` snapshot so the next reader refetches it.
 * Silently no-ops when `sessionStorage` is unavailable.
 *
 * **Call it on every auth-state transition, BEFORE navigating away** (HOS-1206).
 * The snapshot is not keyed to the session cookie, so a guest snapshot written
 * on the page the visitor signed in from stays "fresh" for
 * `AUTH_ME_CACHE_TTL_MS` after they sign in. The page they return to is
 * session-blind (edge-cached HTML, `initialUser === null`), so `UserMenu` and
 * the favorites store both find a fresh guest snapshot that agrees with the
 * SSR hint, trust it, never fetch, and paint the signed-in visitor as
 * anonymous — with nothing that re-checks later.
 */
export function clearCachedAuthMe(): void {
    try {
        sessionStorage.removeItem(AUTH_ME_CACHE_KEY);
    } catch {
        // sessionStorage may throw in private mode or be unavailable — ignore.
    }
    // HOS-2709: islands holding per-viewer data (the listing WhatsApp number) drop it
    // the moment the session changes, without waiting for the navigation.
    if (typeof window !== 'undefined') window.dispatchEvent(new Event(AUTH_CLEARED_EVENT));
}

/** Raw response shape of `GET /api/v1/public/auth/me`. */
interface AuthMeResponseBody {
    readonly data?: {
        readonly actor?: {
            readonly id?: string;
            readonly name?: string;
            readonly email?: string;
            readonly image?: string;
            /**
             * HOS-296: the actor's role SET. Replaces the former `role`
             * scalar, which no longer exists in the payload — reading it would
             * be silently `undefined` with no compile error (spec §7.2).
             */
            readonly roles?: ReadonlyArray<string>;
            readonly permissions?: ReadonlyArray<string>;
        };
        readonly isAuthenticated?: boolean;
        /** H-158: top-level, computed for authenticated callers only. */
        readonly ownsHostTradeListing?: boolean;
        /** HOS-2551: top-level, computed for authenticated callers only. */
        readonly ownsPartner?: boolean;
        /** HOS-3226: top-level; `null` when the account never chose one. */
        readonly languageWeb?: string | null;
    };
}

/** Input for `fetchAuthMe`. */
export interface FetchAuthMeParams {
    /** Base API URL (from `getApiUrl()`). */
    readonly apiUrl?: string;
}

/**
 * Shared in-flight `/auth/me` request, if one is currently pending.
 *
 * `UserMenu.client.tsx` and `MobileMenu.client.tsx` both hydrate `client:load`
 * and each runs its own mount effect, so on a cold page load (empty
 * `sessionStorage` cache) they would fire two identical `GET /auth/me`
 * requests in parallel. The post-write cache (`writeCachedAuthMe`) can't
 * dedup them because it only populates after a response resolves. Sharing a
 * single in-flight promise collapses concurrent callers onto one request; it
 * is cleared once settled so a later cold call (after the cache TTL lapses)
 * fetches fresh. (HOS-160 lever D.)
 */
let inFlightAuthMe: Promise<AuthMeSnapshot> | null = null;

/**
 * TEST-ONLY: clears the shared in-flight promise. Vitest reuses the module
 * across tests, so a test that renders an island with a deliberately-pending
 * `/auth/me` fetch would otherwise leave `inFlightAuthMe` set, making every
 * following test reuse that stale promise (and never call `fetch`). The global
 * `afterEach` in `test/setup.ts` calls this to isolate tests. No-op cost in prod.
 */
export function resetInFlightAuthMe(): void {
    inFlightAuthMe = null;
}

/**
 * Fetches the current session from `GET /api/v1/public/auth/me` and maps it
 * to an `AuthMeSnapshot`. Never throws — a non-`ok` response resolves to a
 * guest snapshot so callers can treat network/auth failures uniformly.
 *
 * Concurrent callers share a single in-flight request (see `inFlightAuthMe`),
 * so two islands hydrating in the same tick issue only one network request.
 *
 * @param params - `{ apiUrl }` (RO-RO). Defaults to `getApiUrl()` when omitted.
 * @returns The resolved `AuthMeSnapshot` (not yet cached — call `writeCachedAuthMe` to persist it).
 */
export async function fetchAuthMe(params: FetchAuthMeParams = {}): Promise<AuthMeSnapshot> {
    if (inFlightAuthMe) return inFlightAuthMe;

    const request = performAuthMeFetch(params);
    inFlightAuthMe = request;
    try {
        return await request;
    } finally {
        // Only clear if still ours — guards against a later request's slot
        // being wiped by this one's late settlement.
        if (inFlightAuthMe === request) inFlightAuthMe = null;
    }
}

/** Guest (unauthenticated) snapshot — the uniform result for any non-ok or failed request. */
function guestAuthMeSnapshot(): AuthMeSnapshot {
    return {
        isAuthenticated: false,
        user: null,
        permissions: [],
        roles: [],
        cachedAt: Date.now()
    };
}

/**
 * Performs the actual `/auth/me` request and mapping. Kept separate from
 * `fetchAuthMe` so the in-flight dedup wrapper stays thin. Never rejects — a
 * transport failure (network/DNS/CORS) or malformed JSON resolves to a guest
 * snapshot, so the shared in-flight promise never fans a rejection out to every
 * concurrent awaiter.
 */
async function performAuthMeFetch({ apiUrl }: FetchAuthMeParams): Promise<AuthMeSnapshot> {
    const resolvedApiUrl = apiUrl ?? getApiUrl();
    try {
        const response = await fetch(`${resolvedApiUrl}/api/v1/public/auth/me`, {
            credentials: 'include'
        });
        if (!response.ok) {
            return guestAuthMeSnapshot();
        }
        const json = (await response.json()) as AuthMeResponseBody;

        const actor = json.data?.actor;
        const isAuthenticated = json.data?.isAuthenticated === true;
        const isConfirmed = typeof json.data?.isAuthenticated === 'boolean';
        const languageWeb = isLocaleValue(json.data?.languageWeb) ? json.data.languageWeb : null;

        // HOS-3226: `accountLocale` follows every confirmed answer. A signed-in
        // account with nothing saved keeps what the sign-in already applied.
        if (isConfirmed && !isAuthenticated) clearAccountLocale();
        if (isAuthenticated && languageWeb) storeAccountLocale({ locale: languageWeb });

        return {
            isAuthenticated,
            user:
                isAuthenticated && actor?.id
                    ? {
                          id: actor.id,
                          name: actor.name ?? '',
                          email: actor.email ?? '',
                          // Map actor.image → avatarUrl so the navbar avatar
                          // stays in sync after the post-mount /auth/me refresh
                          // (otherwise OAuth users would flicker from the
                          // SSR-provided picture back to initials after ~1s,
                          // mirroring the name flicker fixed in PR #1111).
                          avatarUrl:
                              typeof actor.image === 'string' && actor.image.length > 0
                                  ? actor.image
                                  : undefined
                      }
                    : null,
            permissions: actor?.permissions ?? [],
            roles: isAuthenticated && Array.isArray(actor?.roles) ? actor.roles : [],
            ownsHostTradeListing: isAuthenticated && json.data?.ownsHostTradeListing === true,
            ownsPartner: isAuthenticated && json.data?.ownsPartner === true,
            languageWeb: isAuthenticated ? languageWeb : null,
            isConfirmed,
            cachedAt: Date.now()
        };
    } catch {
        // Network/DNS/CORS failure or malformed JSON — treat as guest.
        return guestAuthMeSnapshot();
    }
}

/**
 * Whether a cached snapshot proves the visitor is signed out. It must come from
 * a real `/auth/me` answer, and nothing newer may say otherwise:
 *
 * - the server rendered this page for a signed-in user (HOS-1206, HOS-2117);
 * - an account language is stored. The snapshot is per tab and that key is
 *   shared, so another tab signed in meanwhile (HOS-3226). Asking `/auth/me`
 *   settles it: a confirmed guest answer removes the key.
 */
function isTrustedGuest(snapshot: AuthMeSnapshot | null): boolean {
    return (
        snapshot !== null &&
        !snapshot.isAuthenticated &&
        snapshot.isConfirmed === true &&
        document.documentElement.getAttribute('data-user-authenticated') !== 'true' &&
        readAccountLocale() === null
    );
}

/**
 * Waits until the visitor's session is actually known, cache first. A cached
 * guest is revalidated unless {@link isTrustedGuest} accepts it.
 *
 * @returns The snapshot. Check `isAuthenticated` for a session and
 *   `isConfirmed` to tell a signed-out visitor from an unanswered request.
 */
export async function resolveSession(): Promise<AuthMeSnapshot> {
    const cached = readCachedAuthMe();
    if (cached?.isAuthenticated && cached.user) {
        if (cached.languageWeb && readAccountLocale() === null) {
            storeAccountLocale({ locale: cached.languageWeb });
        }
        return cached;
    }
    if (cached && isTrustedGuest(cached)) return cached;

    const snapshot = await fetchAuthMe();
    if (snapshot.isAuthenticated || snapshot.isConfirmed) writeCachedAuthMe(snapshot);
    return snapshot;
}

/**
 * Whether the visitor is already known to be signed out, without waiting.
 *
 * @returns `true` only for a fresh, confirmed guest answer.
 */
export function isConfirmedGuest(): boolean {
    return isTrustedGuest(readCachedAuthMe());
}

/**
 * Updates the saved language inside a cached signed-in snapshot, so the next
 * page does not read back the language the user just replaced.
 *
 * @param params.locale - The language now saved on the account.
 */
export function updateCachedAccountLocale({ locale }: { readonly locale: SupportedLocale }): void {
    const cached = readCachedAuthMe();
    if (cached?.isAuthenticated) writeCachedAuthMe({ ...cached, languageWeb: locale });
}
