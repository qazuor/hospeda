/**
 * @file home-agent-readability.test.ts
 * @description HOS-3146 AC-3 — the home's raw server HTML is readable by an
 * agent that does not run JavaScript: exactly one `<h1>`, no heading level
 * skipped by the home's own sections, and at least 500 characters of text that
 * does not depend on the API (so a degraded render still carries it).
 *
 * Measured on 2026-12-18 from the raw HTML (no hydration): production `/es/`
 * 15,358 text characters, staging `/es/` 19,654, one `<h1>` and no level jump
 * in either. This test keeps the structural reasons for those numbers from
 * regressing; it reads the sources because the page cannot render here.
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

/** The `.astro` components the home imports directly, as `src`-relative paths. */
function homeComponents(): readonly string[] {
    const source = read(HOME);
    const imports = [...source.matchAll(/from\s+["']@\/(components\/[^"']+\.astro)["']/g)];
    return [...new Set(imports.map((match) => match[1] ?? ''))];
}

/**
 * Copy the always-rendered sections print server-side from i18n alone: the
 * hero, the "about us" block, the category tiles and the owners' features.
 */
const SSR_COPY_KEYS = [
    ['components/sections/HeroSection.astro', 'home.hero.title'],
    ['components/sections/HeroSection.astro', 'home.hero.subtitle'],
    ['components/sections/AboutUsSection.astro', 'home.about.title'],
    ['components/sections/AboutUsSection.astro', 'home.about.description'],
    [HOME, 'home.categoryTiles.tiles.countryHouses.description'],
    [HOME, 'home.categoryTiles.tiles.hotels.description'],
    [HOME, 'home.categoryTiles.tiles.apartments.description'],
    [HOME, 'home.categoryTiles.tiles.music.description'],
    [HOME, 'home.categoryTiles.tiles.culture.description'],
    [HOME, 'home.categoryTiles.tiles.foodEvents.description']
] as const;

describe('home: readable without JavaScript (HOS-3146 AC-3)', () => {
    it('renders exactly one <h1>, in the hero, and no <h1> in the page itself', () => {
        // Arrange
        const components = homeComponents();

        // Act
        const withH1 = components.filter((path) => /<h1[\s>]/.test(read(path)));

        // Assert
        expect(components.length).toBeGreaterThan(10);
        expect(withH1).toEqual(['components/sections/HeroSection.astro']);
        expect(read(HOME)).not.toMatch(/<h1[\s>]/);
        expect(read('components/sections/HeroSection.astro').match(/<h1[\s>]/g)).toHaveLength(1);
    });

    it('never jumps past <h3> in its own sections (h1 -> h2 sections -> h3 cards)', () => {
        for (const path of homeComponents()) {
            expect(read(path), path).not.toMatch(/<h[4-6][\s>]/);
        }
        expect(read('components/shared/layout/SectionHeader.astro')).toContain(
            '<h2 class="section-header__title">'
        );
    });

    it('prints the always-present copy server-side, not inside a client-only island', () => {
        for (const [path, key] of SSR_COPY_KEYS) {
            expect(read(path), `${path} renders ${key}`).toContain(key);
        }
        for (const path of [HOME, ...homeComponents()]) {
            expect(read(path), path).not.toContain('client:only');
        }
    });

    it.each(SUPPORTED_LOCALES)('%s: that copy alone is at least 500 characters', (locale) => {
        const { t } = createTranslations(locale);

        const text = SSR_COPY_KEYS.map(([, key]) => t(key)).join(' ');

        expect(text).not.toMatch(/home\.[a-zA-Z]+\./);
        expect(text.length).toBeGreaterThanOrEqual(500);
    });
});
