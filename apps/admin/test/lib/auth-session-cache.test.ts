// @vitest-environment jsdom
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { adminFetch } from '@/lib/api/admin-fetch';
import { signIn, signOut } from '@/lib/auth-client';
import type { AuthState } from '@/lib/auth-session';
import {
    getCachedAuthSession,
    invalidateAuthSession,
    withAuthSessionChange
} from '@/lib/auth-session-cache';

const { login, logout } = vi.hoisted(() => ({ login: vi.fn(), logout: vi.fn() }));
vi.mock('better-auth/react', () => ({
    createAuthClient: () => ({ signIn: { email: login }, signOut: logout })
}));

const alice: AuthState = {
    userId: 'alice',
    isAuthenticated: true,
    roles: [],
    permissions: ['ACCESS_PANEL_ADMIN'],
    passwordChangeRequired: false,
    displayName: null,
    email: null,
    avatar: null,
    emailVerified: true,
    languageWeb: null
};
const bob = { ...alice, userId: 'bob' };
const guest = { ...alice, userId: null, isAuthenticated: false, permissions: [] };
const EPOCH_KEY = 'hospeda:admin:auth-epoch';
const MARKER_KEY = `${EPOCH_KEY}:changing:other-tab`;
const MARKER_TTL_MS = 300_000;

function deferred<T>() {
    let resolve: (value: T) => void = () => undefined;
    const promise = new Promise<T>((done) => {
        resolve = done;
    });
    return { promise, resolve };
}

beforeEach(() => {
    localStorage.clear();
    invalidateAuthSession();
});
afterEach(() => vi.unstubAllGlobals());

it('coalesces concurrent reads and expires at 60 seconds', async () => {
    const fetch = vi.fn().mockResolvedValueOnce(alice).mockResolvedValue(bob);
    let time = 0;
    const read = () => getCachedAuthSession({ fetch, nowMs: () => time });
    expect(await Promise.all([read(), read()])).toEqual([alice, alice]);
    time = 59_999;
    expect(await read()).toBe(alice);
    expect(fetch).toHaveBeenCalledTimes(1);
    time = 60_000;
    expect(await read()).toBe(bob);
    expect(fetch).toHaveBeenCalledTimes(2);
});

it('does not read, retain, or coalesce session data on the server', async () => {
    await getCachedAuthSession({ fetch: async () => alice });
    vi.stubGlobal('window', undefined);
    const fetch = vi.fn().mockResolvedValueOnce(bob).mockResolvedValue(guest);
    expect(
        await Promise.all([getCachedAuthSession({ fetch }), getCachedAuthSession({ fetch })])
    ).toEqual([bob, guest]);
    expect(fetch).toHaveBeenCalledTimes(2);
    vi.unstubAllGlobals();
    expect(await getCachedAuthSession({ fetch })).toBe(alice);
});

it.each([
    guest,
    { ...guest, isUnreadable: true },
    { ...alice, permissions: [] },
    { ...alice, passwordChangeRequired: true }
])('does not cache an empty, unreadable, incomplete or password-restricted session (%#)', async (session) => {
    const fetch = vi.fn().mockResolvedValueOnce(session).mockResolvedValue(alice);
    expect(await getCachedAuthSession({ fetch })).toBe(session);
    expect(await getCachedAuthSession({ fetch })).toBe(alice);
});

it('retries a rejected read', async () => {
    const fetch = vi.fn().mockRejectedValueOnce(new Error('offline')).mockResolvedValue(alice);
    await expect(getCachedAuthSession({ fetch })).rejects.toThrow('offline');
    expect(await getCachedAuthSession({ fetch })).toBe(alice);
});

it.each([
    [
        'sign-in',
        async () => signIn.email({ email: 'operator@example.test', password: 'unused-test-input' })
    ],
    ['sign-out', async () => signOut()],
    [
        'password change',
        async () =>
            adminFetch({ url: '/api/v1/protected/auth/change-password', init: { method: 'POST' } })
    ],
    ['401', async () => adminFetch({ url: '/api/v1/admin/feature-flags' })]
] as const)('reads again after %s', async (event, change) => {
    vi.stubGlobal(
        'fetch',
        vi.fn().mockResolvedValue(new Response(null, { status: event === '401' ? 401 : 200 }))
    );
    const fetch = vi.fn().mockResolvedValueOnce(alice).mockResolvedValue(bob);
    expect(await getCachedAuthSession({ fetch })).toBe(alice);
    await change();
    expect(await getCachedAuthSession({ fetch })).toBe(bob);
});

it('discards the pre-logout response and coalesces both callers on the fresh read', async () => {
    const old = deferred<AuthState>();
    const fresh = deferred<AuthState>();
    const fetch = vi.fn().mockReturnValueOnce(old.promise).mockReturnValue(fresh.promise);
    const read = () => getCachedAuthSession({ fetch });
    const first = read();
    const second = read();
    const results = Promise.all([first, second]);
    expect(fetch).toHaveBeenCalledTimes(1);

    await signOut();
    old.resolve(alice);
    fresh.resolve(bob);

    expect(await results).toEqual([bob, bob]);
    expect(await read()).toBe(bob);
    expect(fetch).toHaveBeenCalledTimes(2);
});

it('stops after two re-reads when the generation keeps changing', async () => {
    const fetch = vi.fn(async () => {
        if (fetch.mock.calls.length <= 3) invalidateAuthSession();
        return alice;
    });

    await expect(getCachedAuthSession({ fetch })).rejects.toThrow('Admin session changed');
    expect(fetch).toHaveBeenCalledTimes(3);
});

it.each([
    'expired',
    'unreadable',
    'empty',
    'future'
] as const)('removes a marker with an %s timestamp, rotates the epoch, and resumes caching', async (kind) => {
    const time = 1_000_000;
    const timestamps = {
        expired: String(time - MARKER_TTL_MS - 1),
        unreadable: 'not-a-timestamp',
        empty: '',
        future: String(time + 1)
    };
    const fetch = vi.fn().mockResolvedValueOnce(alice).mockResolvedValue(bob);
    const read = () => getCachedAuthSession({ fetch, nowMs: () => time });
    localStorage.setItem(EPOCH_KEY, 'previous-epoch');
    expect(await read()).toBe(alice);
    localStorage.setItem(MARKER_KEY, timestamps[kind]);

    expect(await read()).toBe(bob);
    expect(localStorage.getItem(MARKER_KEY)).toBeNull();
    const epoch = localStorage.getItem(EPOCH_KEY);
    expect(epoch).not.toBeNull();
    expect(epoch).not.toBe('previous-epoch');
    expect(await read()).toBe(bob);
    expect(fetch).toHaveBeenCalledTimes(2);
});

it('keeps a marker at exactly five minutes and bypasses cached sessions', async () => {
    const time = 1_000_000;
    const timestamp = String(time - MARKER_TTL_MS);
    const fetch = vi
        .fn()
        .mockResolvedValueOnce(alice)
        .mockResolvedValueOnce(bob)
        .mockResolvedValue(guest);
    const read = () => getCachedAuthSession({ fetch, nowMs: () => time });
    expect(await read()).toBe(alice);
    localStorage.setItem(MARKER_KEY, timestamp);

    expect(await read()).toBe(bob);
    expect(await read()).toBe(guest);
    expect(localStorage.getItem(MARKER_KEY)).toBe(timestamp);
});

it('discards an in-flight response when its marker expires', async () => {
    let time = 1_000_000;
    localStorage.setItem(MARKER_KEY, String(time - MARKER_TTL_MS));
    const old = deferred<AuthState>();
    const fetch = vi.fn().mockReturnValueOnce(old.promise).mockResolvedValue(bob);
    const read = () => getCachedAuthSession({ fetch, nowMs: () => time });
    const result = read();
    time++;
    old.resolve(alice);

    expect(await result).toBe(bob);
    expect(await read()).toBe(bob);
    expect(localStorage.getItem(MARKER_KEY)).toBeNull();
    expect(fetch).toHaveBeenCalledTimes(2);
});

it('never reuses another tab’s pre-change session after the browser epoch changes', async () => {
    await getCachedAuthSession({ fetch: async () => alice });
    const startedAt = Date.now();
    const changing = deferred<void>();
    const change = withAuthSessionChange({ change: () => changing.promise });
    const marker = Object.keys(localStorage).find((key) =>
        key.startsWith(`${EPOCH_KEY}:changing:`)
    );
    if (!marker) throw new Error('Missing session change marker');
    const timestamp = Number(localStorage.getItem(marker));
    expect(timestamp).toBeGreaterThanOrEqual(startedAt);
    expect(timestamp).toBeLessThanOrEqual(Date.now());
    const fresh = vi.fn().mockResolvedValueOnce(alice).mockResolvedValue(bob);
    // A read during the change can hit the server, but cannot become a cache hit.
    expect(await getCachedAuthSession({ fetch: fresh })).toBe(alice);
    changing.resolve();
    await change;
    expect(await getCachedAuthSession({ fetch: fresh })).toBe(bob);
    expect(fresh).toHaveBeenCalledTimes(2);
    localStorage.setItem(EPOCH_KEY, 'changed-in-another-tab');
    expect(await getCachedAuthSession({ fetch: async () => guest })).toBe(guest);
});
