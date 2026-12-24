/**
 * @file analytics-permission.guard.test.ts
 * @description Guard: Umami measurement is decided by ONE function, and no
 * server-rendered file knows the tracking mode (HOS-3216 AC-14, AC-16).
 *
 * ## What it checks
 *
 * 1. AC-16: inside `src/lib/analytics/`, only `umami-recorder.ts` (the session
 *    recorder, which always needs consent) and `tracking-mode.ts` (which
 *    implements `isAnalyticsAllowed`) read `getConsent()?.analytics`. Every
 *    other module decides through `isAnalyticsAllowed()`.
 * 2. AC-14: no file in `src/pages` and no `.astro` component or layout names
 *    `tracking-mode`. The pages are cached and session-blind: the mode is read
 *    by the browser, never at render time.
 * 3. The recorder never asks `isAnalyticsAllowed` (it needs consent in `all`).
 *
 * ## What it does NOT see
 *
 * - A consent read assembled indirectly (a helper that wraps `getConsent`).
 * - An endpoint URL built at runtime from fragments.
 * It reads source text, like the other guards.
 */

import { readdirSync, readFileSync, statSync } from 'node:fs';
import { join, relative, resolve } from 'node:path';
import { describe, expect, it } from 'vitest';

const WEB_SRC = resolve(import.meta.dirname, '../../../src');
const ANALYTICS_DIR = join(WEB_SRC, 'lib/analytics');
const ALLOWED_CONSENT_READERS = ['tracking-mode.ts', 'umami-recorder.ts'];

function listFiles({ dir, pattern }: { readonly dir: string; readonly pattern: RegExp }): string[] {
    return readdirSync(dir).flatMap((name) => {
        const full = join(dir, name);
        if (statSync(full).isDirectory()) return listFiles({ dir: full, pattern });
        return pattern.test(name) ? [full] : [];
    });
}

describe('analytics permission guard (HOS-3216)', () => {
    it('AC-16: only the recorder and tracking-mode.ts read getConsent()?.analytics', () => {
        const files = listFiles({ dir: ANALYTICS_DIR, pattern: /\.(ts|tsx)$/ });

        const readers = files
            .filter((file) => /getConsent\(\)\s*\??\.\s*analytics/.test(readFileSync(file, 'utf8')))
            .map((file) => relative(ANALYTICS_DIR, file))
            .sort();

        expect(files.length).toBeGreaterThan(5);
        expect(readers).toEqual(ALLOWED_CONSENT_READERS);
    });

    it('AC-16: the Umami modules decide through isAnalyticsAllowed()', () => {
        for (const name of [
            'umami-loader.ts',
            'umami-pageview.ts',
            'umami-client.ts',
            'umami-identity-gate.ts'
        ]) {
            const source = readFileSync(join(ANALYTICS_DIR, name), 'utf8');
            expect(source, name).toMatch(/isAnalyticsAllowed/);
            expect(source, name).not.toMatch(/getConsent\(\)/);
        }
    });

    it('the recorder never decides through isAnalyticsAllowed (it needs consent in all mode)', () => {
        const source = readFileSync(join(ANALYTICS_DIR, 'umami-recorder.ts'), 'utf8');

        // The header comment may name it; code must not call it or import it.
        const code = source
            .split('\n')
            .filter((line) => !/^\s*(\*|\/\/|\/\*)/.test(line))
            .join('\n');
        expect(code).not.toMatch(/isAnalyticsAllowed|tracking-mode/);
    });

    it('AC-14: no page and no .astro file names tracking-mode', () => {
        const files = [
            ...listFiles({ dir: join(WEB_SRC, 'pages'), pattern: /\.(astro|ts|tsx)$/ }),
            ...listFiles({ dir: WEB_SRC, pattern: /\.astro$/ })
        ];

        const offenders = [
            ...new Set(
                files
                    .filter((file) => /tracking-mode/.test(readFileSync(file, 'utf8')))
                    .map((file) => relative(WEB_SRC, file))
            )
        ];

        expect(files.length).toBeGreaterThan(100);
        expect(offenders).toEqual([]);
    });
});
