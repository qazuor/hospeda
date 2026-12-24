/**
 * HOS-3217 F2: the stats page keeps a personal link out of every place a URL
 * travels. Static checks over the page source plus a run of its head script.
 */
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { runInNewContext } from 'node:vm';
import { describe, expect, it } from 'vitest';
import { ACCESS_HANDOFF_KEY } from '../../src/components/stats/PublicStatsAccessGate.client';

const source = readFileSync(
    resolve(__dirname, '../../src/pages/[lang]/estadisticas/index.astro'),
    'utf8'
);
const script = /<script slot="head" is:inline>([\s\S]*?)<\/script>/.exec(source)?.[1] ?? '';
const TOKEN = 'hst_abcdefghijklmnopqrstuvwxyz0123456789ABCDEFG';

function runHeadScript(location: { pathname: string; search: string; hash: string }) {
    const replaced: string[] = [];
    const window: Record<string, unknown> = {
        location,
        history: {
            state: null,
            replaceState: (_s: unknown, _t: string, url: string) => replaced.push(url)
        }
    };
    runInNewContext(script, { window, URLSearchParams });
    return { window, replaced };
}

describe('estadisticas page head script', () => {
    it('exists, is inline and synchronous, and shares the handoff key with the island', () => {
        expect(script).not.toBe('');
        expect(script).toContain(`window.${ACCESS_HANDOFF_KEY}`);
        expect(script).not.toMatch(/async|defer|sessionStorage|localStorage|fetch\(/);
    });

    it('moves the fragment token into the handoff and removes it from the URL', () => {
        const { window, replaced } = runHeadScript({
            pathname: '/es/estadisticas/',
            search: '?rango=last7d',
            hash: `#acceso=${TOKEN}`
        });

        expect(window[ACCESS_HANDOFF_KEY]).toBe(TOKEN);
        expect(replaced).toEqual(['/es/estadisticas/?rango=last7d']);
    });

    it('keeps other fragment params and does nothing without a token', () => {
        const withOther = runHeadScript({
            pathname: '/es/estadisticas/',
            search: '',
            hash: `#x=1&acceso=${TOKEN}`
        });
        expect(withOther.replaced).toEqual(['/es/estadisticas/#x=1']);

        const none = runHeadScript({ pathname: '/es/estadisticas/', search: '', hash: '' });
        expect(none.replaced).toEqual([]);
        expect(none.window[ACCESS_HANDOFF_KEY]).toBeUndefined();
    });

    it('never reads the token from the query', () => {
        const { window, replaced } = runHeadScript({
            pathname: '/es/estadisticas/',
            search: `?acceso=${TOKEN}`,
            hash: ''
        });
        expect(window[ACCESS_HANDOFF_KEY]).toBeUndefined();
        expect(replaced).toEqual([]);
    });
});

describe('estadisticas page privacy headers', () => {
    it('keeps no-referrer, no analytics and noindex', () => {
        expect(source).toContain("set('Referrer-Policy', 'no-referrer')");
        expect(source).toContain('analytics={false}');
        expect(source).toContain('noindex');
    });
});
