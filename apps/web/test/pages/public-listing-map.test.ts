import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';

describe('public map routes', () => {
    it.each([
        ['comer-y-salir', 'venue'],
        ['experiencias', 'experience']
    ])('connects the %s index and map through the shared map page', (path, vertical) => {
        const directory = `src/pages/[lang]/${path}`;
        const index = readFileSync(`${directory}/index.astro`, 'utf8');
        const route = readFileSync(`${directory}/mapa.astro`, 'utf8');

        expect(index).toContain(`path: '${path}/mapa'`);
        expect(index).toMatch(/slot="dock-start"[^>]+mapHref=\{mapHref\}/);
        expect(route).toContain(`<PublicListingMapPage vertical="${vertical}" />`);
    });

    it('renders a noindex map with a shared frame and a slot fallback', () => {
        const page = readFileSync('src/components/maps/PublicListingMapPage.astro', 'utf8');

        expect(page).toContain('noindex={true}');
        expect(page).toContain('displayCap: LISTING_MAP_DISPLAY_CAP');
        expect(page).toContain('catalogSource={{ vertical,');
        expect(page).toContain('tags: [CACHE_TAG_COLLECTIONS[vertical]]');
        expect(page).toMatch(
            /<ListingMapFrame>[\s\S]*client:only="react"[\s\S]*<MapPlaceholder slot="fallback"/
        );
    });
});
