/**
 * @file listing-header-badge-contract.source.test.ts
 * @description Owner smoke (HOS-2520 items 2, 14 and 15): every listing detail header
 * (accommodation, venue, experience) sizes its badges from ONE shared contract, and the
 * venue/experience rows wrap instead of scrolling sideways.
 */
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { describe, expect, it } from 'vitest';

const read = (relative: string): string =>
    readFileSync(resolve(__dirname, '../../../src', relative), 'utf8');

const CSS = read('styles/components.css');
// HOS-2579: the three vertical headers became one `ListingHeader`, whose badge
// row lives in `ListingHeaderBadges.astro`. One row, so one source to check.
const HEADERS = {
    shared: read('components/listing/header/ListingHeaderBadges.astro')
} as const;

describe('shared listing header badge contract (components.css)', () => {
    it('type, featured and info badges take the shared geometry (HOS-2962), not a header size', () => {
        expect(CSS).not.toContain('--listing-badge-height');
        // No consumer may keep reading the removed token (it falls back silently).
        for (const file of [
            'components/listing/header/ListingHeaderBadges.astro',
            'components/listing/header/ListingOpenNowSlot.astro',
            'components/listing/header/ListingHeader.astro'
        ]) {
            expect(read(file)).not.toMatch(/--listing-badge-(?:height|font-size|padding-inline)/);
        }
        expect(CSS).not.toMatch(/\.listing-header-badge\.listing-header-badge/);
    });

    it('«Nuevo» is the single exception, sized by its own tokens', () => {
        expect(CSS).toMatch(
            /\.listing-header-badges \{\s*--listing-new-height: 1\.75rem;\s*--listing-new-font-size: 0\.75rem;\s*--listing-new-padding-inline: 0\.75rem;\s*\}/
        );
        const rule =
            CSS.match(/\.listing-header-badges \.listing-header-badge--new \{[^}]*\}/)?.[0] ?? '';
        expect(rule).toContain('block-size: var(--listing-new-height);');
        expect(rule).toContain('padding: 0 var(--listing-new-padding-inline);');
        expect(rule).toContain('font-size: var(--listing-new-font-size);');
    });

    it('shrinks the whole row together in the compact wave header', () => {
        const compact =
            CSS.match(
                /\.wave-header\.wave-header--compact \.listing-header-badges \{[^}]*\}/
            )?.[0] ?? '';
        expect(compact).toContain('--listing-new-height: 1.375rem;');
        expect(compact).toContain('--badge-block-size: 1.375rem;');
        expect(compact).toContain('--badge-font-size: 0.625rem;');
    });
});

describe.each(Object.entries(HEADERS))('%s detail header', (_vertical, src) => {
    const markup = src.split('<style>')[0] ?? '';
    const styles = src.split('<style>')[1] ?? '';

    it('marks the row and every badge with the shared classes', () => {
        expect(markup).toMatch(/class="[^"]*__badges listing-header-badges/);
        expect(markup).toMatch(/class="featured-badge[^"]*listing-header-badge"/);
        expect(markup).toContain(
            'listing-header__status-pill listing-header-badge listing-header-badge--new'
        );
        expect(markup).not.toMatch(/badge[^"]*wh-compact-badge/);
    });

    it('keeps no local badge font size or vertical padding', () => {
        const badgeRules = styles.match(/\.[\w-]*(?:badge|pill)[^{]*\{[^}]*\}/g) ?? [];
        for (const rule of badgeRules) {
            expect(rule).not.toMatch(/font-size:\s*\d/);
            expect(rule).not.toMatch(/padding:\s*4px 14px/);
        }
    });
});

describe('badges on mobile, every vertical', () => {
    it('wrap instead of scrolling sideways', () => {
        const src = HEADERS.shared;
        const row = src.match(/\.listing-header__badges \{[^}]*\}/)?.[0] ?? '';
        expect(row).toContain('flex-wrap: wrap;');
        expect(src).not.toContain('overflow-x');
        expect(src).not.toContain('nowrap');
    });
});
