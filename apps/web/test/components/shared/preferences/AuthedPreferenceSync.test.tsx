/**
 * @file AuthedPreferenceSync.test.tsx
 * @description Theme sync between the account and the page (HOS-1966, HOS-2117,
 * HOS-3226).
 */

import { render } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { AuthedPreferenceSync } from '../../../../src/components/shared/preferences/AuthedPreferenceSync.client';
import { writeCachedAuthMe } from '../../../../src/lib/auth-cache';
import { THEME_SYNC_MARKER_KEY } from '../../../../src/lib/theme';
import { clearToasts, getToasts } from '../../../../src/store/toast-store';
import { ACTING_AS, buildAuthSnapshot } from '../../../helpers/auth-session';

vi.mock('../../../../src/lib/env', () => ({
    getApiUrl: () => 'https://api.test'
}));

const fetchMock = vi.fn();
const settle = () => new Promise((resolve) => setTimeout(resolve, 20));
const isDark = () => document.documentElement.getAttribute('data-theme') === 'dark';

function dispatch(detail: { kind: 'theme' | 'locale'; value: string }) {
    window.dispatchEvent(new CustomEvent('preferences:change', { detail }));
}

/** `synced: true` (default) models a session that already loaded the saved theme. */
function cacheUser({ userId, synced = true }: { userId: string; synced?: boolean }) {
    if (synced) sessionStorage.setItem(THEME_SYNC_MARKER_KEY, userId);
    writeCachedAuthMe(buildAuthSnapshot({ isAuthenticated: true, id: userId }));
}

const settings = (value: Record<string, unknown>) => Response.json({ data: { settings: value } });
const patches = () => fetchMock.mock.calls.filter(([, init]) => init?.method === 'PATCH');

describe('AuthedPreferenceSync', () => {
    beforeEach(() => {
        clearToasts();
        sessionStorage.clear();
        localStorage.clear();
        document.documentElement.removeAttribute('data-theme');
        document.documentElement.removeAttribute('data-user-authenticated');
        fetchMock.mockReset().mockImplementation(async () => new Response('{}'));
        vi.stubGlobal('fetch', fetchMock);
    });

    afterEach(() => vi.unstubAllGlobals());

    it('renders nothing', () => {
        const { container } = render(<AuthedPreferenceSync />);
        expect(container.firstChild).toBeNull();
    });

    it('does nothing for a confirmed guest', async () => {
        writeCachedAuthMe(buildAuthSnapshot({ isAuthenticated: false }));
        render(<AuthedPreferenceSync />);
        dispatch({ kind: 'theme', value: 'dark' });
        await settle();
        expect(fetchMock).not.toHaveBeenCalled();
    });

    it('saves a theme change', async () => {
        cacheUser({ userId: 'user-123' });
        render(<AuthedPreferenceSync />);
        dispatch({ kind: 'theme', value: 'dark' });
        await vi.waitFor(() => expect(patches()).toHaveLength(1));

        const [url, init] = patches()[0] as [string, RequestInit];
        expect(url).toBe('https://api.test/api/v1/protected/users/user-123');
        expect(JSON.parse(init.body as string)).toEqual({ settings: { themeWeb: 'dark' } });
    });

    it("neither applies nor saves the customer's theme for an operator (HOS-354)", async () => {
        writeCachedAuthMe({
            ...buildAuthSnapshot({ isAuthenticated: true, id: 'customer' }),
            actingAs: ACTING_AS
        });
        fetchMock.mockImplementation(async () => settings({ themeWeb: 'dark' }));
        render(<AuthedPreferenceSync />);
        await settle();
        dispatch({ kind: 'theme', value: 'light' });
        await settle();

        expect(fetchMock).not.toHaveBeenCalled();
        expect(isDark()).toBe(false);
        expect(sessionStorage.getItem(THEME_SYNC_MARKER_KEY)).toBeNull();
        expect(getToasts()).toEqual([]);
    });

    it('leaves a language change to the switcher, which awaits it', async () => {
        cacheUser({ userId: 'user-123' });
        render(<AuthedPreferenceSync />);
        dispatch({ kind: 'locale', value: 'pt' });
        await settle();
        expect(patches()).toHaveLength(0);
    });

    it.each([
        ['the server refuses', async () => new Response('{}', { status: 500 })],
        ['the network fails', async () => Promise.reject(new Error('down'))]
    ])('shows an error in the page language when %s', async (_name, answer) => {
        document.documentElement.setAttribute('data-locale', 'en');
        cacheUser({ userId: 'user-123' });
        fetchMock.mockImplementation(answer);
        render(<AuthedPreferenceSync />);
        dispatch({ kind: 'theme', value: 'dark' });
        await vi.waitFor(() => expect(getToasts()).toHaveLength(1));
        expect(getToasts()[0]).toMatchObject({
            type: 'error',
            message: 'We could not save the theme to your account. Try again.'
        });
        document.documentElement.removeAttribute('data-locale');
    });

    describe('saved theme load', () => {
        it('applies the saved theme on mount', async () => {
            cacheUser({ userId: 'user-123', synced: false });
            fetchMock.mockImplementation(async () => settings({ themeWeb: 'dark' }));
            render(<AuthedPreferenceSync />);
            await vi.waitFor(() => expect(isDark()).toBe(true));
            expect(localStorage.getItem('theme')).toBe('dark');
        });

        it('waits for /auth/me instead of giving up when nothing is cached (HOS-2117)', async () => {
            let release: (value: Response) => void = () => undefined;
            fetchMock.mockImplementation((url: string) =>
                url.endsWith('/auth/me')
                    ? new Promise<Response>((resolve) => {
                          release = resolve;
                      })
                    : Promise.resolve(settings({ themeWeb: 'dark' }))
            );
            render(<AuthedPreferenceSync />);
            await settle();
            expect(isDark()).toBe(false);

            release(
                Response.json({
                    data: { isAuthenticated: true, actor: { id: 'user-123', roles: [] } }
                })
            );
            await vi.waitFor(() => expect(isDark()).toBe(true));
        });

        it('applies another account theme in the same tab (HOS-2117)', async () => {
            sessionStorage.setItem(THEME_SYNC_MARKER_KEY, 'first-user');
            cacheUser({ userId: 'second-user', synced: false });
            fetchMock.mockImplementation(async () => settings({ themeWeb: 'dark' }));
            render(<AuthedPreferenceSync />);
            await vi.waitFor(() => expect(isDark()).toBe(true));
        });

        it('retries on the next page when the saved theme could not be read', async () => {
            cacheUser({ userId: 'user-123', synced: false });
            fetchMock.mockImplementation(async () => new Response('{}', { status: 500 }));
            render(<AuthedPreferenceSync />);
            await settle();
            expect(sessionStorage.getItem(THEME_SYNC_MARKER_KEY)).toBeNull();
        });

        it('a toggle during the load wins over the late saved value', async () => {
            cacheUser({ userId: 'user-123', synced: false });
            let release: (value: Response) => void = () => undefined;
            fetchMock.mockImplementationOnce(
                () =>
                    new Promise<Response>((resolve) => {
                        release = resolve;
                    })
            );
            render(<AuthedPreferenceSync />);
            await vi.waitFor(() => expect(fetchMock).toHaveBeenCalledTimes(1));
            localStorage.setItem('theme', 'light');
            dispatch({ kind: 'theme', value: 'light' });
            release(settings({ themeWeb: 'dark' }));
            await settle();
            expect(localStorage.getItem('theme')).toBe('light');
            expect(isDark()).toBe(false);
        });
    });
});
