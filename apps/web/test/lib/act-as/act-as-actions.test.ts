// @vitest-environment jsdom
/**
 * @file act-as-actions.test.ts
 * @description What the browser keeps of the language and theme when an operator
 * enters and leaves a customer's account (HOS-354, HOS-3226).
 */
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

const api = vi.hoisted(() => ({ enter: vi.fn(), exit: vi.fn() }));
vi.mock('@/lib/api/endpoints-account-access', () => ({ accountAccessApi: api }));
vi.mock('@/lib/analytics/umami-client', () => ({ resetUser: vi.fn() }));

import { enterAccount, leaveAccount } from '@/lib/act-as/act-as-actions';
import {
    readAccountLocale,
    readPreferredLocale,
    rememberAccountLocale
} from '@/lib/locale-preference';
import { markThemeSynced, THEME_SYNC_MARKER_KEY } from '@/lib/theme';
import { clearPreferredLocaleCookie } from '../../helpers/visitor-language';

const assign = vi.fn();
const enter = () =>
    enterAccount({ input: { email: 'ana@example.com', reason: 'support' } as never, locale: 'en' });

beforeEach(() => {
    localStorage.clear();
    sessionStorage.clear();
    clearPreferredLocaleCookie();
    vi.clearAllMocks();
    vi.stubGlobal('location', { ...window.location, protocol: 'http:', assign });
    rememberAccountLocale({ locale: 'en' });
    markThemeSynced({ userId: 'operator' });
});
afterEach(() => vi.unstubAllGlobals());

describe('changing account', () => {
    it.each([
        ['entering', enter, '/en/mi-cuenta/'],
        ['leaving', () => leaveAccount({ locale: 'en' }), '/en/mi-cuenta/cuentas/']
    ])('%s drops the account language and the theme marker, never a sign-in step', async (_name, run, path) => {
        api.enter.mockResolvedValue({ ok: true, data: {} });
        api.exit.mockResolvedValue({ ok: true, data: { restored: true } });

        await run();

        expect(readAccountLocale()).toBeNull();
        expect(sessionStorage.getItem(THEME_SYNC_MARKER_KEY)).toBeNull();
        expect(readPreferredLocale()).toBe('en');
        expect(assign).toHaveBeenCalledExactlyOnceWith(path);
    });

    it('keeps everything when the server refused to enter', async () => {
        api.enter.mockResolvedValue({ ok: false, error: { status: 404, message: 'x' } });
        await enter();
        expect(readAccountLocale()).toBe('en');
        expect(assign).not.toHaveBeenCalled();
    });

    it('asks to sign in when the own session is gone', async () => {
        api.exit.mockResolvedValue({ ok: true, data: { restored: false } });
        await leaveAccount({ locale: 'en' });
        expect(assign).toHaveBeenCalledExactlyOnceWith('/en/auth/signin/');
    });
});
