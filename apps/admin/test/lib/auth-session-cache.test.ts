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

it('rejects an in-flight pre-logout read and never overwrites the next identity', async () => {
    const old = deferred<AuthState>();
    const stale = getCachedAuthSession({ fetch: () => old.promise });
    await signOut();
    const fetch = vi.fn().mockResolvedValue(bob);
    expect(await getCachedAuthSession({ fetch })).toBe(bob);
    old.resolve(alice);
    await expect(stale).rejects.toThrow('Admin session changed');
    expect(await getCachedAuthSession({ fetch })).toBe(bob);
    expect(fetch).toHaveBeenCalledTimes(1);
});

it('never reuses another tab’s pre-change session after the browser epoch changes', async () => {
    await getCachedAuthSession({ fetch: async () => alice });
    const changing = deferred<void>();
    const change = withAuthSessionChange({ change: () => changing.promise });
    const fresh = vi.fn().mockResolvedValueOnce(alice).mockResolvedValue(bob);
    // A read during the change can hit the server, but cannot become a cache hit.
    expect(await getCachedAuthSession({ fetch: fresh })).toBe(alice);
    changing.resolve();
    await change;
    expect(await getCachedAuthSession({ fetch: fresh })).toBe(bob);
    expect(fresh).toHaveBeenCalledTimes(2);
    localStorage.setItem('hospeda:admin:auth-epoch', 'changed-in-another-tab');
    expect(await getCachedAuthSession({ fetch: async () => guest })).toBe(guest);
});
