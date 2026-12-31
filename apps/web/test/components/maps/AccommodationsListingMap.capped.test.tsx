/**
 * @file AccommodationsListingMap.capped.test.tsx
 * @description P-438: past the display cap, the map's counters must say how many
 * of the total are listed instead of showing two unexplained figures.
 */
import { render, screen } from '@testing-library/react';
import { describe, expect, it, vi } from 'vitest';
import { AccommodationsListingMap } from '../../../src/components/maps/AccommodationsListingMap.client';

vi.mock('../../../src/components/maps/ListingMap.client', () => ({ ListingMap: () => null }));
vi.mock('../../../src/components/maps/MapCardsSidebar.client', () => ({
    MapCardsSidebar: ({
        items,
        i18n
    }: {
        items: readonly unknown[];
        i18n: {
            resultsCount: (n: number) => string;
            openSheetCount: (n: number) => string;
            openSheetCountShort: (n: number) => string;
        };
    }) => (
        <>
            <p data-testid="subtitle">{i18n.resultsCount(items.length)}</p>
            <p data-testid="sheet">{i18n.openSheetCount(items.length)}</p>
            <p data-testid="sheet-short">{i18n.openSheetCountShort(items.length)}</p>
        </>
    )
}));

const card = (index: number) => ({
    id: `id-${index}`,
    slug: `slug-${index}`,
    name: `Alojamiento ${index}`,
    type: 'CABIN',
    featuredImage: { url: '/a.jpg' },
    approximateLocation: { lat: -32, lng: -58, radiusMeters: 100 }
});

function renderMap({ shown, total }: { readonly shown: number; readonly total: number }) {
    const items = Array.from({ length: shown }, (_, index) => card(index));
    render(
        <AccommodationsListingMap
            initialItems={items as never}
            filteredLocatedCount={total}
            initialCenter={[-32, -58]}
            initialZoom={8}
            ariaLabel="Mapa"
            locale="es"
            showSidebar={true}
            i18nStrings={{} as never}
            sidebarI18n={{
                resultsHeading: 'Resultados',
                resultsCountOne: '{{count}} alojamiento',
                resultsCountOther: '{{count}} alojamientos',
                emptyState: '',
                openSheet: 'Ver tarjetas',
                openSheetCountOne: 'Ver {{count}} resultado',
                openSheetCountOther: 'Ver {{count}} resultados',
                openSheetCountShortOne: '{{count}} resultado',
                openSheetCountShortOther: '{{count}} resultados',
                closeSheet: 'Cerrar'
            }}
        />
    );
}

const text = (testId: string) => screen.getByTestId(testId).textContent;

describe('AccommodationsListingMap — capped counts (P-438)', () => {
    it('says how many of the total are listed when the list is capped', () => {
        renderMap({ shown: 100, total: 119 });

        expect(text('subtitle')).toBe('Mostrando 100 de 119; acercá el mapa');
        expect(text('sheet')).toBe('Mostrando 100 de 119');
        expect(text('sheet-short')).toBe('100 de 119');
    });

    it('keeps the plain counts when nothing is capped', () => {
        renderMap({ shown: 3, total: 3 });

        expect(text('subtitle')).toBe('3 alojamientos');
        expect(text('sheet')).toBe('Ver 3 resultados');
        expect(text('sheet-short')).toBe('3 resultados');
    });
});
