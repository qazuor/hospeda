/**
 * @file listing-badge-svgs.test.ts
 * @description HOS-3095: the static «Encontranos en Hospeda» badge images.
 *
 * The SVGs in `public/badge/` are committed artwork, not generated at build
 * time, so this test is what keeps them honest:
 *
 * - one file per theme × size the snippet builder can name, and no other;
 * - each file draws the owner's isotipo with the SAME path data the QR uses
 *   (`apps/api/src/utils/qr-hospeda-isotipo.ts`), so the mark cannot drift;
 * - each file paints with the hex-resolved brand tokens of `@repo/design-tokens`;
 * - each file names itself (`<title>`) and declares the size the snippet promises.
 */
import { readdirSync, readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { emailDarkPalette, emailPalette } from '@repo/design-tokens';
import { describe, expect, it } from 'vitest';
import {
    buildListingBadgeImagePath,
    LISTING_BADGE_SIZE_IDS,
    LISTING_BADGE_SIZES,
    LISTING_BADGE_TEXT,
    LISTING_BADGE_THEMES
} from '@/lib/badge/listing-badge';

const publicRoot = resolve(__dirname, '../../public');
const badgeDir = resolve(publicRoot, 'badge');
const isotipoSource = readFileSync(
    resolve(__dirname, '../../../api/src/utils/qr-hospeda-isotipo.ts'),
    'utf8'
);

/** Every `d="…"` of the isotipo source: the artwork the badge must reuse verbatim. */
const isotipoPaths = [...isotipoSource.matchAll(/ d="([^"]+)"/g)].map((match) => match[1]);

/** Colours each theme must paint with, from the design tokens. */
const THEME_COLOURS = {
    light: [
        emailPalette.surface,
        emailPalette.border,
        emailPalette.mutedText,
        emailPalette.brandStrong
    ],
    dark: [
        emailDarkPalette.surface,
        emailDarkPalette.border,
        emailDarkPalette.mutedText,
        emailDarkPalette.wordmark
    ]
} as const;

const variants = LISTING_BADGE_THEMES.flatMap((theme) =>
    LISTING_BADGE_SIZE_IDS.map((size) => ({ theme, size }))
);

describe('public badge SVGs', () => {
    it('ships exactly one file per theme and size', () => {
        // Arrange
        const expected = variants
            .map((variant) => buildListingBadgeImagePath(variant).replace('/badge/', ''))
            .sort();
        // Act: the PNG exports next to them (HOS-3190) have their own test.
        const actual = readdirSync(badgeDir)
            .filter((file) => file.endsWith('.svg'))
            .sort();
        // Assert
        expect(actual).toEqual(expected);
    });

    it('found the isotipo artwork to compare against', () => {
        expect(isotipoPaths.length).toBeGreaterThanOrEqual(4);
    });

    it.each(variants)('draws the $theme/$size badge from the brand assets', ({ theme, size }) => {
        // Arrange
        const svg = readFileSync(
            resolve(publicRoot, `.${buildListingBadgeImagePath({ theme, size })}`),
            'utf8'
        );
        const { width, height } = LISTING_BADGE_SIZES[size];
        // Assert: size, accessible name and visible text.
        expect(svg).toMatch(new RegExp(`^<svg [^>]*width="${width}" height="${height}"`));
        expect(svg).toContain(`<title id="hospeda-badge-title">${LISTING_BADGE_TEXT}</title>`);
        expect(svg).toContain('>Encontranos en</text>');
        expect(svg).toContain('>Hospeda</text>');
        // Assert: the isotipo, verbatim.
        for (const d of isotipoPaths) {
            expect(svg).toContain(` d="${d}"`);
        }
        // Assert: the theme's token colours, and no script.
        for (const colour of THEME_COLOURS[theme]) {
            expect(svg.toLowerCase()).toContain(`"${colour}"`);
        }
        expect(svg).not.toMatch(/<script|on\w+=/i);
        // Assert: no external reference of any kind (links, remote paint, imports).
        expect(svg).not.toMatch(/\b(?:xlink:)?href\s*=/i);
        const urlRefs = [...svg.matchAll(/url\(\s*([^)]*)\)/gi)].map((m) => (m[1] ?? '').trim());
        for (const ref of urlRefs) {
            expect(ref).toMatch(/^['"]?#[\w-]+['"]?$/);
        }
    });
});
