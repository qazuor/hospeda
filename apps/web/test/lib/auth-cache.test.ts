/**
 * @file auth-cache.test.ts
 * @description Unit tests for the shared `/auth/me` cache module extracted
 * from `UserMenu.client.tsx` (HOS-131) so `MobileMenu.client.tsx` can reuse
 * the exact same fetch/cache pattern instead of a second mechanism.
 */

import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import {
    AUTH_ME_CACHE_KEY,
    AUTH_ME_CACHE_TTL_MS,
    type AuthMeSnapshot,
    clearCachedAuthMe,
    fetchAuthMe,
    isConfirmedGuest,
    preferenceOwnerId,
    readCachedAuthMe,
    resolveSession,
    updateCachedAccountLocale,
    writeCachedAuthMe
} from '../../src/lib/auth-cache';
import { readAccountLocale, storeAccountLocale } from '../../src/lib/locale-preference';
import { ACTING_AS, actingAsAnswer } from '../helpers/auth-session';

vi.mock('../../src/lib/env', () => ({
    getApiUrl: () => 'https://api.test'
}));

const SNAPSHOT: AuthMeSnapshot = {
    isAuthenticated: true,
    user: { id: 'u1', name: 'Test User', email: 'test@example.com' },
    permissions: ['accommodation.create'],
    roles: ['USER', 'HOST'],
    cachedAt: Date.now()
};

describe('readCachedAuthMe / writeCachedAuthMe', () => {
    beforeEach(() => {
        sessionStorage.clear();
    });

    afterEach(() => {
        sessionStorage.clear();
    });

    it('returns null when nothing is cached', () => {
        expect(readCachedAuthMe()).toBeNull();
    });

    it('round-trips a snapshot written via writeCachedAuthMe', () => {
        writeCachedAuthMe(SNAPSHOT);
        expect(readCachedAuthMe()).toEqual(SNAPSHOT);
    });

    it('returns null for an expired snapshot (past AUTH_ME_CACHE_TTL_MS)', () => {
        sessionStorage.setItem(
            AUTH_ME_CACHE_KEY,
            JSON.stringify({ ...SNAPSHOT, cachedAt: Date.now() - AUTH_ME_CACHE_TTL_MS - 1 })
        );
        expect(readCachedAuthMe()).toBeNull();
    });

    it('returns null for unparsable JSON', () => {
        sessionStorage.setItem(AUTH_ME_CACHE_KEY, 'not-json');
        expect(readCachedAuthMe()).toBeNull();
    });

    // HOS-296: `sessionStorage` outlives a deploy. A tab that cached a
    // snapshot from the pre-multi-role bundle holds `role: 'HOST'` and NO
    // `roles` array; trusting it would hand every consumer
    // `roles === undefined` and crash the first `roles.includes(...)` gate.
    it('returns null for a pre-HOS-296 snapshot carrying the old `role` scalar', () => {
        sessionStorage.setItem(
            AUTH_ME_CACHE_KEY,
            JSON.stringify({
                isAuthenticated: true,
                user: { id: 'u1', name: 'Test User', email: 'test@example.com' },
                permissions: ['accommodation.create'],
                role: 'HOST',
                cachedAt: Date.now()
            })
        );
        expect(readCachedAuthMe()).toBeNull();
    });

    it('returns null when `permissions` is missing or not an array', () => {
        sessionStorage.setItem(
            AUTH_ME_CACHE_KEY,
            JSON.stringify({ ...SNAPSHOT, permissions: undefined })
        );
        expect(readCachedAuthMe()).toBeNull();
    });
});

describe('fetchAuthMe', () => {
    afterEach(() => {
        vi.restoreAllMocks();
    });

    it('maps an authenticated response to a full snapshot', async () => {
        global.fetch = vi.fn().mockResolvedValue({
            ok: true,
            json: async () => ({
                data: {
                    actor: {
                        id: 'u1',
                        name: 'Test User',
                        email: 'test@example.com',
                        image: 'https://img.test/avatar.png',
                        roles: ['USER', 'HOST'],
                        permissions: ['accommodation.create']
                    },
                    isAuthenticated: true
                }
            })
        }) as unknown as typeof fetch;

        const snapshot = await fetchAuthMe();
        expect(snapshot.isAuthenticated).toBe(true);
        expect(snapshot.user).toEqual({
            id: 'u1',
            name: 'Test User',
            email: 'test@example.com',
            avatarUrl: 'https://img.test/avatar.png'
        });
        expect(snapshot.permissions).toEqual(['accommodation.create']);
        expect(snapshot.roles).toEqual(['USER', 'HOST']);
    });

    it.each([
        [true, true, true],
        [undefined, true, false],
        [true, false, false]
    ])('maps ownsHostTradeListing=%s (authenticated=%s) to %s (HOS-2551)', async (owns, isAuthenticated, expected) => {
        global.fetch = vi.fn().mockResolvedValue({
            ok: true,
            json: async () => ({
                data: {
                    actor: { id: 'u1', roles: ['USER'], permissions: [] },
                    isAuthenticated,
                    ownsHostTradeListing: owns
                }
            })
        }) as unknown as typeof fetch;

        const snapshot = await fetchAuthMe();
        expect(snapshot.ownsHostTradeListing).toBe(expected);
    });

    it.each([
        [true, true, true],
        [undefined, true, false],
        ['yes', true, false],
        [true, false, false]
    ])('maps ownsPartner=%s (authenticated=%s) to %s (HOS-2551)', async (owns, isAuthenticated, expected) => {
        global.fetch = vi.fn().mockResolvedValue({
            ok: true,
            json: async () => ({
                data: {
                    actor: { id: 'u1', roles: ['USER'], permissions: [] },
                    isAuthenticated,
                    ownsPartner: owns
                }
            })
        }) as unknown as typeof fetch;

        const snapshot = await fetchAuthMe();
        expect(snapshot.ownsPartner).toBe(expected);
    });

    it('resolves to a guest snapshot on a non-ok response', async () => {
        global.fetch = vi.fn().mockResolvedValue({ ok: false }) as unknown as typeof fetch;

        const snapshot = await fetchAuthMe();
        expect(snapshot).toMatchObject({
            isAuthenticated: false,
            user: null,
            permissions: [],
            roles: []
        });
    });

    it('resolves to a guest snapshot when isAuthenticated is false', async () => {
        global.fetch = vi.fn().mockResolvedValue({
            ok: true,
            json: async () => ({ data: { actor: null, isAuthenticated: false } })
        }) as unknown as typeof fetch;

        const snapshot = await fetchAuthMe();
        expect(snapshot.isAuthenticated).toBe(false);
        expect(snapshot.user).toBeNull();
    });

    it('uses the explicit apiUrl param over getApiUrl() when provided', async () => {
        const fetchMock = vi.fn().mockResolvedValue({
            ok: true,
            json: async () => ({ data: { actor: null, isAuthenticated: false } })
        });
        global.fetch = fetchMock as unknown as typeof fetch;

        await fetchAuthMe({ apiUrl: 'https://custom.test' });
        expect(fetchMock).toHaveBeenCalledWith(
            'https://custom.test/api/v1/public/auth/me',
            expect.objectContaining({ credentials: 'include' })
        );
    });
});

describe('fetchAuthMe in-flight dedup (HOS-160 lever D)', () => {
    afterEach(() => {
        vi.restoreAllMocks();
    });

    it('collapses two concurrent callers onto a single network request', async () => {
        // Arrange: a fetch that stays pending until resolved, so both callers
        // are genuinely in-flight at once (the cold-load UserMenu + MobileMenu race).
        let resolveFetch: (r: unknown) => void = () => undefined;
        const fetchMock = vi.fn(
            () =>
                new Promise((resolve) => {
                    resolveFetch = resolve;
                })
        );
        global.fetch = fetchMock as unknown as typeof fetch;

        // Act: two callers in the same tick, empty cache.
        const p1 = fetchAuthMe();
        const p2 = fetchAuthMe();

        // Assert: only one request went out while both were pending.
        expect(fetchMock).toHaveBeenCalledTimes(1);

        resolveFetch({
            ok: true,
            json: async () => ({ data: { actor: null, isAuthenticated: false } })
        });
        const [s1, s2] = await Promise.all([p1, p2]);

        expect(fetchMock).toHaveBeenCalledTimes(1);
        expect(s1).toEqual(s2);
    });

    it('re-fetches on a subsequent call once the previous one has settled', async () => {
        const fetchMock = vi.fn().mockResolvedValue({
            ok: true,
            json: async () => ({ data: { actor: null, isAuthenticated: false } })
        });
        global.fetch = fetchMock as unknown as typeof fetch;

        await fetchAuthMe();
        await fetchAuthMe();

        // Dedup only collapses concurrent callers; sequential calls re-fetch
        // (TTL caching is the hook layer's job, not this module's).
        expect(fetchMock).toHaveBeenCalledTimes(2);
    });

    it('resolves to a guest snapshot when the request rejects (transport error)', async () => {
        // A network/DNS/CORS failure must NOT reject — otherwise, with the shared
        // in-flight promise, one rejection would fan out to every concurrent
        // caller. It resolves to guest instead (never-throws contract).
        const fetchMock = vi.fn().mockRejectedValue(new Error('network down'));
        global.fetch = fetchMock as unknown as typeof fetch;

        const [s1, s2] = await Promise.all([fetchAuthMe(), fetchAuthMe()]);

        expect(fetchMock).toHaveBeenCalledTimes(1);
        expect(s1).toMatchObject({ isAuthenticated: false, user: null, roles: [] });
        expect(s2).toEqual(s1);
    });
});

describe('clearCachedAuthMe (HOS-1206)', () => {
    beforeEach(() => {
        sessionStorage.clear();
    });

    it('removes a fresh snapshot so the next reader refetches /auth/me', () => {
        writeCachedAuthMe({
            ...SNAPSHOT,
            isAuthenticated: false,
            user: null,
            cachedAt: Date.now()
        });

        clearCachedAuthMe();

        expect(readCachedAuthMe()).toBeNull();
        expect(sessionStorage.getItem(AUTH_ME_CACHE_KEY)).toBeNull();
    });

    it('does not throw when sessionStorage is unavailable', () => {
        const spy = vi.spyOn(Storage.prototype, 'removeItem').mockImplementation(() => {
            throw new Error('SecurityError');
        });

        expect(() => clearCachedAuthMe()).not.toThrow();
        spy.mockRestore();
    });
});

describe('account language (HOS-3226)', () => {
    const answer = (data: unknown, status = 200) =>
        vi.stubGlobal('fetch', vi.fn().mockResolvedValue(Response.json({ data }, { status })));
    const signedIn = (languageWeb: unknown) => ({
        isAuthenticated: true,
        actor: { id: 'u1', roles: [], permissions: [] },
        languageWeb
    });

    beforeEach(() => {
        sessionStorage.clear();
        localStorage.clear();
        document.documentElement.removeAttribute('data-user-authenticated');
    });
    afterEach(() => vi.unstubAllGlobals());

    it('fills accountLocale from a signed-in answer', async () => {
        answer(signedIn('pt'));
        expect((await fetchAuthMe()).languageWeb).toBe('pt');
        expect(readAccountLocale()).toBe('pt');
    });

    it('keeps the applied language when the account has none saved', async () => {
        storeAccountLocale({ locale: 'en' });
        answer(signedIn(null));
        await fetchAuthMe();
        expect(readAccountLocale()).toBe('en');
    });

    it('removes it on a confirmed signed-out answer', async () => {
        storeAccountLocale({ locale: 'en' });
        answer({ isAuthenticated: false });
        expect((await fetchAuthMe()).failed).toBeUndefined();
        expect(readAccountLocale()).toBeNull();
    });

    it.each([
        ['a 500', () => answer({}, 500)],
        ['an empty body', () => answer(undefined)],
        [
            'a network error',
            () => vi.stubGlobal('fetch', vi.fn().mockRejectedValue(new Error('down')))
        ]
    ])('keeps it on %s', async (_name, arrange) => {
        storeAccountLocale({ locale: 'en' });
        arrange();
        expect((await fetchAuthMe()).failed).toBe(true);
        expect(readAccountLocale()).toBe('en');
    });

    it('does not trust a cached guest on a page rendered for a signed-in user', async () => {
        answer({ isAuthenticated: false });
        writeCachedAuthMe(await fetchAuthMe());
        expect(isConfirmedGuest()).toBe(true);

        document.documentElement.setAttribute('data-user-authenticated', 'true');
        answer(signedIn('es'));
        expect(isConfirmedGuest()).toBe(false);
        expect((await resolveSession()).isAuthenticated).toBe(true);
    });

    it('revalidates a cached guest when another tab stored an account language', async () => {
        answer({ isAuthenticated: false });
        await resolveSession();
        expect(isConfirmedGuest()).toBe(true);

        storeAccountLocale({ locale: 'es' });
        answer(signedIn('es'));
        expect(isConfirmedGuest()).toBe(false);
        expect((await resolveSession()).isAuthenticated).toBe(true);
    });

    it('asks only once when the stored language was the stale one', async () => {
        answer({ isAuthenticated: false });
        await resolveSession();
        storeAccountLocale({ locale: 'es' });
        const fetchMock = vi
            .fn()
            .mockImplementation(async () => Response.json({ data: { isAuthenticated: false } }));
        vi.stubGlobal('fetch', fetchMock);

        await resolveSession();
        await resolveSession();

        expect(fetchMock).toHaveBeenCalledTimes(1);
        expect(readAccountLocale()).toBeNull();
        expect(isConfirmedGuest()).toBe(true);
    });

    it('does not take a cached failure for a signed-out visitor', async () => {
        answer({}, 500);
        writeCachedAuthMe(await fetchAuthMe());
        expect(isConfirmedGuest()).toBe(false);

        answer(signedIn('es'));
        expect((await resolveSession()).isAuthenticated).toBe(true);
    });

    it('does not cache an unconfirmed guest, so the next reader asks again', async () => {
        answer({}, 500);
        await resolveSession();
        expect(readCachedAuthMe()).toBeNull();
    });

    describe("inside a customer's account (HOS-354)", () => {
        it('never takes the language of the customer, and drops the one of the operator', async () => {
            storeAccountLocale({ locale: 'es' });
            vi.stubGlobal(
                'fetch',
                vi.fn().mockResolvedValue(actingAsAnswer({ languageWeb: 'pt' }))
            );

            const session = await resolveSession();

            expect(session.actingAs).toEqual(ACTING_AS);
            expect(session.languageWeb).toBeNull();
            expect(preferenceOwnerId(session)).toBeNull();
            expect(readAccountLocale()).toBeNull();
        });

        it('drops a language another tab stored meanwhile, from the cache too', async () => {
            vi.stubGlobal(
                'fetch',
                vi.fn().mockResolvedValue(actingAsAnswer({ languageWeb: 'pt' }))
            );
            await resolveSession();
            storeAccountLocale({ locale: 'es' });

            await resolveSession();
            updateCachedAccountLocale({ locale: 'en' });

            expect(readAccountLocale()).toBeNull();
            expect(readCachedAuthMe()?.languageWeb).toBeNull();
        });

        it('gives the operator their own language back once they returned', async () => {
            vi.stubGlobal(
                'fetch',
                vi.fn().mockResolvedValue(actingAsAnswer({ languageWeb: 'pt' }))
            );
            await resolveSession();

            clearCachedAuthMe();
            answer(signedIn('es'));

            expect(preferenceOwnerId(await resolveSession())).toBe('u1');
            expect(readAccountLocale()).toBe('es');
        });

        it('reads an ended stay as signed out', async () => {
            storeAccountLocale({ locale: 'es' });
            answer({ isAuthenticated: false, canReturnToOwnAccount: true });

            const session = await resolveSession();

            expect(session.canReturnToOwnAccount).toBe(true);
            expect(preferenceOwnerId(session)).toBeNull();
            expect(readAccountLocale()).toBeNull();
        });
    });
});
