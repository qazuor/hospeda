/**
 * @file ListingMapFavoriteButton.test.tsx
 * @description Integration test for SPEC-098 T-044: FavoriteButton in the
 * AccommodationPopupContent of ListingMap.
 *
 * HOS-95 changed the accommodation popup from an eager Leaflet `<Popup>`
 * child of the `<Marker>` into a floating card (`AccommodationCardPopup`)
 * that only mounts after the marker (or its privacy Circle) is clicked, is
 * measured via `useLayoutEffect` + `ResizeObserver`, and is rendered through
 * `createPortal` into the map container's parent element. This test mocks
 * `react-leaflet` closely enough to reproduce that flow: `Marker` forwards
 * its `eventHandlers.click` to a real DOM click, `useMap()` returns a fake
 * map object with the projection/sizing methods `AccommodationCardPopup`
 * needs, and a polyfilled `ResizeObserver` keeps the layout effect from
 * throwing in jsdom.
 */

import { describe, expect, it, vi } from 'vitest';

// jsdom has no ResizeObserver; AccommodationCardPopup's useLayoutEffect
// creates one to re-measure the card on container resize (HOS-95).
globalThis.ResizeObserver = class {
    observe() {}
    unobserve() {}
    disconnect() {}
} as unknown as typeof ResizeObserver;

// createPortal needs a real, attached DOM node to portal into — `useMap()`'s
// `getContainer()` must return an element whose `.parentElement` exists, so
// AccommodationCardPopup can portal into it (mirrors `map.getContainer().parentElement`).
const fakeMapRoot = document.createElement('div');
document.body.appendChild(fakeMapRoot);
const fakeMapContainer = document.createElement('div');
fakeMapRoot.appendChild(fakeMapContainer);

// A single stable object reference — AccommodationCardPopup's
// `useLayoutEffect(..., [map, item])` re-runs whenever `map` changes identity,
// so `useMap()` must return the SAME object every call, not a fresh literal
// per render (that would re-trigger the effect -> setPos -> re-render loop
// forever and blow React's "Maximum update depth exceeded" guard).
const fakeMap = {
    latLngToContainerPoint: () => ({ x: 100, y: 100 }),
    getSize: () => ({ x: 800, y: 600 }),
    getContainer: () => fakeMapContainer
};

// Override Circle to render children so popup content is reachable in tests.
vi.mock('react-leaflet', () => ({
    MapContainer: ({ children, ...rest }: { children: React.ReactNode }) => (
        <div
            data-testid="map-container"
            {...rest}
        >
            {children}
        </div>
    ),
    TileLayer: () => <div data-testid="tile-layer" />,
    Marker: ({
        children,
        position,
        eventHandlers
    }: {
        children: React.ReactNode;
        position: number[];
        eventHandlers?: { click?: () => void };
    }) => (
        // biome-ignore lint/a11y/noStaticElementInteractions: test mock of react-leaflet's Marker — forwards eventHandlers.click so fireEvent.click can trigger it, same as a real Leaflet marker's non-keyboard click handler.
        // biome-ignore lint/a11y/useKeyWithClickEvents: test mock, not a real interactive UI element.
        <div
            data-testid="marker"
            data-pos={position.join(',')}
            onClick={eventHandlers?.click}
        >
            {children}
        </div>
    ),
    Popup: ({ children }: { children: React.ReactNode }) => (
        <div data-testid="popup">{children}</div>
    ),
    // Render children so the Popup (and its FavoriteButton) is reachable in the DOM.
    Circle: ({
        children,
        center,
        radius
    }: {
        children: React.ReactNode;
        center: number[];
        radius: number;
    }) => (
        <div
            data-testid="circle"
            data-center={center.join(',')}
            data-radius={radius}
        >
            {children}
        </div>
    ),
    useMap: () => fakeMap,
    useMapEvents: () => ({
        getBounds: () => ({
            getNorth: () => 0,
            getSouth: () => 0,
            getEast: () => 0,
            getWest: () => 0
        })
    })
}));

vi.mock('react-leaflet-cluster', () => ({
    default: ({ children }: { children: React.ReactNode }) => (
        <div data-testid="cluster-group">{children}</div>
    )
}));

vi.mock('leaflet', () => ({
    default: {
        // `Icon.Default.prototype._getIconUrl` must exist because ListingMapInner
        // does `delete L.Icon.Default.prototype._getIconUrl` at module load (HOS-95
        // marker-icon-path fix); without a prototype object the delete throws.
        Icon: { Default: { mergeOptions: vi.fn(), prototype: { _getIconUrl: vi.fn() } } },
        // divIcon was added in commit 9690b6a25 ("show Airbnb-style pill on each
        // map accommodation") — the mock must include it so the component can
        // call L.divIcon() without throwing.
        divIcon: vi.fn().mockReturnValue({})
    }
}));

vi.mock('leaflet/dist/leaflet.css', () => ({}));
vi.mock('leaflet/dist/images/marker-icon-2x.png', () => ({ default: 'icon-retina.png' }));
vi.mock('leaflet/dist/images/marker-icon.png', () => ({ default: 'icon.png' }));
vi.mock('leaflet/dist/images/marker-shadow.png', () => ({ default: 'shadow.png' }));

// Stub the API endpoints used by FavoriteButton's client-side resolution.
vi.mock('@/lib/api/endpoints-protected', () => ({
    userBookmarksApi: {
        checkBulk: vi.fn().mockResolvedValue({ ok: false, error: { status: 401 } }),
        toggle: vi.fn().mockResolvedValue({ ok: false, error: { status: 401 } })
    }
}));

// Stub icons package to avoid ESM issues in test env.
vi.mock('@repo/icons', () => ({
    FavoriteIcon: ({ size }: { size: number }) => (
        <svg
            data-testid="favorite-icon"
            data-size={size}
        />
    ),
    // The sign-in popover opened by a guest tap renders these.
    UserIcon: () => null
}));

// Stub toast store to avoid side effects.
vi.mock('@/store/toast-store', () => ({ addToast: vi.fn() }));

import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import { ListingMap } from '../../../src/components/maps/ListingMap.client';

// The inner chunk is React.lazy (SPEC-269). Importing it statically loads and
// transforms it while vitest COLLECTS this file, where no hook timeout applies,
// so the lazy import() inside the component resolves from the module cache.
// A beforeAll that awaited the dynamic import instead was the HOS-2803 flake:
// on a saturated CI runner the cold transform exceeded the 10s hookTimeout and
// failed the whole file even though every test in it passed. Raising the
// timeout only moved the line; this removes the timed step.
import '../../../src/components/maps/ListingMapInner.client';

const i18n = {
    attribution: '© OSM',
    approximateDisclaimer: 'Ubicación aproximada.',
    viewDetails: 'Ver más',
    priceConsult: 'Precio a consultar',
    consultAvailability: 'Consultar disponibilidad'
};

const baseItem = {
    id: 'acc-uuid-1',
    slug: 'cabana-test',
    name: 'Cabaña Test',
    detailHref: '/es/alojamientos/cabana-test/',
    thumbnailUrl: 'https://example.com/img.jpg',
    approximateLocation: { lat: -30, lng: -58, radiusMeters: 150 }
};

describe('ListingMap — FavoriteButton in popup (T-044)', () => {
    it.each([
        ['VENUE', '/en/comer-y-salir/listing/'],
        ['EXPERIENCE', '/en/experiencias/listing/']
    ] as const)('opens an exact %s marker and links to its own listing', async (entityType, detailHref) => {
        render(
            <ListingMap
                mode="accommodation-list"
                initialCenter={[-30, -58]}
                items={[
                    {
                        ...baseItem,
                        entityType,
                        detailHref,
                        approximateLocation: { lat: -30, lng: -58, radiusMeters: 0 }
                    }
                ]}
                ariaLabel="map"
                i18nStrings={{
                    ...i18n,
                    approximateDisclaimer: '',
                    consultAvailability: 'View listing'
                }}
                locale="en"
            />
        );

        fireEvent.click(await screen.findByTestId('marker'));

        expect(await screen.findByRole('link', { name: /View listing/ })).toHaveAttribute(
            'href',
            detailHref
        );
        expect(screen.queryByTestId('circle')).not.toBeInTheDocument();
        expect(screen.queryByText(i18n.approximateDisclaimer)).not.toBeInTheDocument();
        sessionStorage.clear();
        // A guest tap stores the pending favorite, which carries the heart's entity type.
        const heart = await screen.findByRole('button', { pressed: false });
        await waitFor(() => {
            fireEvent.click(heart);
            expect(
                JSON.parse(sessionStorage.getItem('hospeda:pendingAction') ?? '{}').action
            ).toMatchObject({ entityType, entityId: baseItem.id });
        });
    });

    it('shows localized price explanation and availability CTA when the item has no price', async () => {
        render(
            <ListingMap
                mode="accommodation-list"
                initialCenter={[-30, -58]}
                items={[baseItem]}
                ariaLabel="map"
                i18nStrings={i18n}
                locale="es"
            />
        );

        const [marker] = await screen.findAllByTestId('marker');
        fireEvent.click(marker);

        expect(await screen.findByText('Precio a consultar')).toBeInTheDocument();
        expect(screen.getByText('Consultar disponibilidad')).toBeInTheDocument();
    });

    it('renders FavoriteButton inside the accommodation popup', async () => {
        render(
            <ListingMap
                mode="accommodation-list"
                initialCenter={[-30, -58]}
                items={[baseItem]}
                ariaLabel="map"
                i18nStrings={i18n}
                locale="es"
            />
        );

        // HOS-95: the accommodation popup no longer renders eagerly — it's a
        // floating card opened by clicking the marker. Await the lazy inner
        // map's marker, click it to open the card, then assert on its content.
        const [marker] = await screen.findAllByTestId('marker');
        fireEvent.click(marker);

        // The FavoriteButton renders an icon stack (commit 35b93bca1): one
        // visible icon plus one hidden fill icon for the CSS hover preview.
        // Use getAllByTestId and assert at least one icon is present.
        expect((await screen.findAllByTestId('favorite-icon')).length).toBeGreaterThanOrEqual(1);
    });

    it('uses compact icon size (18) for FavoriteButton in popup', async () => {
        render(
            <ListingMap
                mode="accommodation-list"
                initialCenter={[-30, -58]}
                items={[baseItem]}
                ariaLabel="map"
                i18nStrings={i18n}
                locale="es"
            />
        );

        // HOS-95: open the floating card by clicking the marker before the
        // FavoriteButton (rendered inside it) is reachable.
        const [marker] = await screen.findAllByTestId('marker');
        fireEvent.click(marker);

        // Both icons in the stack use the compact size (18) — check the first one.
        const icons = await screen.findAllByTestId('favorite-icon');
        expect(icons[0]).toHaveAttribute('data-size', '18');
    });

    it('FavoriteButton is not rendered for destination-list mode', async () => {
        render(
            <ListingMap
                mode="destination-list"
                initialCenter={[-30, -58]}
                items={[
                    {
                        id: 'dest-1',
                        slug: 'dest',
                        name: 'Destino',
                        coordinates: { lat: -30, lng: -58 }
                    }
                ]}
                ariaLabel="map"
                i18nStrings={i18n}
                locale="es"
            />
        );

        // Await the lazy inner map (a marker renders in destination mode) so the
        // absence assertion runs after the chunk has actually mounted.
        await screen.findByTestId('marker');
        // Destination popups do not have a FavoriteButton.
        expect(screen.queryByTestId('favorite-icon')).not.toBeInTheDocument();
    });

    it('renders FavoriteButton with aria-pressed=false when item is not favorited', async () => {
        render(
            <ListingMap
                mode="accommodation-list"
                initialCenter={[-30, -58]}
                items={[{ ...baseItem, isFavorited: false }]}
                ariaLabel="map"
                i18nStrings={i18n}
                locale="es"
            />
        );

        // HOS-95: open the floating card by clicking the marker before the
        // FavoriteButton (rendered inside it) is reachable.
        const [marker] = await screen.findAllByTestId('marker');
        fireEvent.click(marker);

        const btn = await screen.findByRole('button', { name: /favorito/i });
        expect(btn).toHaveAttribute('aria-pressed', 'false');
    });

    it("ignores the item's SSR isFavorited hint — the store owns that state", async () => {
        render(
            <ListingMap
                mode="accommodation-list"
                initialCenter={[-30, -58]}
                items={[{ ...baseItem, isFavorited: true, favoriteBookmarkId: 'bk-99' }]}
                ariaLabel="map"
                i18nStrings={i18n}
                locale="es"
            />
        );

        // HOS-95: open the floating card by clicking the marker before the
        // FavoriteButton (rendered inside it) is reachable.
        const [marker] = await screen.findAllByTestId('marker');
        fireEvent.click(marker);

        // HOS-369 WB0-3: a server-rendered favorited flag belongs to whoever the
        // page was rendered for, so the heart never trusts it. Here the bulk
        // check 401s, which settles the entity as un-favorited.
        const btn = await screen.findByRole('button', { name: /favorito/i });
        await waitFor(() => {
            expect(btn).toHaveAttribute('aria-pressed', 'false');
        });
    });
});
