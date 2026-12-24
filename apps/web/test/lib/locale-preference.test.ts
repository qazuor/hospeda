// @vitest-environment jsdom
/**
 * @file locale-preference.test.ts
 * @description The cookie and the account key behind the web language (HOS-3226, 6.5).
 */
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { SUPPORTED_LOCALES } from '@/lib/i18n';
import {
    ACCOUNT_LOCALE_KEY,
    clearAccountLocale,
    isLocaleValue,
    parsePreferredLocaleCookie,
    readAccountLocale,
    readPreferredLocale,
    rememberAccountLocale,
    rememberPreferredLocale,
    storeAccountLocale
} from '@/lib/locale-preference';
import {
    detectBrowserLocale,
    detectVisitorLocale,
    resolveRequestLocale
} from '@/lib/visitor-locale';
import { clearPreferredLocaleCookie, setBrowserLanguages } from '../helpers/visitor-language';

describe('locale preference stores', () => {
    beforeEach(() => {
        localStorage.clear();
        clearPreferredLocaleCookie();
    });
    afterEach(() => vi.restoreAllMocks());

    it('accepts exactly the supported locales', () => {
        for (const locale of SUPPORTED_LOCALES) expect(isLocaleValue(locale)).toBe(true);
        for (const value of ['fr', 'es-AR', '', 'es ', null, undefined, 3]) {
            expect(isLocaleValue(value)).toBe(false);
        }
    });

    it('round-trips a choice through the cookie', () => {
        rememberPreferredLocale({ locale: 'pt' });
        expect(readPreferredLocale()).toBe('pt');
    });

    it('writes a first-party cookie that lasts a year', () => {
        const setter = vi.spyOn(Document.prototype, 'cookie', 'set');
        rememberPreferredLocale({ locale: 'en' });
        const written = setter.mock.calls[0]?.[0] ?? '';
        expect(written).toContain('preferred_locale=en');
        expect(written).toContain('Path=/');
        expect(written).toContain('Max-Age=31536000');
        expect(written).toContain('SameSite=Lax');
        expect(written).not.toContain('Domain');
    });

    it.each([
        ['a=1; preferred_locale=en; b=2', 'en'],
        ['xpreferred_locale=en', null],
        ['preferred_locale=fr', null],
        ['preferred_locale=//evil.example', null],
        ['', null],
        [null, null]
    ])('parses %s as %s', (cookieHeader, expected) => {
        expect(parsePreferredLocaleCookie({ cookieHeader })).toBe(expected);
    });

    it('keeps the cookie when the account language is cleared (AC-13)', () => {
        rememberAccountLocale({ locale: 'en' });
        clearAccountLocale();
        expect(readAccountLocale()).toBeNull();
        expect(readPreferredLocale()).toBe('en');
    });

    it('ignores a corrupt account value', () => {
        localStorage.setItem(ACCOUNT_LOCALE_KEY, '<script>');
        expect(readAccountLocale()).toBeNull();
    });

    it('survives a blocked localStorage', () => {
        vi.spyOn(Storage.prototype, 'getItem').mockImplementation(() => {
            throw new Error('blocked');
        });
        vi.spyOn(Storage.prototype, 'setItem').mockImplementation(() => {
            throw new Error('blocked');
        });
        expect(readAccountLocale()).toBeNull();
        expect(() => storeAccountLocale({ locale: 'en' })).not.toThrow();
    });
});

describe('visitor language', () => {
    beforeEach(clearPreferredLocaleCookie);
    afterEach(() => vi.restoreAllMocks());

    it.each([
        ['cookie wins', 'preferred_locale=en', 'pt-BR,pt;q=0.9', 'en'],
        ['browser when no cookie', null, 'pt-BR,pt;q=0.9', 'pt'],
        ['quality order', null, 'fr;q=0.9,en;q=0.8,pt;q=0.7', 'en'],
        ['unsupported language', null, 'fr-FR,fr;q=0.9', 'es'],
        ['missing header', null, null, 'es'],
        ['corrupt cookie', 'preferred_locale=xx', 'pt', 'pt']
    ])('request: %s', (_name, cookieHeader, acceptLanguage, expected) => {
        expect(resolveRequestLocale({ cookieHeader, acceptLanguage })).toBe(expected);
    });

    it('takes the first supported browser language', () => {
        setBrowserLanguages(['fr-FR', 'pt-BR', 'en']);
        expect(detectBrowserLocale()).toBe('pt');
    });

    it('is null when the browser asks for nothing we have', () => {
        setBrowserLanguages(['fr-FR']);
        expect(detectVisitorLocale()).toBeNull();
    });

    it('puts the switcher choice before the browser', () => {
        setBrowserLanguages(['pt-BR']);
        rememberPreferredLocale({ locale: 'en' });
        expect(detectVisitorLocale()).toBe('en');
    });
});
