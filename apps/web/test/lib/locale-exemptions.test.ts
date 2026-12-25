/**
 * @file locale-exemptions.test.ts
 * @description Which URLs the account language may move (HOS-3226, 6.6).
 */
import { describe, expect, it } from 'vitest';
import { resolveLegacyRedirectTarget } from '@/lib/legacy-redirects';
import { isAccountLocaleExempt, isLanguageForcedPath, localizePath } from '@/lib/locale-exemptions';
import { SPANISH_ONLY_SEGMENTS } from '@/lib/presentacion/spanish-only';
import { AUTH_SEGMENTS, LANGUAGE_NEUTRAL_PREFIXES } from '@/lib/routes';

describe('locale exemptions', () => {
    it.each([
        ...LANGUAGE_NEUTRAL_PREFIXES.map((prefix) => `${prefix}slug/`),
        ...SPANISH_ONLY_SEGMENTS.flatMap((segment) => [`/es/${segment}/`, `/es/${segment}/x/?a=1`]),
        ...AUTH_SEGMENTS.map((segment) => `/es/${segment}/signin/`),
        '/es/auth/continuar/',
        '/robots.txt',
        '/'
    ])('leaves %s alone', (path) => {
        expect(isAccountLocaleExempt({ path })).toBe(true);
    });

    it.each([
        '/es/',
        '/es',
        '/es/mi-cuenta/',
        '/pt/alojamientos/?q=presentacion',
        '/es/autores/'
    ])('moves %s', (path) => {
        expect(isAccountLocaleExempt({ path })).toBe(false);
    });

    it('never moves to a URL that a permanent redirect sends back (AC-12)', () => {
        for (const segment of SPANISH_ONLY_SEGMENTS) {
            const path = `/es/${segment}/`;
            const backwards = resolveLegacyRedirectTarget({ path: `/en/${segment}/` });
            expect(backwards?.target).toBe(path);
            expect(localizePath({ path, locale: 'en' })).toBe(path);
        }
    });

    it('keeps query and fragment byte for byte', () => {
        const suffix = '?client_id=a%2Bb&sig=x%3D%3D&ba_param=1&ba_param=2#frag/es/';
        expect(localizePath({ path: `/es/auth/consent/${suffix}`, locale: 'pt' })).toBe(
            `/pt/auth/consent/${suffix}`
        );
    });

    it('treats the auth flow as translated, though the account never moves it', () => {
        expect(isLanguageForcedPath({ path: '/es/auth/consent/' })).toBe(false);
    });
});
