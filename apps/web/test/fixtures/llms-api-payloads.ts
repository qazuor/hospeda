/**
 * @file llms-api-payloads.ts
 * @description Realistic public-API list payloads for the `llms.txt` /
 * `llms-full.txt` tests (HOS-3085), plus a `fetch` stub that routes by path.
 *
 * Each list carries at least one item that must NOT appear in the output: a
 * thin destination (noindex on its page), a non-public row (`visibility` for
 * destinations, `publicationStatus` for accommodations), a past event (not
 * "upcoming"). `villa-eventos` is indexable ONLY through an event that names its
 * id, which is how the destination detail page counts events.
 */

import { vi } from 'vitest';

/** Public list endpoint path → items it returns. */
export type LlmsPayloads = Readonly<Record<string, readonly Record<string, unknown>[]>>;

/** The payloads every llms test starts from. */
export const LLMS_PAYLOADS: LlmsPayloads = {
    '/api/v1/public/destinations': [
        {
            id: 'd1',
            slug: 'colon',
            name: 'Colón',
            summary:
                'Ciudad termal a orillas del río Uruguay. Playas, termas y el Parque Nacional El Palmar a minutos. Una tercera oración que no debe aparecer en llms.txt.',
            accommodationsCount: 12,
            attractions: [{ id: 'a1' }],
            visibility: 'PUBLIC',
            lifecycleState: 'ACTIVE'
        },
        {
            id: 'd2',
            slug: 'pueblo-vacio',
            name: 'Pueblo Vacío',
            summary: 'Destino sin contenido.',
            accommodationsCount: 0,
            attractions: [],
        },
        {
            id: 'd4',
            slug: 'villa-eventos',
            name: 'Villa Eventos',
            summary: 'Solo tiene eventos.',
            accommodationsCount: 0,
            attractions: []
        },
        {
            id: 'd3',
            slug: 'destino-privado',
            name: 'Destino Privado',
            summary: 'No publicado.',
            accommodationsCount: 3,
            attractions: [],
            visibility: 'PRIVATE'
        }
    ],
    '/api/v1/public/accommodations': [
        {
            slug: 'cabanas-del-rio',
            name: 'Cabañas del Río',
            summary: 'Cabañas frente al río.',
            type: 'CABIN'
        },
        { slug: 'cabanas-sol', name: 'Cabañas Sol', summary: 'Cabañas con pileta.', type: 'CABIN' },
        { slug: 'hotel-centro', name: 'Hotel Centro', summary: 'Hotel céntrico.', type: 'HOTEL' },
        {
            slug: 'borrador-oculto',
            name: 'Borrador Oculto',
            summary: 'Borrador.',
            type: 'HOSTEL',
            publicationStatus: 'DRAFT'
        }
    ],
    '/api/v1/public/events': [
        {
            slug: 'fiesta-de-la-artesania',
            name: 'Fiesta Nacional de la Artesanía',
            summary: 'Feria de artesanos de todo el país.',
            date: { start: '2027-02-10T15:00:00.000Z', end: '2027-02-14T23:00:00.000Z' },
            location: {
                placeName: 'Parque Quirós',
                destinationId: 'd1',
                cityDestination: { name: 'Colón' }
            }
        },
        {
            slug: 'carnaval-2026',
            name: 'Carnaval 2026',
            summary: 'Ya pasó.',
            location: { placeName: 'Corsódromo', destinationId: 'd4' },
            date: { start: '2026-02-10T20:00:00.000Z', end: '2026-02-11T03:00:00.000Z' }
        }
    ],
    '/api/v1/public/posts': [
        {
            slug: 'guia-termas',
            title: 'Guía de termas del Litoral',
            summary: 'Todas las termas de la región.',
            publishedAt: '2026-11-01T12:00:00.000Z'
        },
        {
            slug: 'guia-vieja',
            title: 'Guía vieja',
            summary: 'Una guía más antigua.',
            publishedAt: '2025-01-01T12:00:00.000Z'
        }
    ],
    '/api/v1/public/venues': [
        { slug: 'parrilla-el-puerto', name: 'Parrilla El Puerto', summary: 'Asado frente al río.' }
    ],
    '/api/v1/public/experiences': [
        { slug: 'paseo-en-kayak', name: 'Paseo en kayak', summary: 'Remada guiada por el río.' }
    ]
};

/** A fixed "now" before the upcoming event and after the past one. */
export const LLMS_NOW = new Date('2026-12-16T12:00:00.000Z');

/**
 * Stubs global `fetch` so each public list path answers its payload in the
 * real envelope (`{ success, data: { items, pagination } }`), paged by the
 * request's `page` / `pageSize` exactly like `calculatePagination`.
 *
 * @param params.payloads - Items per path.
 * @param params.failPath - A path that answers HTTP 500 instead.
 * @param params.mutatePage - Rewrites one page's JSON body before it is sent
 *   (to fake a malformed row or inconsistent pagination on a given page).
 * @returns The mock, to inspect calls.
 */
export function stubLlmsFetch({
    payloads = LLMS_PAYLOADS,
    failPath,
    mutatePage
}: {
    readonly payloads?: LlmsPayloads;
    readonly failPath?: string;
    readonly mutatePage?: (input: {
        readonly path: string;
        readonly page: number;
        readonly body: { success: boolean; data: { items: unknown[]; pagination: Record<string, number> } };
    }) => unknown;
} = {}) {
    const mock = vi.fn(async (input: string | URL | Request) => {
        const url = new URL(typeof input === 'string' ? input : input.toString());
        if (url.pathname === failPath) return new Response('boom', { status: 500 });
        const all = payloads[url.pathname];
        if (!all) return new Response('not found', { status: 404 });
        const page = Number(url.searchParams.get('page') ?? '1');
        const pageSize = Number(url.searchParams.get('pageSize') ?? '20');
        const items = all.slice((page - 1) * pageSize, page * pageSize);
        const body = {
            success: true,
            data: {
                items: [...items],
                pagination: {
                    page,
                    pageSize,
                    total: all.length,
                    totalPages: Math.ceil(all.length / pageSize)
                }
            }
        };
        const sent = mutatePage ? mutatePage({ path: url.pathname, page, body }) : body;
        return new Response(JSON.stringify(sent), {
            status: 200,
            headers: { 'Content-Type': 'application/json' }
        });
    });
    vi.stubGlobal('fetch', mock);
    return mock;
}
