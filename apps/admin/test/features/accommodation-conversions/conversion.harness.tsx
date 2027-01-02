/**
 * The network and the ways to use the screen of a conversion (HOS-55, U13.14). The API client is
 * the real one: only `fetch` is replaced.
 */
import { type QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { act, fireEvent, render, screen, within } from '@testing-library/react';
import { vi } from 'vitest';
import { ToastProvider } from '@/components/ui/ToastProvider';
import { ConversionPage } from '@/features/accommodation-conversions/ConversionPage';
import { createTestQueryClient } from '../../helpers/create-test-query-client';
import { buildPhoto } from '../accommodations/units/photo.fixtures';
import {
    CITY,
    CONVERSION,
    conversion,
    EXISTING_GROUP,
    GRILL,
    POOL,
    photoId,
    SECOND,
    TARGET,
    THIRD,
    uuid,
    VIEW,
    WIFI
} from './conversion.fixtures';

const BASE = '/api/v1/admin/accommodations';
const AMENITIES = [
    { id: WIFI, slug: 'wifi' },
    { id: GRILL, slug: 'bbq_grill' },
    { id: POOL, slug: 'pool' }
];
const NAMES = new Map([
    [TARGET, 'Cabaña Ceibo'],
    [SECOND, 'Cabaña Timbó'],
    [THIRD, 'Cabaña Sauce']
]);

/** A listing as its detail answers it: same address and prices in pesos unless told otherwise. */
const listing = (id: string) => ({
    id,
    name: NAMES.get(id),
    summary: `Resumen de ${NAMES.get(id)}`,
    description: `La descripción completa de ${NAMES.get(id)}, a pasos del río.`,
    price: { price: 1_000_000, currency: 'ARS' },
    location: { street: 'San Martín', number: '123' },
    destinationId: CITY,
    cityDestination: { id: CITY, slug: 'colon', name: 'Colón' },
    amenities: AMENITIES,
    features: id === SECOND ? [{ id: VIEW, slug: 'river_view' }] : []
});

const PHOTOS: Record<string, readonly string[]> = {
    [TARGET]: [photoId(1, 1), photoId(1, 2)],
    [SECOND]: [photoId(2, 1)],
    [THIRD]: [photoId(3, 1)]
};

/** The complex the target already is, with one group. */
export const units = {
    unitNoun: 'CABIN',
    plannedUnitCount: null,
    groups: [
        {
            id: EXISTING_GROUP,
            name: 'Cabañas grandes',
            description: null,
            saleMode: 'UNIT',
            bathroomKind: 'PRIVATE',
            price: 50_000,
            currency: 'ARS',
            capacity: 4,
            bedrooms: 2,
            bathrooms: 1,
            beds: [],
            areaM2: null,
            sortOrder: 0,
            version: 1,
            amenityIds: [],
            coverUrl: null,
            missing: [],
            units: [
                {
                    id: uuid(41),
                    unitGroupId: EXISTING_GROUP,
                    name: 'La Loma',
                    status: 'PUBLISHED',
                    outOfService: false,
                    sortOrder: 0
                }
            ]
        }
    ],
    usage: { limitKey: 'max_complex_units', published: 1, max: 5 }
};

/** What the preview answers by default: nothing stops it. */
export const preview = (overrides: object = {}, planHash = 'hash-1') => ({
    planHash,
    preview: {
        stays: {
            listingId: TARGET,
            slug: 'cabin-1',
            name: 'Cabaña Ceibo',
            summary: 'x',
            description: 'x',
            family: 'COMPLEX',
            type: 'CABIN',
            unitNoun: 'CABIN',
            coverPhotoId: null,
            priceFrom: null,
            groups: []
        },
        moves: {
            reviews: 0,
            conversations: 0,
            photos: 0,
            favorites: 0,
            calendars: 0,
            calendarExports: 0
        },
        lost: { listings: [], items: [], featureIds: [], amenityIds: [] },
        plan: { maxUnits: null, unitsInUse: 0, planRequired: false, units: [], storedUnitIds: [] },
        notices: [],
        impediments: [],
        ...overrides
    }
});

export const ok = (data: unknown) => Response.json({ success: true, data });
export const refuse = (status: number, error: object) =>
    Response.json({ success: false, error: { message: 'refused', ...error } }, { status });

interface Network {
    /** What each read of the conversion answers. The last one repeats. */
    details: unknown[];
    preview: () => Response;
    listings: Record<string, object>;
    photos: Record<string, object>;
    /** Photos uploaded after the listing was first read, by listing. */
    uploads: Record<string, readonly string[]>;
    units: object;
    /** Answers a read instead of the network, when it has something to say. */
    onRead: (pathname: string) => Response | null;
    /** Every read, in order. */
    reads: string[];
    /** Answers of the writes, in order. */
    writes: ((body: unknown) => Response | Promise<Response>)[];
    search: (params: URLSearchParams) => Response;
    list: (params: URLSearchParams) => Response;
    sent: { readonly call: string; readonly body: unknown }[];
}

export const network: Network = {
    details: [],
    preview: () => ok(preview()),
    listings: {},
    photos: {},
    uploads: {},
    units,
    onRead: () => null,
    reads: [],
    writes: [],
    search: () => refuse(500, {}),
    list: () => refuse(500, {}),
    sent: []
};

async function answer(input: RequestInfo | URL, init?: RequestInit): Promise<Response> {
    const request = new Request(new URL(String(input), 'http://localhost'), init);
    const { pathname, searchParams } = new URL(request.url);
    if (request.method !== 'GET') {
        // The actions of a conversion take no body.
        const text = await request.text();
        const body: unknown = text ? JSON.parse(text) : null;
        network.sent.push({ call: `${request.method} ${pathname.replace(BASE, '')}`, body });
        const next = network.writes.shift();
        if (!next) throw new Error(`Unexpected ${request.method} ${pathname}`);
        return next(body);
    }
    network.reads.push(pathname.replace(BASE, ''));
    const other = network.onRead(pathname);
    if (other) return other;
    if (pathname === '/api/v1/admin/destinations/options') return refuse(500, {});
    if (pathname === BASE) return network.search(searchParams);
    if (pathname === `${BASE}/conversions`) return network.list(searchParams);
    if (pathname === `${BASE}/conversions/${CONVERSION}/preview`) return network.preview();
    if (pathname === `${BASE}/conversions/${CONVERSION}`) {
        const detail = network.details.length > 1 ? network.details.shift() : network.details[0];
        return detail instanceof Response ? detail.clone() : ok(detail);
    }
    if (pathname.startsWith('/api/v1/admin/users/')) {
        return ok({ displayName: `Persona ${pathname.slice(-3)}` });
    }
    if (pathname === `${BASE}/${TARGET}/units`) return ok(network.units);
    const [, id = '', media] = pathname.replace(BASE, '').split('/');
    if (media) {
        return ok({
            media: [...(PHOTOS[id] ?? []), ...(network.uploads[id] ?? [])].map(
                (photo, sortOrder) => ({
                    ...buildPhoto({ id: photo, accommodationId: id, alt: photo, sortOrder }),
                    ...network.photos[photo]
                })
            )
        });
    }
    if (!NAMES.has(id)) throw new Error(`Unexpected GET ${pathname}`);
    return ok({ ...listing(id), ...network.listings[id] });
}

/** Starts a test with nothing sent. */
export function resetNetwork(): void {
    Object.assign(network, {
        details: [conversion()],
        preview: () => ok(preview()),
        listings: {},
        photos: {},
        uploads: {},
        units,
        onRead: () => null,
        reads: [],
        writes: [],
        sent: []
    });
    vi.stubGlobal('fetch', vi.fn(answer));
}

/** Answers a saved plan as the API does: in preparation, with a new date. */
export const saves =
    (preparedAt = '2026-12-22T10:00:00.000Z') =>
    (body: unknown): Response => {
        const {
            listings: _listings,
            proposal: _proposal,
            ...saved
        } = conversion({
            status: 'PREPARED',
            preparedAt,
            plan: (body as { plan: unknown }).plan
        });
        return ok(saved);
    };

/** Opens the page. With an editor, it waits for it. */
export async function open({
    hasEditor = true,
    client = createTestQueryClient()
}: {
    readonly hasEditor?: boolean;
    /** One with what was read on another visit. */
    readonly client?: QueryClient;
} = {}) {
    const view = render(
        <QueryClientProvider client={client}>
            <ToastProvider>
                <ConversionPage id={CONVERSION} />
            </ToastProvider>
        </QueryClientProvider>
    );
    if (hasEditor) await screen.findByRole('button', { name: 'Guardar plan' });
    return { client, ...view };
}

export const click = (name: string) => fireEvent.click(screen.getByRole('button', { name }));
export const change = (label: string, value: string) =>
    fireEvent.change(screen.getByLabelText(label), { target: { value } });
export const inDialog = () => within(screen.getByRole('dialog'));
export const write = (label: string, value: string) =>
    fireEvent.change(inDialog().getByLabelText(label), { target: { value } });
export const confirm = (name: string) => fireEvent.click(inDialog().getByRole('button', { name }));

/** Two clicks before the screen is painted again. */
export const clickTwice = (button: HTMLElement) =>
    act(() => {
        button.click();
        button.click();
    });
