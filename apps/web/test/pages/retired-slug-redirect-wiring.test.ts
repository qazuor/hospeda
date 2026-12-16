/**
 * @file retired-slug-redirect-wiring.test.ts
 * @description HOS-3080 — each of the six public detail pages asks the slug
 * resolver on a 404, before answering it, and only on a 404.
 *
 * `.astro` frontmatter cannot render in Vitest, so this is source-based (the
 * established pattern, see `alojamiento-detail-cache.test.ts`). What the
 * redirect itself answers (status, Location per locale, cache headers) is
 * tested on the real helper in `test/lib/seo/slug-redirect.test.ts`.
 */

import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { describe, expect, it } from 'vitest';

const PAGES = [
    ['accommodation', 'alojamientos/[slug].astro', 'slug'],
    ['destination', 'destinos/[...path].astro', 'segments[0]'],
    ['event', 'eventos/[slug].astro', 'slug'],
    ['post', 'publicaciones/[slug].astro', 'slug'],
    ['venue', 'comer-y-salir/[slug].astro', 'slug'],
    ['experience', 'experiencias/[slug].astro', 'slug']
] as const;

/** The call's whole argument text, anchored on the call (never the import). */
function callOf(source: string, call: string): { readonly start: number; readonly text: string } {
    const start = source.indexOf(`${call}(`);
    expect(start, `${call}( not found`).toBeGreaterThan(-1);
    let depth = 0;
    for (let i = start + call.length; i < source.length; i++) {
        if (source[i] === '(') depth++;
        if (source[i] === ')') {
            depth--;
            if (depth === 0) return { start, text: source.slice(start, i + 1) };
        }
    }
    throw new Error(`unbalanced parentheses after ${call}(`);
}

describe('retired slug redirect wiring (HOS-3080)', () => {
    for (const [entityType, file, slugExpr] of PAGES) {
        describe(file, () => {
            const source = readFileSync(resolve(__dirname, '../../src/pages/[lang]', file), 'utf8');
            const call = callOf(source, 'resolveRetiredSlugRedirect');

            it(`asks the resolver as a ${entityType}, for the requested slug, in the page locale`, () => {
                expect(call.text).toContain(`entityType: '${entityType}'`);
                expect(call.text).toContain(`slug: ${slugExpr}`);
                expect(call.text).toMatch(/\blocale\b/);
                expect(call.text).toContain('headers: Astro.response.headers');
                expect(call.text).toContain('search: Astro.url.search');
            });

            it('asks only when the fetch answered 404, never on a 410', () => {
                const guard = source.lastIndexOf('if (!result.ok &&', call.start);
                expect(guard).toBeGreaterThan(-1);
                const condition = source.slice(guard, source.indexOf('{', guard));
                expect(condition).toContain('result.error.status === 404');
            });

            it('returns the redirect before the 404/410 response', () => {
                const redirectReturn = source.indexOf(
                    'if (retiredSlugRedirect) return retiredSlugRedirect;',
                    call.start
                );
                const notFoundReturn = source.indexOf(
                    'status: result.error.status === 410 ? 410 : 404',
                    call.start
                );
                expect(redirectReturn).toBeGreaterThan(call.start);
                expect(notFoundReturn).toBeGreaterThan(redirectReturn);
            });
        });
    }

    it('redirects a destination only for a single-segment slug, not a hierarchical path', () => {
        const source = readFileSync(
            resolve(__dirname, '../../src/pages/[lang]/destinos/[...path].astro'),
            'utf8'
        );
        expect(source).toContain(
            'if (!result.ok && result.error.status === 404 && segments.length === 1)'
        );
    });
});
