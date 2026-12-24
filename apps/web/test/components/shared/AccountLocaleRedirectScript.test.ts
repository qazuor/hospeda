/**
 * @file AccountLocaleRedirectScript.test.ts
 * @description Runs the real inline script of `AccountLocaleRedirectScript.astro`
 * against fake globals (HOS-3226, 6.6, AC-10 and AC-12).
 */
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it, vi } from 'vitest';
import { ACCOUNT_LOCALE_EXEMPT_SEGMENTS, isAccountLocaleExempt } from '@/lib/locale-exemptions';
import { ACCOUNT_LOCALE_KEY } from '@/lib/locale-preference';
import { LANGUAGE_NEUTRAL_PREFIXES } from '@/lib/routes';

const root = join(__dirname, '../../..');
const read = (path: string) => readFileSync(join(root, path), 'utf8');
const source = read('src/components/shared/AccountLocaleRedirectScript.astro');
const body = source.slice(source.lastIndexOf('\n>') + 2, source.lastIndexOf('</script>'));

interface RunInput {
    readonly url: string;
    readonly saved: string | null | Error;
    readonly isRenderedSignedIn?: boolean;
}

/** Executes the script and returns what it navigated to, plus the swap handler. */
function run({ url, saved, isRenderedSignedIn = false }: RunInput) {
    const replace = vi.fn();
    const listeners: Record<string, () => void> = {};
    const state = { hasScript: true };
    const { pathname, search, hash } = new URL(url, 'https://hospeda.test');
    const location = { pathname, search, hash, replace };
    const fakeDocument = {
        currentScript: {
            dataset: {
                exemptSegments: ACCOUNT_LOCALE_EXEMPT_SEGMENTS.join(' '),
                neutralPrefixes: LANGUAGE_NEUTRAL_PREFIXES.join(' ')
            }
        },
        querySelector: () => (state.hasScript ? {} : null),
        documentElement: { getAttribute: () => String(isRenderedSignedIn) },
        addEventListener: (name: string, handler: () => void) => {
            listeners[name] = handler;
        }
    };
    const storage = {
        getItem: (key: string) => {
            if (saved instanceof Error) throw saved;
            return key === ACCOUNT_LOCALE_KEY ? saved : null;
        }
    };
    new Function('window', 'document', 'localStorage', body)({ location }, fakeDocument, storage);
    return { replace, location, listeners, state };
}

describe('AccountLocaleRedirectScript', () => {
    it('moves to the same page in the saved language, query and fragment kept', () => {
        const { replace } = run({ url: '/pt/destinos/colon/?a=1&b=2#mapa', saved: 'es' });
        expect(replace).toHaveBeenCalledExactlyOnceWith('/es/destinos/colon/?a=1&b=2#mapa');
    });

    it.each([
        ['already in that language', '/es/destinos/', 'es'],
        ['a guest', '/pt/destinos/', null],
        ['a corrupt value', '/pt/destinos/', '//evil.example'],
        ['a similar segment', '/estancias/', 'en'],
        ['blocked storage', '/pt/destinos/', new Error('blocked')]
    ])('stays put: %s', (_name, url, saved) => {
        expect(run({ url, saved }).replace).not.toHaveBeenCalled();
    });

    it('yields to the server when it already knew the user, so the two never loop', () => {
        const { replace } = run({
            url: '/en/mi-cuenta/',
            saved: 'es',
            isRenderedSignedIn: true
        });
        expect(replace).not.toHaveBeenCalled();
    });

    it.each(['en', 'pt'])('never moves a %s account off an exempt route (AC-12)', (saved) => {
        for (const url of [
            '/es/presentacion/',
            '/es/presentacion/aliados/',
            '/es/auth/signin/',
            '/qr/x/',
            '/go/x/',
            '/r/x/',
            '/grupo/x/'
        ]) {
            expect(isAccountLocaleExempt({ path: url })).toBe(true);
            expect(run({ url, saved }).replace).not.toHaveBeenCalled();
        }
    });

    it('checks again after a soft navigation', () => {
        const { replace, location, listeners } = run({ url: '/es/', saved: 'es' });
        location.pathname = '/pt/eventos/';
        listeners['astro:after-swap']?.();
        expect(replace).toHaveBeenCalledWith('/es/eventos/');
    });

    it('is static: no expression inside the body, no nonce', () => {
        expect(source).toMatch(/<script\s+is:inline/);
        expect(source).not.toContain('set:html');
        expect(source).not.toMatch(/\snonce=/);
    });

    it('does nothing after a soft navigation into a document without it (error pages)', () => {
        const { replace, location, listeners, state } = run({ url: '/es/', saved: 'es' });
        location.pathname = '/en/mi-cuenta/';
        state.hasScript = false;
        listeners['astro:after-swap']?.();
        expect(replace).not.toHaveBeenCalled();
    });

    it('never runs on an error response, so it cannot bounce against the middleware', () => {
        const layout = read('src/layouts/ErrorLayout.astro');
        expect(layout).toContain('followsAccountLocale = false');
        expect(layout.match(/<AccountLocaleRedirectScript/g)).toHaveLength(1);
        expect(layout).toContain('{followsAccountLocale && <AccountLocaleRedirectScript />}');
        for (const page of ['404', '500']) {
            const pageSource = read(`src/pages/${page}.astro`);
            expect(pageSource).toContain('<ErrorLayout');
            expect(pageSource).not.toContain('followsAccountLocale');
        }
    });

    it.each(['acceso-denegado', 'partners/reclamar'])('still runs on /%s/', (page) => {
        expect(read(`src/pages/[lang]/${page}/index.astro`)).toMatch(
            /<ErrorLayout[^>]*\sfollowsAccountLocale/
        );
    });

    it('leaves a listing preview in the language of its link (HOS-354)', () => {
        const layout = read('src/layouts/BaseLayout.astro');
        for (const tag of [
            'AccountLocaleRedirectScript',
            'LanguageNotice client:idle',
            'AuthedPreferenceSync client:idle'
        ]) {
            expect(layout.split(`<${tag}`)).toHaveLength(2);
            expect(layout).toContain(`{!isListingPreview && <${tag}`);
        }
    });

    it.each([
        'BaseLayout',
        'ErrorLayout',
        'StandaloneLayout'
    ])('%s runs it before any stylesheet or island', (layout) => {
        const html = read(`src/layouts/${layout}.astro`);
        const at = html.indexOf('<AccountLocaleRedirectScript />');
        expect(at).toBeGreaterThan(html.indexOf('<head>'));
        expect(at).toBeLessThan(html.indexOf('<CriticalStyles />'));
    });
});
