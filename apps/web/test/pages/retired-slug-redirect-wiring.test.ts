/**
 * @file retired-slug-redirect-wiring.test.ts
 * @description HOS-3080 — each of the six public detail pages hands its WHOLE
 * failed-fetch branch to `respondToMissingDetail`, unconditionally.
 *
 * `.astro` frontmatter cannot render in Vitest, so this is source-based (the
 * established pattern, see `alojamiento-detail-cache.test.ts`). The decision
 * itself (410 stays, 404 asks the resolver, 301 with an absolute Location) is a
 * pure function tested on its own in `test/lib/seo/slug-redirect.test.ts`.
 *
 * What makes this check strict rather than a substring search: the statement
 * must be EXACTLY `if (!result.ok) return respondToMissingDetail({ ... });`
 * with EXACTLY the expected argument lines, it must come after the page's own
 * fetch with nothing reading the result or returning in between. An extra
 * condition (`&& !slug`), an early return, or a changed argument makes the
 * statement unmatchable and the test red.
 */

import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { describe, expect, it } from 'vitest';

const PAGES = [
    ['accommodation', 'alojamientos/[slug].astro', 'slug', 'accommodationsApi.getBySlug'],
    ['event', 'eventos/[slug].astro', 'slug', 'eventsApi.getBySlug'],
    ['post', 'publicaciones/[slug].astro', 'slug', 'postsApi.getBySlug'],
    ['venue', 'comer-y-salir/[slug].astro', 'slug', 'venueApi.getBySlug'],
    ['experience', 'experiencias/[slug].astro', 'slug', 'experiencesApi.getBySlug']
] as const;

/** The whole statement, from `if` to the closing `});`, anchored at line start. */
const STATEMENT = /^if \(!result\.ok\) return respondToMissingDetail\(\{\n([\s\S]*?)\n\}\);$/m;
const CALL_HEAD = 'if (!result.ok) return respondToMissingDetail(';

describe('retired slug redirect wiring (HOS-3080)', () => {
    for (const [entityType, file, slugExpr, fetchCall] of PAGES) {
        describe(file, () => {
            const source = readFileSync(resolve(__dirname, '../../src/pages/[lang]', file), 'utf8');

            it('returns respondToMissingDetail for every failed fetch, with no other condition', () => {
                expect(source.split('respondToMissingDetail(').length - 1, 'one call').toBe(1);

                const match = STATEMENT.exec(source);
                expect(match, 'the statement is exactly `if (!result.ok) return …`').not.toBeNull();

                const args = (match?.[1] ?? '')
                    .split('\n')
                    .map((line) => line.trim().replace(/,$/, ''));
                expect(args).toEqual([
                    'status: result.error.status',
                    `entityType: '${entityType}'`,
                    `slug: ${slugExpr}`,
                    'locale',
                    'locals: Astro.locals',
                    'headers: Astro.response.headers',
                    'search: Astro.url.search'
                ]);
            });

            it('runs after the page fetch, with nothing reading the result or returning in between', () => {
                const fetchAt = source.indexOf(fetchCall);
                const callAt = source.indexOf(CALL_HEAD);
                expect(fetchAt).toBeGreaterThan(-1);
                expect(callAt).toBeGreaterThan(fetchAt);

                const between = source.slice(fetchAt, callAt);
                expect(between).not.toMatch(/result\.(ok|error|data)\b/);
                expect(between).not.toMatch(/\breturn\b/);
            });

            it('leaves no hand-written 404/410 answer for a failed fetch', () => {
                expect(source).not.toContain('result.error.status === 410 ? 410 : 404');
            });
        });
    }

    describe('destination (HOS-3154 hierarchical path → flat)', () => {
        const source = readFileSync(
            resolve(__dirname, '../../src/pages/[lang]/destinos/[...path].astro'),
            'utf8'
        );

        it('still routes its single-segment failed fetch through respondToMissingDetail', () => {
            expect(source.split('respondToMissingDetail(').length - 1, 'one call').toBe(1);
            expect(source).toContain('slug: segments.length === 1 ? segments[0] : undefined');
            expect(source).toContain("entityType: 'destination'");
        });

        it('asks the hierarchical resolver first, with the failed status and all segments', () => {
            const branch = source.slice(
                source.indexOf('if (!result.ok) {'),
                source.indexOf('respondToMissingDetail({')
            );
            expect(branch).toContain('resolveHierarchicalDestinationRedirect({');
            expect(branch).toContain('status: result.error.status');
            expect(branch).toMatch(/\bsegments,/);
            expect(branch).toContain('destinationsApi.getBySlug');
            expect(branch).toContain('if (flatRedirect) return flatRedirect;');
        });

        it('leaves no hand-written 404/410 answer for a failed fetch', () => {
            expect(source).not.toContain('result.error.status === 410 ? 410 : 404');
        });
    });
});
