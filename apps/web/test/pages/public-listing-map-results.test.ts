import { beforeEach, describe, expect, it, vi } from 'vitest';
import { LISTING_MAP_DISPLAY_CAP, selectViewportItems } from '@/lib/maps/listing-map-viewport';
import { loadPublicListingMap } from '@/lib/maps/public-listing-map';

const { venueList, experienceList } = vi.hoisted(() => ({
    venueList: vi.fn(),
    experienceList: vi.fn()
}));
vi.mock('@/lib/api/endpoints', () => ({
    venueApi: { list: venueList },
    experiencesApi: { list: experienceList }
}));

const listing = { id: 'one', slug: 'listing', name: 'Listing' };
const sources = [
    {
        vertical: 'venue',
        list: venueList,
        path: 'comer-y-salir',
        entityType: 'VENUE',
        // Real public API shape: the pin is nested under `location.coordinates`.
        coordinates: {
            location: { street: 'Urquiza', number: '1', coordinates: { lat: '-32.5', long: '0' } }
        },
        invalid: { location: { street: 'Urquiza', number: '1' } }
    },
    {
        vertical: 'experience',
        list: experienceList,
        path: 'experiencias',
        entityType: 'EXPERIENCE',
        coordinates: { meetingPointLat: -32.5, meetingPointLong: 0 },
        invalid: { meetingPointLat: 91, meetingPointLong: 0 }
    }
] as const;

beforeEach(() => vi.resetAllMocks());

describe.each(sources)('$vertical map results', ({
    vertical,
    list,
    path,
    entityType,
    coordinates,
    invalid
}) => {
    it('forwards listing filters, skips invalid locations and localizes the detail URL', async () => {
        list.mockResolvedValueOnce({
            ok: true,
            data: {
                items: [{ ...listing, ...coordinates }, { ...listing, ...invalid }, listing],
                pagination: { totalPages: 1 }
            }
        });

        const result = await loadPublicListingMap({
            vertical,
            locale: 'pt',
            searchParams: new URLSearchParams('q=listing&sortBy=nameAsc')
        });

        expect(list).toHaveBeenCalledWith(
            expect.objectContaining({
                q: 'listing',
                sortBy: 'name',
                sortOrder: 'asc',
                page: 1,
                pageSize: 100
            })
        );
        expect(result).toMatchObject({
            ok: true,
            data: {
                locatedCount: 1,
                unlocatedCount: 2,
                items: [
                    {
                        name: 'Listing',
                        detailHref: `/pt/${path}/listing/`,
                        entityType,
                        approximateLocation: { lat: -32.5, lng: 0, radiusMeters: 0 }
                    }
                ]
            }
        });
    });

    it('caps the cards at the accommodation display cap while counting every located row', async () => {
        const rows = Array.from({ length: LISTING_MAP_DISPLAY_CAP + 5 }, (_, index) => ({
            ...listing,
            id: `row-${index}`,
            ...coordinates
        }));
        list.mockResolvedValueOnce({
            ok: true,
            data: { items: rows, pagination: { totalPages: 1 } }
        });

        const result = await loadPublicListingMap({
            vertical,
            locale: 'es',
            searchParams: new URLSearchParams(),
            displayCap: LISTING_MAP_DISPLAY_CAP
        });

        expect(result).toMatchObject({
            ok: true,
            data: { locatedCount: LISTING_MAP_DISPLAY_CAP + 5 }
        });
        expect(result.ok && result.data.items).toHaveLength(LISTING_MAP_DISPLAY_CAP);
    });

    it('preserves a public list failure instead of returning an empty map', async () => {
        const failure = {
            ok: false,
            error: { status: 500, code: 'INTERNAL_ERROR', message: 'Unavailable' }
        };
        list.mockResolvedValueOnce(failure);

        const result = await loadPublicListingMap({
            vertical,
            locale: 'es',
            searchParams: new URLSearchParams()
        });

        expect(result).toEqual(failure);
    });
});

it('allows panning to a point beyond the initial display cap', () => {
    const near = { approximateLocation: { lat: -32.5, lng: -58 } };
    const far = { approximateLocation: { lat: -34.5, lng: -59 } };
    const items = [near, far];

    const visible = selectViewportItems({
        items,
        limit: 1,
        viewport: { north: -34, south: -35, east: -58, west: -60 }
    });

    expect(visible).toEqual([far]);
});

it('keeps the display cap at the accommodation value of 100', () => {
    expect(LISTING_MAP_DISPLAY_CAP).toBe(100);
});
