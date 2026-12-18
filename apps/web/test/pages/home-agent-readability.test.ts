/**
 * @file home-agent-readability.test.ts
 * @description HOS-3146 AC-3 — the home's raw server HTML is readable by an
 * agent that does not run JavaScript: exactly one `<h1>`, headings that never
 * skip a level, and at least 500 characters of text that does not depend on
 * the API (so a degraded render still carries it).
 *
 * Measured on 2026-12-18 from the raw HTML (no hydration): production `/es/`
 * 15,358 text characters, staging `/es/` 19,654, one `<h1>` and no level jump
 * in either.
 *
 * ## How this is anchored, and what it cannot see
 *
 * `.astro` cannot be rendered under Vitest in this repo (`experimental_AstroContainer`
 * fails to transform it; see `PartnerMentionsSection.test.ts`), so this builds
 * the SSR outline from the sources, in the order the page MOUNTS them:
 *
 * 1. Only components mounted UNCONDITIONALLY count: their tag sits at brace
 *    depth 0 of the page template (HTML comments removed). `{cond && <X />}` or
 *    `{false && <X />}` is depth 1 and does not count — so disabling the hero
 *    mount drops the only `<h1>` from the outline and these tests fail.
 * 2. Headings are read in document order: those written directly in the page
 *    template (at any depth), and at each mounted component's tag, that
 *    component's `<hN>` tags plus `<SectionHeader>` (which renders an `<h2>`).
 *    So a second `<h1>` written in the page also fails.
 * 3. Text is the i18n copy each mounted component prints as an element CHILD
 *    (`>{t('key')}`), never an attribute such as `alt`, plus the category tile
 *    copy the page hands to `CategoryTiles`, which prints `{title}` and
 *    `{description}` as children.
 *
 * Blind spots, by construction: a condition INSIDE a component, and headings of
 * components nested inside a section (cards render `<h3>` under their section's
 * `<h2>`, which can only keep the order valid). The live numbers above are the
 * measurement; this is the regression guard.
 */

import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { describe, expect, it } from 'vitest';
import { createTranslations, SUPPORTED_LOCALES } from '@/lib/i18n';

const SRC = resolve(__dirname, '../../src');
const HOME = 'pages/[lang]/index.astro';

function read(path: string): string {
    return readFileSync(resolve(SRC, path), 'utf8');
}

/** The template of an `.astro` file: everything after the frontmatter, comments removed. */
function template(source: string): string {
    const parts = source.split(/^---\s*$/m);
    return (parts.length >= 3 ? parts.slice(2).join('---') : source)
        .replace(/<!--[\s\S]*?-->/g, '')
        .replace(/\{\s*\/\*[\s\S]*?\*\/\s*\}/g, '');
}

/** Component name -> `src`-relative path, for the `.astro` components the home imports. */
function homeImports(): ReadonlyMap<string, string> {
    const imports = read(HOME).matchAll(
        /import\s+(\w+)\s+from\s+["']@\/(components\/[^"']+\.astro)["']/g
    );
    return new Map([...imports].map((match) => [match[1] ?? '', match[2] ?? '']));
}

/** Imported components whose tag sits at brace depth 0 of the page template, in order. */
function unconditionalMounts(): readonly string[] {
    const html = template(read(HOME));
    const imports = homeImports();
    const mounts: string[] = [];
    let depth = 0;
    for (let i = 0; i < html.length; i++) {
        const char = html[i];
        if (char === '{') depth++;
        else if (char === '}') depth--;
        else if (char === '<' && depth === 0) {
            const name = /^<([A-Z]\w*)/.exec(html.slice(i))?.[1];
            if (name !== undefined && imports.has(name)) mounts.push(imports.get(name) ?? '');
        }
    }
    return mounts;
}

/**
 * The page's heading outline, in document order: a heading written directly in
 * the page template counts wherever it sits (a conditional one may render), and
 * an unconditionally mounted component contributes its own headings at its tag.
 */
function pageOutline(): number[] {
    const html = template(read(HOME));
    const imports = homeImports();
    const levels: number[] = [];
    let depth = 0;
    for (let i = 0; i < html.length; i++) {
        const char = html[i];
        if (char === '{') depth++;
        else if (char === '}') depth--;
        else if (char === '<') {
            const rest = html.slice(i);
            const literal = /^<h([1-6])[\s>]/.exec(rest)?.[1];
            if (literal !== undefined) levels.push(Number(literal));
            const name = /^<([A-Z]\w*)/.exec(rest)?.[1];
            if (depth === 0 && name !== undefined && imports.has(name)) {
                levels.push(...headingLevels(imports.get(name) ?? ''));
            }
        }
    }
    return levels;
}

/** Heading levels a component template renders, in order. */
function headingLevels(path: string): number[] {
    const html = template(read(path));
    return [...html.matchAll(/<h([1-6])[\s>]|<SectionHeader[\s/>]/g)].map((match) =>
        match[1] === undefined ? 2 : Number(match[1])
    );
}

/** i18n keys a component prints as an element child (`>{t('key'…)}`). */
function childCopyKeys(path: string): string[] {
    const html = template(read(path));
    return [...html.matchAll(/>\s*\{\s*t\(\s*["']([\w.]+)["']/g)].map((match) => match[1] ?? '');
}

/** The tile copy the page hands to `CategoryTiles`, when it prints it as children. */
function categoryTileKeys(mounts: readonly string[]): string[] {
    const tiles = 'components/CategoryTiles.astro';
    if (!mounts.includes(tiles)) return [];
    const html = template(read(tiles));
    if (!/>\s*\{title\}\s*</.test(html) || !/>\s*\{description\}\s*</.test(html)) return [];
    const page = read(HOME);
    return [
        ...page.matchAll(/t\(\s*"(home\.categoryTiles\.tiles\.\w+\.(?:title|description))"/g)
    ].map((match) => match[1] ?? '');
}

describe('home: readable without JavaScript (HOS-3146 AC-3)', () => {
    it('mounts the hero and the always-present sections unconditionally', () => {
        // Act
        const mounts = unconditionalMounts();

        // Assert
        const bodySections = mounts.filter((path) => !path.startsWith('components/seo/'));
        expect(bodySections[0]).toBe('components/sections/HeroSection.astro');
        expect(mounts).toContain('components/CategoryTiles.astro');
        expect(mounts).toContain('components/sections/AboutUsSection.astro');
    });

    it('renders exactly one <h1>, first, and never skips a heading level', () => {
        // Act: page-level headings and mounted components, in document order.
        const levels = pageOutline();

        // Assert
        expect(levels.length).toBeGreaterThan(5);
        expect(levels[0]).toBe(1);
        expect(levels.filter((level) => level === 1)).toHaveLength(1);
        for (let i = 1; i < levels.length; i++) {
            expect((levels[i] ?? 0) - (levels[i - 1] ?? 0), `heading #${i}`).toBeLessThanOrEqual(1);
        }
    });

    it('never moves that copy into a client-only island', () => {
        for (const path of [HOME, ...unconditionalMounts()]) {
            expect(read(path), path).not.toContain('client:only');
        }
    });

    it.each(
        SUPPORTED_LOCALES
    )('%s: the hero copy and at least 500 characters of text reach the server HTML', (locale) => {
        // Arrange
        const { t } = createTranslations(locale);
        const mounts = unconditionalMounts();
        const keys = [
            ...mounts.flatMap((path) => childCopyKeys(path)),
            ...categoryTileKeys(mounts)
        ];

        // Act
        const text = keys.map((key) => t(key)).join(' ');

        // Assert
        expect(keys).toContain('home.hero.title');
        expect(keys).toContain('home.hero.subtitle');
        expect(text).not.toMatch(/\bhome\.[a-zA-Z]+\.[a-zA-Z]/);
        expect(text.length).toBeGreaterThanOrEqual(500);
    });
});
