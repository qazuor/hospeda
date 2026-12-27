/**
 * HOS-2258: source-level wiring of the venue videos surfaces. These pages are
 * Astro files, so the contract is pinned by reading them.
 */
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { describe, expect, it } from 'vitest';

const read = (path: string) => readFileSync(resolve(__dirname, '../../src', path), 'utf8');

describe('venue ficha (HOS-2258)', () => {
    const page = read('pages/[lang]/comer-y-salir/[slug].astro');
    const sections = read('lib/venue/venue-detail-sections.ts');

    it('renders the videos block after what the venue offers, with the venue scope', () => {
        const offers =
            page.match(
                /<ListingDetailSlot name="offers"[^>]*>([\s\S]*?)<\/ListingDetailSlot>/
            )?.[1] ?? '';

        expect(offers).toMatch(/offersBlocks\.map[\s\S]*venue-detail__videos[\s\S]*scope="venue"/);
    });

    it('keeps the body registry free of a media entry (the gallery and videos are fixed)', () => {
        expect(sections).toMatch(/media:\s*false/);
    });
});

describe('experience ficha (HOS-3039)', () => {
    const page = read('pages/[lang]/experiencias/[slug].astro');

    it('puts videos after features and amenities, even with none of those', () => {
        const offers =
            page.match(
                /<ListingDetailSlot name="offers"[^>]*>([\s\S]*?)<\/ListingDetailSlot>/
            )?.[1] ?? '';

        expect(offers).toMatch(/<AmenitiesGrid[\s\S]*<ListingVideoSection videos=\{videos\}/);
        expect(page).toContain('{(hasAmenitiesSection || hasVideos) && (');
        expect(page).toContain('const hasVideos = hostedVideo !== undefined || videos.length > 0;');
    });

    it('omits the video section when the projected, normalized videos are empty', () => {
        expect(page).toMatch(/normalizeListingVideos\(\{\s*raw: \(raw\.media[^\n]+\)\?\.videos/);
        expect(page).toMatch(/\{videos\.length > 0 && \(\s*<ListingVideoSection/);
    });
});

describe('listing video block (AC-5)', () => {
    const block = read('components/listing/ListingVideoSection.astro');

    it('never uses the owner url as an iframe src: it is rebuilt by resolveVideoEmbed', () => {
        expect(block).toContain('resolveVideoEmbed');
        expect(block).not.toMatch(/iframe\.src\s*=\s*video\.url/);
        expect(block).toContain('iframe.src = embedUrl');
    });

    it('holds static keys for both scopes', () => {
        expect(block).toContain("'venue.detail.videos.title'");
        expect(block).toContain("'accommodations.detail.videos.title'");
    });
});

describe('editor Fotos page (AC-8, AC-9)', () => {
    const page = read('pages/[lang]/mi-cuenta/comercio/[vertical]/[id]/editar/fotos.astro');

    it('decides the widget from the catalog trait state, not from the vertical', () => {
        expect(page).toContain('traits?.videos');
        expect(page).not.toMatch(/vertical\s*===\s*['"]venue['"]/);
    });

    it('shows nothing locked when no plan grants the key', () => {
        expect(page).toMatch(/videosState === 'locked' && videosUpsellPlan/);
    });
});
