import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';

function source(path: string) {
    return readFileSync(new URL(`../../../src/${path}`, import.meta.url), 'utf8');
}

describe('listing discovery components', () => {
    it('renders the existing carousel and vertical cards only when there are results', () => {
        const carousel = source('components/listing/DiscoveryCarousel.astro');

        expect(carousel).toMatch(/items\.length > 0 && \(\s*<RelatedCarousel/);
        expect(carousel).toContain('<VenueCard data={toVenueCardProps');
        expect(carousel).toContain('<ExperienceCard data={toExperienceCardProps');
    });

    it.each([
        'comer-y-salir',
        'experiencias'
    ])('puts nearby before reviews and similar after FAQ in %s', (path) => {
        const page = source(`pages/[lang]/${path}/[slug].astro`);

        expect(page).toMatch(/name="location"[\s\S]*?<WhatsNearbySection[\s\S]*?name="reviews"/);
        expect(page).toMatch(
            /name="faq"[\s\S]*?similarItems\.length > 0[\s\S]*?name="related"[\s\S]*?<DiscoveryCarousel/
        );
    });

    it('reads the ranking envelope by destination and hides empty results using the same carousel', () => {
        const component = source('components/destination/TopRatedListings.astro');

        expect(component).toContain('getTopRatedByDestination({ destinationId })');
        expect(component).toContain('result.ok ? result.data.data : []');
        expect(component).toContain('<DiscoveryCarousel vertical={vertical} items={items}');
    });
});
