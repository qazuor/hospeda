/**
 * HOS-3217: `/estadisticas/` is an UNLISTED page. The assertions read the source
 * because `.astro` cannot be rendered in vitest here; the staging smoke checks
 * the rendered head and headers.
 *
 * - noindex + nofollow, Referrer-Policy no-referrer (header and meta), no Umami.
 * - Session-blind: the frontmatter reads no session, cookie or locals user.
 * - Out of the sitemap and NOT disallowed in robots.txt (a crawler must read the noindex).
 * - Nothing in `src` links to it (no hardcoded path, no nav entry, no sitemap or llms entry).
 */

import { readdirSync, readFileSync, statSync } from 'node:fs';
import { join, relative, resolve } from 'node:path';
import { describe, expect, it } from 'vitest';
import {
    NON_SITEMAP_STATIC_PAGES,
    STATIC_SITEMAP_PAGES
} from '../../src/lib/seo/static-sitemap-pages';
import { SITEMAP_EXCLUDED_PATHS } from '../../src/lib/seo-config';

const SRC = resolve(__dirname, '../../src');
const PAGE = join(SRC, 'pages/[lang]/estadisticas/index.astro');
const page = readFileSync(PAGE, 'utf8');
const frontmatter = page.split('---')[1] ?? '';
const template = page.split('---').slice(2).join('---');

function* walk(dir: string): Generator<string> {
    for (const entry of readdirSync(dir)) {
        const full = join(dir, entry);
        if (statSync(full).isDirectory()) yield* walk(full);
        else if (/\.(astro|tsx?|json|md)$/.test(entry)) yield full;
    }
}

describe('/estadisticas/ page', () => {
    it('is noindex,nofollow and never loads Umami', () => {
        expect(template).toMatch(/<SEOHead[\s\S]*\bnoindex\b[\s\S]*\bnofollow\b/);
        expect(template).toContain('analytics={false}');
    });

    it('sends Referrer-Policy no-referrer as header and meta', () => {
        expect(frontmatter).toContain("'Referrer-Policy', 'no-referrer'");
        expect(template).toContain('name="referrer" content="no-referrer"');
    });

    it('is session-blind', () => {
        const code = frontmatter.replace(/\/\*[\s\S]*?\*\//g, '').replace(/\/\/.*$/gm, '');
        expect(code).not.toMatch(
            /locals\.(user|session)|cookies|Astro\.request\.headers|getSession/
        );
        expect(code).not.toMatch(/await\s+fetch|fetchApi|apiClient/);
    });

    it('is out of the sitemap and not disallowed in robots', () => {
        expect(NON_SITEMAP_STATIC_PAGES['/estadisticas/']).toBe('noindex');
        expect(STATIC_SITEMAP_PAGES.map((p) => p.path)).not.toContain('/estadisticas/');
        expect(SITEMAP_EXCLUDED_PATHS as readonly string[]).not.toContain('/estadisticas/');
    });

    it('is linked from nowhere in the site source', () => {
        const offenders: string[] = [];
        for (const file of walk(SRC)) {
            if (file === PAGE || relative(SRC, file).startsWith('components/stats/')) continue;
            if (relative(SRC, file) === 'lib/seo/static-sitemap-pages.ts') continue;
            // HOS-3225: a path matcher that turns Sentry replay off on this page, not a link.
            if (relative(SRC, file) === 'lib/observability/sentry-privacy.ts') continue;
            if (/\/estadisticas\b/.test(readFileSync(file, 'utf8'))) {
                offenders.push(relative(SRC, file));
            }
        }
        expect(offenders).toEqual([]);
    });
});
