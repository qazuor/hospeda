// @vitest-environment jsdom
/**
 * @file sign-in-preferences.test.ts
 * @description What a sign-in resolves, applies and saves (HOS-3226, 6.2 and 6.4).
 */
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

vi.mock('@/lib/env', () => ({ getApiUrl: () => 'https://api.test' }));
const hardNavigateMock = vi.hoisted(() => vi.fn());
vi.mock('@/lib/hard-navigate', () => ({ hardNavigate: hardNavigateMock }));

import { runAuthContinue } from '@/lib/auth-continue-client';
import {
    clearAccountLocale,
    readAccountLocale,
    readPreferredLocale,
    rememberGuestLocaleChoice,
    rememberPreferredLocale
} from '@/lib/locale-preference';
import { applySessionPreferences, applySignInPreferences } from '@/lib/sign-in-preferences';
import { THEME_SYNC_MARKER_KEY } from '@/lib/theme';
import { actingAsAnswer } from '../helpers/auth-session';
import { clearPreferredLocaleCookie, setBrowserLanguages } from '../helpers/visitor-language';

const fetchMock = vi.fn();

/** Answers the settings GET with `settings` and every PATCH with `patchOk`. */
function mockAccount(settings: Record<string, unknown> | 'unreadable', patchOk = true): void {
    fetchMock.mockImplementation(async (url: string, init?: RequestInit) => {
        if (url.endsWith('/auth/me')) {
            return Response.json({
                data: { isAuthenticated: true, actor: { id: 'u1', roles: [] }, languageWeb: null }
            });
        }
        if (init?.method === 'PATCH') return new Response('{}', { status: patchOk ? 200 : 500 });
        if (settings === 'unreadable') return new Response('{}', { status: 500 });
        return Response.json({ data: { settings } });
    });
}

function savedBodies(): unknown[] {
    return fetchMock.mock.calls
        .filter(([, init]) => init?.method === 'PATCH')
        .map(([, init]) => JSON.parse(init.body as string));
}

const isDark = () => document.documentElement.getAttribute('data-theme') === 'dark';

beforeEach(() => {
    localStorage.clear();
    sessionStorage.clear();
    clearPreferredLocaleCookie();
    document.documentElement.removeAttribute('data-theme');
    fetchMock.mockReset();
    hardNavigateMock.mockReset();
    vi.stubGlobal('fetch', fetchMock);
    setBrowserLanguages(['es-AR']);
});
afterEach(() => {
    vi.restoreAllMocks();
    vi.unstubAllGlobals();
});

describe('applySignInPreferences', () => {
    it('applies saved values over everything the visitor had, and saves nothing', async () => {
        mockAccount({ languageWeb: 'es', themeWeb: 'dark' });
        rememberPreferredLocale({ locale: 'en' });
        localStorage.setItem('theme', 'light');

        const result = await applySignInPreferences({ userId: 'u1', pageLocale: 'pt' });

        expect(result.locale).toBe('es');
        expect(isDark()).toBe(true);
        expect(localStorage.getItem('theme')).toBe('dark');
        expect(readAccountLocale()).toBe('es');
        expect(readPreferredLocale()).toBe('es');
        expect(savedBodies()).toEqual([]);
    });

    it('applies the saved theme again on a second sign-in in the same tab (AC-2, HOS-2117)', async () => {
        mockAccount({ languageWeb: 'es', themeWeb: 'dark' });
        sessionStorage.setItem(THEME_SYNC_MARKER_KEY, 'u1');
        localStorage.setItem('theme', 'light');

        await applySignInPreferences({ userId: 'u1', pageLocale: 'es' });

        expect(isDark()).toBe(true);
    });

    it('replaces the previous account theme with the new account one', async () => {
        mockAccount({ languageWeb: 'es', themeWeb: 'light' });
        sessionStorage.setItem(THEME_SYNC_MARKER_KEY, 'other-user');
        localStorage.setItem('theme', 'dark');
        document.documentElement.setAttribute('data-theme', 'dark');

        await applySignInPreferences({ userId: 'u1', pageLocale: 'es' });

        expect(isDark()).toBe(false);
    });

    it('nothing saved, Portuguese browser: stays in pt and light, both saved (AC-4)', async () => {
        mockAccount({});
        setBrowserLanguages(['pt-BR']);
        const result = await applySignInPreferences({ userId: 'u1', pageLocale: 'pt' });
        expect(result.locale).toBe('pt');
        expect(savedBodies()).toEqual([{ settings: { languageWeb: 'pt', themeWeb: 'light' } }]);
    });

    it('nothing saved, Spanish browser on a pt link: gets es, saved (AC-5)', async () => {
        mockAccount({ themeWeb: 'dark' });
        const result = await applySignInPreferences({ userId: 'u1', pageLocale: 'pt' });
        expect(result.locale).toBe('es');
        expect(savedBodies()).toEqual([{ settings: { languageWeb: 'es' } }]);
    });

    it('does not give one account the language of the previous one', async () => {
        mockAccount({ languageWeb: 'pt', themeWeb: 'light' });
        rememberGuestLocaleChoice({ locale: 'en' });
        await applySignInPreferences({ userId: 'account-a', pageLocale: 'es' });
        clearAccountLocale();
        expect(readPreferredLocale()).toBe('pt');

        fetchMock.mockClear();
        mockAccount({ themeWeb: 'light' });
        const result = await applySignInPreferences({ userId: 'account-b', pageLocale: 'pt' });

        expect(result.locale).toBe('es');
        expect(savedBodies()).toEqual([{ settings: { languageWeb: 'es' } }]);
    });

    it('nothing saved: a language the guest picked beats the browser', async () => {
        mockAccount({ themeWeb: 'light' });
        rememberGuestLocaleChoice({ locale: 'pt' });
        const result = await applySignInPreferences({ userId: 'u1', pageLocale: 'pt' });
        expect(result.locale).toBe('pt');
    });

    it('nothing saved, unsupported browser: keeps the page language', async () => {
        mockAccount({ themeWeb: 'light' });
        setBrowserLanguages(['fr-FR']);
        const result = await applySignInPreferences({ userId: 'u1', pageLocale: 'en' });
        expect(result.locale).toBe('en');
    });

    it('nothing saved: keeps and saves the theme on screen', async () => {
        mockAccount({ languageWeb: 'es' });
        localStorage.setItem('theme', 'system');
        await applySignInPreferences({ userId: 'u1', pageLocale: 'es' });
        expect(savedBodies()).toEqual([{ settings: { themeWeb: 'system' } }]);
    });

    it('a failed save changes nothing for the visitor', async () => {
        mockAccount({}, false);
        const result = await applySignInPreferences({ userId: 'u1', pageLocale: 'pt' });
        expect(result.locale).toBe('es');
        expect(readAccountLocale()).toBe('es');
    });

    it('never saves over settings it could not read', async () => {
        mockAccount('unreadable');
        const result = await applySignInPreferences({
            userId: 'u1',
            pageLocale: 'pt',
            knownLocale: 'en'
        });
        expect(result.locale).toBe('en');
        expect(savedBodies()).toEqual([]);
    });
});

describe('applySessionPreferences', () => {
    it('finds the new session and applies its preferences', async () => {
        mockAccount({ languageWeb: 'en', themeWeb: 'dark' });
        await applySessionPreferences({ pageLocale: 'es' });
        expect(isDark()).toBe(true);
        expect(readAccountLocale()).toBe('en');
    });

    it("does nothing for an operator inside a customer's account (HOS-354)", async () => {
        localStorage.setItem('theme', 'light');
        fetchMock.mockImplementation(async (url: string) =>
            url.endsWith('/auth/me')
                ? actingAsAnswer({ languageWeb: 'pt' })
                : Response.json({ data: { settings: { themeWeb: 'dark' } } })
        );

        await applySessionPreferences({ pageLocale: 'en' });

        expect(fetchMock).toHaveBeenCalledTimes(1);
        expect(isDark()).toBe(false);
        expect(localStorage.getItem('theme')).toBe('light');
        expect(sessionStorage.getItem(THEME_SYNC_MARKER_KEY)).toBeNull();
        expect(readAccountLocale()).toBeNull();
        expect(readPreferredLocale()).toBeNull();
    });

    it('never throws', async () => {
        fetchMock.mockRejectedValue(new Error('down'));
        await expect(applySessionPreferences({ pageLocale: 'es' })).resolves.toBeUndefined();
    });
});

describe('runAuthContinue', () => {
    function page(data: Record<string, string>): HTMLElement {
        const root = document.createElement('div');
        Object.assign(root.dataset, { userId: 'u1', pageLocale: 'pt', external: 'false', ...data });
        return root;
    }
    const origin = window.location.origin;

    it('replaces itself with the destination in the saved language, query and fragment kept (AC-1)', async () => {
        mockAccount({ languageWeb: 'es', themeWeb: 'light' });
        await runAuthContinue({ root: page({ destination: '/pt/destinos/?a=1&b=2#mapa' }) });
        expect(hardNavigateMock).toHaveBeenCalledExactlyOnceWith({
            href: `${origin}/es/destinos/?a=1&b=2#mapa`,
            replace: true
        });
    });

    it('does not rewrite the admin destination', async () => {
        mockAccount({ languageWeb: 'es', themeWeb: 'light' });
        const destination = 'https://admin.hospeda.com.ar/pt/x';
        await runAuthContinue({ root: page({ destination, external: 'true' }) });
        expect(hardNavigateMock).toHaveBeenCalledWith({ href: destination, replace: true });
    });

    it('does not rewrite a Spanish-only destination (AC-12)', async () => {
        mockAccount({ languageWeb: 'en', themeWeb: 'light' });
        await runAuthContinue({ root: page({ destination: '/es/presentacion/' }) });
        expect(hardNavigateMock.mock.calls[0]?.[0].href).toBe(`${origin}/es/presentacion/`);
    });

    it('still enters when the API is down', async () => {
        fetchMock.mockRejectedValue(new Error('down'));
        await runAuthContinue({ root: page({ destination: '/pt/mi-cuenta/' }) });
        expect(hardNavigateMock.mock.calls[0]?.[0].href).toBe(`${origin}/pt/mi-cuenta/`);
    });

    it('runs once per element and ignores other pages', async () => {
        mockAccount({ languageWeb: 'es', themeWeb: 'light' });
        const root = page({ destination: '/es/' });
        await Promise.all([runAuthContinue({ root }), runAuthContinue({ root })]);
        await runAuthContinue({ root: null });
        expect(hardNavigateMock).toHaveBeenCalledTimes(1);
    });
});
