/**
 * Content order of the three listing detail pages (owner decision 2026-12-27, HOS-2579
 * §6.1.1): videos close «what the place offers», the description opens with «Sobre
 * {name}» and has a «Detalles» tab, and the experience price alert sits in the
 * promotions slot. `.astro` pages cannot be rendered under Vitest here, so the source
 * is read.
 */
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { describe, expect, it } from 'vitest';

const read = (path: string) => readFileSync(resolve(__dirname, '../../src', path), 'utf8');

const PAGES = [
    'pages/[lang]/alojamientos/[slug].astro',
    'pages/[lang]/comer-y-salir/[slug].astro',
    'pages/[lang]/experiencias/[slug].astro'
] as const;

/** The markup of one slot wrapper. */
function slot({ page, name }: { readonly page: string; readonly name: string }): string {
    const match = page.match(
        new RegExp(`<ListingDetailSlot name="${name}"[^>]*>([\\s\\S]*?)</ListingDetailSlot>`)
    );
    return match?.[1] ?? '';
}

describe.each(PAGES)('%s content order', (path) => {
    const page = read(path);

    it('mounts the videos once, at the end of the offers slot', () => {
        const offers = slot({ page, name: 'offers' });

        expect(offers).toContain('<HostedVideoPlayer');
        expect(offers).toContain('<ListingVideoSection');
        expect(offers.indexOf('<HostedVideoPlayer')).toBeGreaterThan(
            Math.max(offers.indexOf('<AmenitiesGrid'), offers.indexOf('offersBlocks.map'))
        );
        expect(page.match(/<HostedVideoPlayer\b/g)).toHaveLength(1);
        expect(page.match(/<ListingVideoSection\b/g)).toHaveLength(1);
    });

    it('opens the description with its heading and gives it a tab', () => {
        // The accommodation page guards it: a complex may have units and no description (HOS-55).
        expect(slot({ page, name: 'description' }).trim()).toMatch(
            /^(?:\{hasDescriptionSection && \()?<ListingAboutHeading\b/
        );
        expect(page).toContain('details: hasDescriptionSection');
    });
});

describe('experience price alert', () => {
    it('sits in the promotions slot, not between the price card and the summary', () => {
        const page = read('pages/[lang]/experiencias/[slug].astro');

        expect(slot({ page, name: 'promotions' })).toContain('<ListingPriceAlert');
        expect(slot({ page, name: 'summary' })).not.toContain('<ListingPriceAlert');
    });
});
