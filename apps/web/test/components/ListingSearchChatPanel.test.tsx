/**
 * @file ListingSearchChatPanel.test.tsx
 * @description Venue / experience AI search panel over the REAL transport
 * (HOS-3049). Only `fetch` is mocked: it answers the SSE frames the API emits.
 * The stream parser, the hook, the web registry and the panel are real.
 */

import { type AiListingSearchIntent, AiSearchChatRequestSchema } from '@repo/schemas';
import { fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { buildAuthSnapshot } from '../helpers/auth-session';

const authState = vi.hoisted(() => ({ authenticated: true }));
const mockGetMine = vi.fn();

vi.mock('@/lib/api/endpoints-protected-ai-usage', () => ({
    aiUsageApi: { getMine: (...args: unknown[]) => mockGetMine(...args) }
}));
vi.mock('@/lib/billing/fetch-plans', () => ({
    fetchPublicPlans: async () => ({ ok: true, plans: [] })
}));
vi.mock('@/lib/auth-cache', () => ({
    readCachedAuthMe: () => buildAuthSnapshot({ isAuthenticated: authState.authenticated }),
    fetchAuthMe: () => new Promise(() => undefined),
    writeCachedAuthMe: () => undefined,
    resetInFlightAuthMe: () => undefined
}));

import { AiSearchEntry } from '../../src/components/ai-search/AiSearchEntry.client';
import { ListingSearchChatPanel } from '../../src/components/ai-search/ListingSearchChatPanel.client';

const DESTINATION_ID = 'eeeeeeee-eeee-4eee-8eee-eeeeeeeeeeee';

/** An SSE response carrying the given frames. */
function sseResponse(frames: ReadonlyArray<{ event: string; data: unknown }>): Response {
    const text = frames
        .map((f) => `event: ${f.event}\ndata: ${JSON.stringify(f.data)}\n\n`)
        .join('');
    return new Response(text, { status: 200, headers: { 'Content-Type': 'text/event-stream' } });
}

/** Types a message in the composer and submits it. */
async function ask(message: string, label = 'Mensaje'): Promise<void> {
    const input = await screen.findByLabelText(label);
    fireEvent.change(input, { target: { value: message } });
    fireEvent.submit(input.closest('form') as HTMLFormElement);
}

/**
 * Lists one row, so the "see all" link keeps the filters. With an empty list the link drops
 * them once the preview resolves, and an assertion on its href races that fetch.
 */
function listOneRow(listFetch: ReturnType<typeof vi.fn>): void {
    const item = { id: '1', slug: 'fila', name: 'Fila', type: 'PARRILLA' };
    listFetch.mockImplementation(async () =>
        Response.json({ success: true, data: { items: [item] } })
    );
}

/** Body of the n-th request sent to the API. */
function sentBody(fetchMock: ReturnType<typeof vi.fn>, index: number): Record<string, unknown> {
    const init = fetchMock.mock.calls[index]?.[1] as RequestInit;
    return JSON.parse(init.body as string);
}

describe('ListingSearchChatPanel', () => {
    let fetchMock: ReturnType<typeof vi.fn>;
    let listFetch: ReturnType<typeof vi.fn>;

    beforeEach(() => {
        authState.authenticated = true;
        mockGetMine.mockResolvedValue({ ok: false });
        fetchMock = vi.fn();
        listFetch = vi.fn(async () => Response.json({ success: true, data: { items: [] } }));
        vi.stubGlobal('fetch', (url: string, init: RequestInit) =>
            init.method === 'GET' ? listFetch(url, init) : fetchMock(url, init)
        );
    });

    afterEach(() => {
        vi.unstubAllGlobals();
    });

    it.each([
        {
            vertical: 'venue',
            currentUrl: '/es/comer-y-salir/rubro/gastronomia/',
            initialListingFilters: { businessLine: 'food' },
            facetParams: { businessLine: 'food' },
            expectedHref: '/es/comer-y-salir/rubro/gastronomia/?minRating=4'
        },
        {
            vertical: 'experience',
            currentUrl: '/es/experiencias/tipo/paseo-en-barco/',
            initialListingFilters: { experienceType: 'BOAT_TRIP' },
            facetParams: { type: 'BOAT_TRIP' },
            expectedHref: '/es/experiencias/?type=BOAT_TRIP&minRating=4'
        }
    ] as const)('seeds and resets the $vertical search from the route facet', async (fixture) => {
        const { vertical, currentUrl, initialListingFilters, facetParams, expectedHref } = fixture;
        listOneRow(listFetch);
        fetchMock.mockImplementation(async (_url: string, init: RequestInit) => {
            const { listingFilters } = JSON.parse(String(init.body)) as {
                listingFilters?: AiListingSearchIntent;
            };
            const hasFacet =
                vertical === 'venue'
                    ? listingFilters?.businessLine === 'food'
                    : listingFilters?.experienceType === 'BOAT_TRIP';
            return sseResponse([
                {
                    event: 'filters',
                    data: {
                        vertical,
                        params: { ...(hasFacet ? facetParams : {}), minRating: 4 },
                        intent: { ...listingFilters, minRating: 4 }
                    }
                },
                { event: 'token', data: { delta: 'Listo.' } },
                { event: 'done', data: { conversationId: null } }
            ]);
        });
        render(
            <AiSearchEntry
                locale="es"
                apiUrl="http://localhost:3001"
                currentUrl={currentUrl}
                listingVertical={vertical}
                initialListingFilters={initialListingFilters}
            />
        );

        fireEvent.click(screen.getByTestId('ai-search-entry'));
        await ask('con buena puntuación');

        await screen.findByRole('link', { name: 'Fila' });
        const link = screen.getByTestId('ai-search-results-link');
        expect(link.getAttribute('href')).toBe(expectedHref);
        expect(sentBody(fetchMock, 0).listingFilters).toEqual(initialListingFilters);

        fireEvent.click(screen.getByRole('button', { name: 'Nueva conversación' }));
        await ask('con buena puntuación');

        expect(sentBody(fetchMock, 1).listingFilters).toEqual(initialListingFilters);
    });

    it('venue: sends the vertical and links to the venue listing with the filters', async () => {
        // Arrange
        listOneRow(listFetch);
        fetchMock.mockResolvedValue(
            sseResponse([
                {
                    event: 'filters',
                    data: {
                        vertical: 'venue',
                        params: { destinationId: DESTINATION_ID, type: 'PARRILLA' },
                        intent: { city: 'Colón', venueType: 'PARRILLA' },
                        confidence: 0.9
                    }
                },
                { event: 'token', data: { delta: 'Busco parrillas en Colón.' } },
                { event: 'done', data: { conversationId: null } }
            ])
        );
        render(
            <ListingSearchChatPanel
                locale="es"
                apiUrl="http://localhost:3001"
                currentUrl="/es/comer-y-salir/"
                vertical="venue"
            />
        );

        // Act
        await ask('una parrilla en Colón');

        // Assert
        await screen.findByRole('link', { name: 'Fila' });
        const link = screen.getByTestId('ai-search-results-link');
        expect(link.getAttribute('href')).toBe(
            `/es/comer-y-salir/?destinationId=${DESTINATION_ID}&type=PARRILLA`
        );
        expect(link.textContent).toBe('Ver todos');
        expect(sentBody(fetchMock, 0)).toMatchObject({ vertical: 'venue', locale: 'es' });
        expect(sentBody(fetchMock, 0)).not.toHaveProperty('listingFilters');
        expect(await screen.findByText('Busco parrillas en Colón.')).toBeTruthy();
    });

    it.each([
        {
            vertical: 'venue',
            endpoint: 'venues',
            path: 'comer-y-salir',
            params: { type: 'PARRILLA', businessLine: 'food', priceRange: 'BUDGET', minRating: 4 },
            expected: {
                type: 'PARRILLA',
                businessLine: 'food',
                priceRange: 'BUDGET',
                minRating: '4'
            }
        },
        {
            vertical: 'experience',
            endpoint: 'experiences',
            path: 'experiencias',
            params: { type: 'BOAT_TRIP', maxPrice: 2000000, includeNoPrice: false },
            expected: { type: 'BOAT_TRIP', maxPrice: '2000000', includeNoPrice: 'false' }
        }
    ] as const)('previews the first three public $vertical rows in endpoint order', async (fixture) => {
        const { vertical, endpoint, path, params, expected } = fixture;
        const items = ['Sur', 'Este', 'Norte', 'Oeste'].map((name, index) => ({
            id: `${index}`,
            slug: name.toLowerCase(),
            name,
            type: params.type,
            priceFrom: 1500000,
            priceUnit: 'per_person'
        }));
        listFetch.mockImplementation(async () => Response.json({ success: true, data: { items } }));
        fetchMock.mockResolvedValue(
            sseResponse([
                { event: 'filters', data: { vertical, params, intent: {} } },
                { event: 'done', data: { conversationId: null } }
            ])
        );
        render(
            <AiSearchEntry
                locale="es"
                apiUrl="http://localhost:3001"
                currentUrl={`/es/${path}/`}
                listingVertical={vertical}
            />
        );

        fireEvent.click(screen.getByTestId('ai-search-entry'));
        await ask('Mostrame opciones');

        const preview = await screen.findByRole('list', { name: 'Adelanto de resultados' });
        expect(
            within(preview)
                .getAllByRole('link')
                .map((link) => link.textContent)
        ).toEqual(['Sur', 'Este', 'Norte']);
        const request = new URL(String(listFetch.mock.calls[0]?.[0]));
        expect(request.pathname).toBe(`/api/v1/public/${endpoint}`);
        expect(Object.fromEntries(request.searchParams)).toEqual({
            ...expected,
            page: '1',
            pageSize: '20',
            sortBy: 'isFeatured',
            sortOrder: 'desc'
        });
        expect(screen.getByRole('link', { name: 'Ver todos' }).getAttribute('href')).toContain(
            vertical === 'venue' ? '/comer-y-salir/rubro/gastronomia/?' : '/experiencias/?'
        );
        expect(within(preview).getByRole('link', { name: 'Sur' }).getAttribute('href')).toBe(
            `/es/${path}/sur/`
        );
    });

    it('announces an empty public listing and offers the unfiltered listing', async () => {
        fetchMock.mockResolvedValue(
            sseResponse([
                {
                    event: 'filters',
                    data: { vertical: 'venue', params: { type: 'BAR' }, intent: {} }
                },
                { event: 'done', data: { conversationId: null } }
            ])
        );
        render(
            <ListingSearchChatPanel
                locale="es"
                apiUrl="http://localhost:3001"
                currentUrl="/es/comer-y-salir/"
                vertical="venue"
            />
        );

        await ask('Busco bares');

        const empty = await screen.findByText(/No encontramos resultados con estos filtros/);
        expect(empty.getAttribute('role')).toBe('status');
        const clearAll = screen.getByRole('link', {
            name: 'Limpiar filtros y ver todos los locales'
        });
        expect(clearAll.getAttribute('href')).toBe('/es/comer-y-salir/');
    });

    it.each([
        ['es', 'Mensaje', 'No encontramos exactamente eso; te mostramos resultados parecidos.'],
        ['en', 'Message', "We didn't find exactly that; here are similar results."],
        ['pt', 'Mensagem', 'Não encontramos exatamente isso; mostramos resultados parecidos.']
    ] as const)('%s: retries once, broader, when the filtered search is empty', async (locale, label, notice) => {
        // Arrange
        const item = { id: '1', slug: 'kayak', name: 'Kayak al atardecer', type: 'EXCURSION' };
        listFetch
            .mockImplementationOnce(async () =>
                Response.json({ success: true, data: { items: [] } })
            )
            .mockImplementation(async () =>
                Response.json({ success: true, data: { items: [item] } })
            );
        fetchMock.mockResolvedValue(
            sseResponse([
                {
                    event: 'filters',
                    data: {
                        vertical: 'experience',
                        params: { type: 'BOAT_TRIP' },
                        broadenedParams: { q: 'kayak' },
                        intent: {}
                    }
                },
                { event: 'done', data: { conversationId: null } }
            ])
        );
        render(
            <ListingSearchChatPanel
                locale={locale}
                apiUrl="http://localhost:3001"
                currentUrl={`/${locale}/experiencias/`}
                vertical="experience"
            />
        );

        // Act
        await ask('kayak', label);

        // Assert
        expect(await screen.findByText(notice)).toBeTruthy();
        expect(screen.getByTestId('ai-search-results-link').getAttribute('href')).toBe(
            `/${locale}/experiencias/?q=kayak`
        );
        expect(listFetch).toHaveBeenCalledTimes(2);
        expect(fetchMock).toHaveBeenCalledTimes(1);
    });

    it('does not retry when the filtered search has results', async () => {
        // Arrange
        const item = { id: '1', slug: 'bar', name: 'Bar del Río', type: 'BAR' };
        listFetch.mockImplementation(async () =>
            Response.json({ success: true, data: { items: [item] } })
        );
        fetchMock.mockResolvedValue(
            sseResponse([
                {
                    event: 'filters',
                    data: {
                        vertical: 'venue',
                        params: { type: 'BAR' },
                        broadenedParams: { q: 'bar' },
                        intent: {}
                    }
                },
                { event: 'done', data: { conversationId: null } }
            ])
        );
        render(
            <ListingSearchChatPanel
                locale="es"
                apiUrl="http://localhost:3001"
                currentUrl="/es/comer-y-salir/"
                vertical="venue"
            />
        );

        // Act
        await ask('un bar');

        // Assert
        await screen.findByRole('list', { name: 'Adelanto de resultados' });
        expect(listFetch).toHaveBeenCalledTimes(1);
        expect(screen.queryByTestId('ai-search-broadened')).toBeNull();
        expect(screen.getByRole('link', { name: 'Ver todos' }).getAttribute('href')).toBe(
            '/es/comer-y-salir/?type=BAR'
        );
    });

    it('retries only once and offers the unfiltered listing when the broader search is empty too', async () => {
        // Arrange
        fetchMock.mockResolvedValue(
            sseResponse([
                {
                    event: 'filters',
                    data: {
                        vertical: 'venue',
                        params: { type: 'BAR' },
                        broadenedParams: { q: 'bar' },
                        intent: {}
                    }
                },
                { event: 'done', data: { conversationId: null } }
            ])
        );
        render(
            <ListingSearchChatPanel
                locale="es"
                apiUrl="http://localhost:3001"
                currentUrl="/es/comer-y-salir/"
                vertical="venue"
            />
        );

        // Act
        await ask('un bar');

        // Assert
        expect(await screen.findByText(/No encontramos resultados con estos filtros/)).toBeTruthy();
        expect(listFetch).toHaveBeenCalledTimes(2);
        const clearAll = screen.getByRole('link', {
            name: 'Limpiar filtros y ver todos los locales'
        });
        expect(clearAll.getAttribute('href')).toBe('/es/comer-y-salir/');
        expect(screen.queryByTestId('ai-search-broadened')).toBeNull();
    });

    it('reports a failed public listing request as an error, not as zero results', async () => {
        // Arrange
        listFetch.mockImplementation(async () => new Response('{}', { status: 500 }));
        fetchMock.mockResolvedValue(
            sseResponse([
                {
                    event: 'filters',
                    data: { vertical: 'venue', params: { type: 'BAR' }, intent: {} }
                },
                { event: 'done', data: { conversationId: null } }
            ])
        );
        render(
            <ListingSearchChatPanel
                locale="es"
                apiUrl="http://localhost:3001"
                currentUrl="/es/comer-y-salir/"
                vertical="venue"
            />
        );

        // Act
        await ask('Busco bares');

        // Assert
        const failure = await screen.findByText(/No pudimos cargar el adelanto/);
        expect(failure.getAttribute('role')).toBe('status');
        expect(screen.queryByText(/No encontramos resultados con estos filtros/)).toBeNull();
        expect(screen.getByRole('link', { name: 'Ver todos' })).toBeTruthy();
    });

    it('experience: echoes the accumulated slots on the next turn', async () => {
        // Arrange: a listed row, so the link keeps the filters.
        const item = { id: '1', slug: 'kayak', name: 'Kayak', type: 'BOAT_TRIP' };
        listFetch.mockImplementation(async () =>
            Response.json({ success: true, data: { items: [item] } })
        );
        fetchMock.mockImplementation(async () =>
            sseResponse([
                {
                    event: 'filters',
                    data: {
                        vertical: 'experience',
                        params: { type: 'BOAT_TRIP', maxPrice: 2000000 },
                        intent: { experienceType: 'BOAT_TRIP', maxPrice: 20000 },
                        confidence: 0.8
                    }
                },
                { event: 'token', data: { delta: 'Listo.' } },
                { event: 'done', data: { conversationId: null } }
            ])
        );
        render(
            <ListingSearchChatPanel
                locale="en"
                apiUrl="http://localhost:3001"
                currentUrl="/en/experiencias/"
                vertical="experience"
            />
        );

        // Act
        await ask('boat ride up to 20000 pesos', 'Message');
        await screen.findByTestId('ai-search-results-link');
        await ask('and in Colón', 'Message');
        await waitFor(() => expect(fetchMock).toHaveBeenCalledTimes(2));

        // Assert
        expect(screen.getByTestId('ai-search-results-link').getAttribute('href')).toBe(
            '/en/experiencias/?type=BOAT_TRIP&maxPrice=20000'
        );
        expect(sentBody(fetchMock, 1)).toMatchObject({
            vertical: 'experience',
            listingFilters: { experienceType: 'BOAT_TRIP', maxPrice: 20000 }
        });
    });

    it('keeps every request inside the schema history cap on a long conversation', async () => {
        // Arrange: every turn answers with filters + a reply, so the thread grows by 2.
        fetchMock.mockImplementation(async () =>
            sseResponse([
                {
                    event: 'filters',
                    data: {
                        vertical: 'venue',
                        params: { type: 'BAR' },
                        intent: { venueType: 'BAR' },
                        confidence: 0.9
                    }
                },
                { event: 'token', data: { delta: 'Ok.' } },
                { event: 'done', data: { conversationId: null } }
            ])
        );
        render(
            <ListingSearchChatPanel
                locale="es"
                apiUrl="http://localhost:3001"
                currentUrl="/es/comer-y-salir/"
                vertical="venue"
            />
        );

        // Act: the 16th turn would carry 31 messages untrimmed.
        for (let turn = 1; turn <= 16; turn += 1) {
            await ask(`pregunta ${turn}`);
            await waitFor(() => expect(fetchMock).toHaveBeenCalledTimes(turn));
            await waitFor(() =>
                expect(screen.getAllByTestId('ai-search-reply')).toHaveLength(turn)
            );
        }

        // Assert
        const last = sentBody(fetchMock, 15);
        const sent = last.messages as Array<{ role: string; content: string }>;
        expect(sent).toHaveLength(29);
        expect(sent[0]?.role).toBe('user');
        expect(sent.at(-1)).toEqual({ role: 'user', content: 'pregunta 16' });
        expect(last.listingFilters).toEqual({ venueType: 'BAR' });
        expect(AiSearchChatRequestSchema.safeParse(last).success).toBe(true);
    });

    it.each([
        ['es', 'Mensaje', 'No pude filtrar por: pet spa, Villa Imaginaria'],
        ['en', 'Message', "I couldn't filter by: pet spa, Villa Imaginaria"],
        ['pt', 'Mensagem', 'Não consegui filtrar por: pet spa, Villa Imaginaria']
    ] as const)('%s: tells the user which parts could not be applied', async (locale, label, text) => {
        // Arrange
        fetchMock.mockResolvedValue(
            sseResponse([
                {
                    event: 'filters',
                    data: {
                        vertical: 'venue',
                        params: { q: 'pizza' },
                        intent: { q: 'pizza' },
                        confidence: 0.7,
                        unappliedTerms: ['pet spa', 'Villa Imaginaria']
                    }
                },
                { event: 'token', data: { delta: 'Ok.' } },
                { event: 'done', data: { conversationId: null } }
            ])
        );
        render(
            <ListingSearchChatPanel
                locale={locale}
                apiUrl="http://localhost:3001"
                currentUrl={`/${locale}/comer-y-salir/`}
                vertical="venue"
            />
        );

        // Act
        await ask('pizza con pet spa en Villa Imaginaria', label);

        // Assert
        expect((await screen.findByTestId('ai-search-unapplied')).textContent).toBe(text);
    });

    it.each([
        ['es', 'Mensaje', 'No pude filtrar por: a, b y 3 más'],
        ['en', 'Message', "I couldn't filter by: a, b and 3 more"],
        ['pt', 'Mensagem', 'Não consegui filtrar por: a, b e mais 3']
    ] as const)('%s: says how many more terms were left out', async (locale, label, text) => {
        // Arrange
        fetchMock.mockResolvedValue(
            sseResponse([
                {
                    event: 'filters',
                    data: {
                        vertical: 'venue',
                        params: { q: 'pizza' },
                        intent: { q: 'pizza' },
                        unappliedTerms: ['a', 'b'],
                        unappliedTermsOmitted: 3
                    }
                },
                { event: 'token', data: { delta: 'Ok.' } },
                { event: 'done', data: { conversationId: null } }
            ])
        );
        render(
            <ListingSearchChatPanel
                locale={locale}
                apiUrl="http://localhost:3001"
                currentUrl={`/${locale}/comer-y-salir/`}
                vertical="venue"
            />
        );

        // Act
        await ask('pizza', label);

        // Assert
        expect((await screen.findByTestId('ai-search-unapplied')).textContent).toBe(text);
    });

    it('shows no unapplied notice when everything was applied', async () => {
        // Arrange
        fetchMock.mockResolvedValue(
            sseResponse([
                {
                    event: 'filters',
                    data: {
                        vertical: 'venue',
                        params: { type: 'BAR' },
                        intent: { venueType: 'BAR' }
                    }
                },
                { event: 'token', data: { delta: 'Ok.' } },
                { event: 'done', data: { conversationId: null } }
            ])
        );
        render(
            <ListingSearchChatPanel
                locale="es"
                apiUrl="http://localhost:3001"
                currentUrl="/es/comer-y-salir/"
                vertical="venue"
            />
        );

        // Act
        await ask('un bar');
        await screen.findByTestId('ai-search-results-link');

        // Assert
        expect(screen.queryByTestId('ai-search-unapplied')).toBeNull();
    });

    it('shows the vertical examples before the first turn', () => {
        // Arrange / Act
        render(
            <ListingSearchChatPanel
                locale="es"
                apiUrl="http://localhost:3001"
                currentUrl="/es/experiencias/"
                vertical="experience"
            />
        );

        // Assert
        expect(screen.getByText('Un paseo en lancha por el río')).toBeTruthy();
        expect(screen.queryByText('Cabaña para 4 personas con pileta')).toBeNull();
    });

    it('asks an anonymous visitor to log in and never calls the API', () => {
        // Arrange
        authState.authenticated = false;

        // Act
        render(
            <ListingSearchChatPanel
                locale="es"
                apiUrl="http://localhost:3001"
                currentUrl="/es/comer-y-salir/"
                vertical="venue"
            />
        );

        // Assert
        expect(screen.getByText('Iniciá sesión para buscar con IA')).toBeTruthy();
        expect(fetchMock).not.toHaveBeenCalled();
    });
});

describe('AiSearchEntry with a listing vertical', () => {
    it('shows the vertical placeholder and mounts the listing panel', async () => {
        // Arrange
        authState.authenticated = true;
        render(
            <AiSearchEntry
                locale="es"
                apiUrl="http://localhost:3001"
                currentUrl="/es/comer-y-salir/"
                listingVertical="venue"
            />
        );

        // Act
        const entry = screen.getByTestId('ai-search-entry');
        const placeholder = entry.textContent;
        fireEvent.click(entry);

        // Assert
        expect(placeholder).toContain('parrilla en Colón con opciones sin TACC');
        expect(await screen.findByText('Una parrilla económica en Colón')).toBeTruthy();
    });

    it('keeps the accommodation panel when no vertical is given', async () => {
        // Arrange
        render(
            <AiSearchEntry
                locale="es"
                apiUrl="http://localhost:3001"
                currentUrl="/es/alojamientos/"
            />
        );

        // Act
        fireEvent.click(screen.getByTestId('ai-search-entry'));

        // Assert
        expect(await screen.findByText('Cabaña para 4 personas con pileta')).toBeTruthy();
    });
});
