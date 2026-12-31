/**
 * HOS-55 (AC-11.10, map part): the sidebar card and the popup of a complex or hotel say the same
 * "Desde" as the search card, also for the listings that arrive when the map moves.
 */

import { act, render, screen } from '@testing-library/react';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import type { AccommodationListingItem } from '@/components/maps/ListingMap.client';
import type { MapSidebarCardData } from '@/components/maps/MapCardsSidebar.client';
import { toAccommodationCardProps } from '@/lib/api/transforms';
import { COMMON_ITEM, complexItem, hostelItem } from '../../helpers/unit-card-items';

type MapItem = AccommodationListingItem & MapSidebarCardData;
const captured = vi.hoisted(() => ({
    items: [] as unknown[],
    move: (_bbox: object): void => undefined
}));
const list = vi.hoisted(() => vi.fn());

vi.mock('react-leaflet', () => ({ useMap: vi.fn(), useMapEvents: vi.fn() }));
vi.mock('@/components/shared/favorite/FavoriteButton.client', () => ({
    FavoriteButton: () => null
}));
vi.mock('@/components/shared/compare/CompareButton.client', () => ({ CompareButton: () => null }));
vi.mock('@/lib/api/endpoints', () => ({ accommodationsApi: { list } }));
vi.mock('@/components/maps/ListingMap.client', () => ({
    ListingMap: (props: { items: unknown[]; onBoundsChange: (bbox: object) => void }) => {
        captured.items = props.items;
        captured.move = props.onBoundsChange;
        return null;
    }
}));

const { AccommodationsListingMap } = await import(
    '@/components/maps/AccommodationsListingMap.client'
);
const { AccommodationPopupContent } = await import(
    '@/components/maps/AccommodationCardPopup.client'
);
const { MapSidebarCard } = await import('@/components/maps/MapSidebarCard');

const plain = (node: Element | null) => (node?.textContent ?? '').replace(/\s+/g, ' ').trim();

/** Mounts the map of a page whose search asked for 20 people, and returns what it draws. */
function openMap(items: readonly Record<string, unknown>[]): readonly MapItem[] {
    render(
        <AccommodationsListingMap
            initialItems={items.map((item) =>
                toAccommodationCardProps({ item, searchedGuests: 20 })
            )}
            initialCenter={[-32, -58]}
            ariaLabel="Mapa"
            i18nStrings={{
                attribution: '',
                approximateDisclaimer: '',
                viewDetails: 'Ver más',
                priceConsult: 'Precio a consultar',
                consultAvailability: 'Consultar disponibilidad'
            }}
            priceLabelById={{ 'common-1': '$ 80.000' }}
            priceFromLabel="Desde"
            pricePerNightLabel="/noche"
            extraSearchParams={{ minGuests: 20, family: 'MULTI' }}
        />
    );
    return captured.items as MapItem[];
}

const popup = (item: MapItem) =>
    render(
        <AccommodationPopupContent
            item={item}
            viewDetailsLabel="Ver más"
            priceConsultLabel="Precio a consultar"
            consultAvailabilityLabel="Consultar disponibilidad"
            locale="es"
        />
    ).container;

const sidebar = (item: MapItem) =>
    render(
        <MapSidebarCard
            item={item}
            isMobile
            isHovered={false}
            onCardHover={vi.fn()}
            locale="es"
            gatePlanNames={[]}
        />
    ).container;

beforeEach(() => {
    list.mockReset();
});

describe('a complex or hotel on the map', () => {
    it.each([
        ['the sidebar', sidebar],
        ['the popup', popup]
    ])('says its units, the combined places and "Desde" in %s', (_place, draw) => {
        const [complex, hostel] = openMap([complexItem(), hostelItem()]);
        if (!complex || !hostel) throw new Error('The map lost an item');

        const card = draw(complex);
        expect(plain(card.querySelector('.units-badge'))).toBe('Complejo, 12 cabañas');
        expect(card.querySelectorAll('.unit-rows__row')).toHaveLength(3);
        expect(plain(card)).toContain('Hasta 48 personas combinando cabañas');
        expect(plain(card)).not.toContain('Una casa frente al río.');
        expect(plain(card)).toMatch(/Desde ?\$ 70\.000 ?\/noche/);

        const bed = draw(hostel);
        expect(plain(bed)).toMatch(/Desde ?\$ 18\.000 ?\/noche por cama/);
    });

    it('keeps the same texts for what the API answers when the map moves', async () => {
        vi.useFakeTimers();
        try {
            list.mockResolvedValue({ ok: true, data: { items: [complexItem()] } });
            openMap([COMMON_ITEM]);

            await act(async () => {
                captured.move({ north: -31, south: -33, east: -57, west: -59 });
                await vi.advanceTimersByTimeAsync(600);
            });
        } finally {
            vi.useRealTimers();
        }

        expect(list).toHaveBeenCalledWith(
            expect.objectContaining({ minGuests: 20, family: 'MULTI' })
        );
        const [moved] = captured.items as MapItem[];
        expect(moved?.units).toEqual(
            toAccommodationCardProps({ item: complexItem(), searchedGuests: 20 }).units
        );
        expect(moved?.units?.combinedLabel).toBe('Hasta 48 personas combinando cabañas');
        expect(moved?.priceLabel).toBe(moved?.units?.priceLabel);
    });

    it('without a price asks to consult', () => {
        const [item] = openMap([
            complexItem({ price: undefined, unitGroupSummaries: [], fromPriceSaleMode: null })
        ]);
        if (!item) throw new Error('The map lost the item');

        const card = popup(item);

        expect(plain(card)).toContain('Precio a consultar');
        expect(plain(card)).not.toContain('Desde');
        expect(screen.queryByText('Una casa frente al río.')).toBeInTheDocument();
    });
});

describe('a common listing on the map', () => {
    it('has no units, keeps its summary, and its popup price has no "Desde"', () => {
        const [item] = openMap([COMMON_ITEM]);
        if (!item) throw new Error('The map lost the item');
        expect(Object.keys(item)).not.toContain('units');
        expect(item.pricePerNightLabel).toBe('/noche');

        for (const card of [popup(item), sidebar(item)]) {
            expect(card.querySelector('.units-badge, .unit-rows, .unit-rows__combined')).toBeNull();
            expect(plain(card)).toContain('Una casa frente al río.');
        }
        expect(popup(item).querySelector('[class*="popupPrice"]')?.outerHTML).toMatch(
            />\$ 80\.000<\/span>$/
        );
    });
});
