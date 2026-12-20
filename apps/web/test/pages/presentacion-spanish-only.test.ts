/**
 * @file presentacion-spanish-only.test.ts
 * @description HOS-3172: every `/presentacion/*` page declares itself Spanish
 * only to `SEOHead` (no hreflang/x-default, es canonical) and stays
 * `noindex,nofollow`. `.astro` cannot render in Vitest, so this reads the
 * source, like the other `presentacion-*` page tests.
 */

import { readdirSync, readFileSync, statSync } from 'node:fs';
import { join, relative, resolve } from 'node:path';
import { describe, expect, it } from 'vitest';

const PRESENTATION_DIR = resolve(__dirname, '../../src/pages/[lang]/presentacion');

/** Every `.astro` page under the presentation folder, recursively. */
function listPages(dir: string): string[] {
    return readdirSync(dir).flatMap((name) => {
        const full = join(dir, name);
        if (statSync(full).isDirectory()) return listPages(full);
        return name.endsWith('.astro') ? [full] : [];
    });
}

const pages = listPages(PRESENTATION_DIR).map((file) => ({
    name: relative(PRESENTATION_DIR, file),
    src: readFileSync(file, 'utf8')
}));

/** The text of the page's `<SEOHead ... />` element. */
function seoHeadElement(src: string): string {
    const start = src.indexOf('<SEOHead');
    expect(start, '<SEOHead not found').toBeGreaterThan(-1);
    const end = src.indexOf('/>', start);
    return src.slice(start, end + 2);
}

describe('presentacion pages are Spanish only (HOS-3172)', () => {
    it('finds the presentation pages', () => {
        expect(pages.length).toBeGreaterThanOrEqual(7);
    });

    it.each(
        pages.map((p) => [p.name, p.src] as const)
    )('%s passes the Spanish-only locale set to SEOHead', (_name, src) => {
        expect(src).toMatch(
            /import \{ PRESENTATION_TRANSLATED_LOCALES \} from '@\/lib\/presentacion\/spanish-only';/
        );
        expect(seoHeadElement(src)).toMatch(
            /translatedLocales=\{PRESENTATION_TRANSLATED_LOCALES\}/
        );
    });

    it.each(
        pages.map((p) => [p.name, p.src] as const)
    )('%s stays noindex,nofollow', (_name, src) => {
        const head = seoHeadElement(src);
        expect(head).toMatch(/\snoindex\s/);
        expect(head).toMatch(/\snofollow\s/);
    });
});
