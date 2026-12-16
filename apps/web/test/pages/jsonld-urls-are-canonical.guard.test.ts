/**
 * @file jsonld-urls-are-canonical.guard.test.ts
 * @description HOS-3078 guard. A JSON-LD `url` must be built from the configured
 * public origin through `buildCanonicalUrl`, never from the request:
 * `Astro.url` is `http://localhost:4321` behind the proxy, `Astro.site` ends in
 * a slash (double slash when joined to a pathname), and a bare locale path is
 * relative. `.astro` cannot be rendered in Vitest, so this asserts on source.
 */
import { readdirSync, readFileSync, statSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { describe, expect, it } from 'vitest';

const SRC = resolve(__dirname, '../../src');

function walk(dir: string): string[] {
    return readdirSync(dir).flatMap((entry) => {
        const full = join(dir, entry);
        return statSync(full).isDirectory() ? walk(full) : [full];
    });
}

const PAGE_FILES = [...walk(join(SRC, 'pages')), ...walk(join(SRC, 'layouts'))].filter((f) =>
    f.endsWith('.astro')
);

/** Every `url={...}` prop inside a `<...JsonLd ... />` tag, with its file. */
function jsonLdUrlProps(): ReadonlyArray<{ file: string; expr: string }> {
    return PAGE_FILES.flatMap((file) => {
        const src = readFileSync(file, 'utf8');
        const tags = src.match(/<[A-Za-z]*JsonLd\b[\s\S]*?\/>/g) ?? [];
        return tags.flatMap((tag) => {
            const m = tag.match(/\burl=\{([^\n]*?)\}\s*(?:\n|\/>)/);
            return m?.[1] ? [{ file, expr: m[1] }] : [];
        });
    });
}

describe('JSON-LD urls are canonical (HOS-3078)', () => {
    const props = jsonLdUrlProps();

    it('finds the JSON-LD url props it is supposed to guard', () => {
        expect(props.length).toBeGreaterThan(5);
    });

    it.each(
        props.map((p) => [p.file.replace(SRC, ''), p.expr] as const)
    )('%s: url={%s} is not request-derived or relative', (_file, expr) => {
        if (expr.includes('buildCanonicalUrl(')) {
            return;
        }
        expect(expr).not.toMatch(/Astro\.url/);
        expect(expr).not.toMatch(/Astro\.site/);
        expect(expr).not.toMatch(/^canonicalPath$/);
    });

    it.each([
        'alojamientos/[slug].astro',
        'experiencias/[slug].astro',
        'comer-y-salir/[slug].astro',
        'destinos/[...path].astro'
    ])('%s builds its JSON-LD url with buildCanonicalUrl', (page) => {
        const src = readFileSync(join(SRC, 'pages/[lang]', page), 'utf8');
        expect(src).toContain('buildCanonicalUrl');
    });

    it('the 404 feedback link does not carry the request URL (localhost behind the proxy)', () => {
        const src = readFileSync(join(SRC, 'pages/404.astro'), 'utf8');
        expect(src).not.toMatch(/url:\s*Astro\.url\.href/);
    });
});
