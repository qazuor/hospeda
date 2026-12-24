/**
 * @file auth-continue.test.ts
 * @description Destination validation of the shared sign-in step (HOS-3226, AC-17).
 */
import { describe, expect, it } from 'vitest';
import { buildAuthContinuePath, resolveSignInDestination } from '@/lib/auth-continue';

const base = {
    rawReturn: '',
    rawCallbackUrl: '',
    locale: 'pt',
    siteUrl: 'https://hospeda.com.ar',
    adminUrl: 'https://admin.hospeda.com.ar',
    isProduction: true
} as const;

const HOME = { kind: 'internal', path: '/pt/mi-cuenta/' };

describe('resolveSignInDestination', () => {
    it.each([
        '//evil.example',
        '///evil.example',
        '/\\evil.example',
        '\\\\evil.example',
        'https://evil.example/',
        'https:evil.example',
        'javascript:alert(1)',
        ' javascript:alert(1)',
        'data:text/html,x',
        '/\t/evil.example',
        '/\n/evil.example',
        '%2F%2Fevil.example',
        'evil.example',
        ''
    ])('sends returnUrl %j to the account home', (rawReturn) => {
        expect(resolveSignInDestination({ ...base, rawReturn })).toEqual(HOME);
    });

    it.each([
        'https://evil.example/',
        'https://hospeda.com.ar.evil.example/',
        'https://hospeda.com.ar@evil.example/',
        '//evil.example',
        'javascript:alert(1)//hospeda.com.ar',
        'https://evilhospeda.com.ar/',
        'not a url'
    ])('rejects callbackUrl %j', (rawCallbackUrl) => {
        expect(resolveSignInDestination({ ...base, rawCallbackUrl })).toEqual(HOME);
    });

    it('keeps an allowlisted admin destination external and untouched', () => {
        const url = 'https://admin.hospeda.com.ar/es/x?a=1#b';
        expect(resolveSignInDestination({ ...base, rawCallbackUrl: url })).toEqual({
            kind: 'external',
            url
        });
    });

    it('turns a callbackUrl on this site into an internal path', () => {
        expect(
            resolveSignInDestination({
                ...base,
                rawCallbackUrl: 'https://hospeda.com.ar/es/destinos/?a=1#b'
            })
        ).toEqual({ kind: 'internal', path: '/es/destinos/?a=1#b' });
    });

    it('does not let a same-site callbackUrl smuggle a protocol-relative path', () => {
        expect(
            resolveSignInDestination({
                ...base,
                rawCallbackUrl: 'https://hospeda.com.ar//evil.example/'
            })
        ).toEqual(HOME);
    });
});

describe('buildAuthContinuePath', () => {
    it('survives the round trip with a nested query and fragment', () => {
        const path = '/es/auth/consent/?client_id=a%2Bb&sig=x%3D%3D&ba_param=1&ba_param=2#f';
        const built = buildAuthContinuePath({
            locale: 'es',
            destination: { kind: 'internal', path }
        });
        const url = new URL(built, 'https://hospeda.com.ar');
        expect(url.pathname).toBe('/es/auth/continuar/');
        expect(url.searchParams.get('returnUrl')).toBe(path);
    });
});
