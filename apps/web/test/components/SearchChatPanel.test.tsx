/**
 * @file SearchChatPanel.test.tsx
 * @description Component tests for the SearchChatPanel React island (SPEC-212 T-010).
 *
 * Strategy: mock `useSearchChat` at the module level to inject controlled state
 * and assert rendering / interaction. This keeps tests fast and deterministic
 * — no real SSE streams or fetch calls.
 *
 * Coverage:
 * - Initial empty state renders placeholder text
 * - Renders completed message history (user + assistant bubbles)
 * - Renders streamed tokens when `currentReply` is non-empty and `isStreaming`
 * - Shows thinking indicator when `isStreaming` and `currentReply` is empty
 * - Shows results grid when `results` is non-empty
 * - Shows skeleton when `resultsLoading` is true
 * - `resultsLoading` + `isStreaming` simultaneously (D-9) — both states visible
 * - Shows error banner when `error` is set
 * - Typing into the textarea updates local draft
 * - Submitting the form calls `send` with the draft text
 * - Enter (without Shift) submits the form
 * - Send button is disabled when `isStreaming` is true
 * - Reset button calls `reset`
 */

import { fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import {
    SearchChatPanel,
    type SearchChatPanelProps
} from '../../src/components/ai-search/SearchChatPanel.client';

// ─── Module mocks ─────────────────────────────────────────────────────────────

// Mock i18n — resolves against the real `es` catalog — see the helper's file docblock for
// why a `fallback ?? key` mock stopped working after HOS-616.
vi.mock('@/lib/i18n', async () => {
    const { tFromCatalog } = await import('../helpers/i18n-catalog');
    return {
        createTranslations: (_locale: string) => ({
            t: tFromCatalog,
            tPlural: (key: string, count: number, params?: Record<string, unknown>) =>
                `${key} ${Object.values({ ...params, count })
                    .map(String)
                    .join(' ')}`
        })
    };
});

// Mock CSS module — return class name strings so className assertions work.
vi.mock('../../src/components/ai-search/SearchChatPanel.module.css', () => ({
    default: new Proxy({} as Record<string, string>, {
        get: (_target, prop) => String(prop)
    })
}));

vi.mock('../../src/components/shared/feedback/Spinner.module.css', () => ({
    default: new Proxy({} as Record<string, string>, {
        get: (_target, prop) => String(prop)
    })
}));

// Mock buildUrl — return a predictable href for test assertions.
vi.mock('@/lib/urls', () => ({
    buildUrl: ({ path }: { locale: string; path: string }) => `/es${path}`
}));

// Centralised mock state — replaced per-test via `mockUseSearchChat`.
const defaultHookReturn = {
    messages: [] as Array<{ role: 'user' | 'assistant'; content: string }>,
    currentFilters: null,
    lastSearchParams: null,
    typeFallback: null as ReadonlyArray<string> | null,
    results: [] as Array<{
        id: string;
        slug: string;
        name: string;
        type: string;
        media: null;
        price: null;
        averageRating: 0;
        reviewsCount: 0;
        cityDestination: null;
    }>,
    resultsLoading: false,
    hasSearched: false,
    currentReply: '',
    isStreaming: false,
    conversationId: null,
    confidence: null,
    nearbyDestinations: [] as Array<{ id: string; name: string; slug: string }>,
    lastTurnHadEntities: false,
    error: null,
    errorStatus: null,
    send: vi.fn(),
    removeFilter: vi.fn(),
    abort: vi.fn(),
    reset: vi.fn()
};

const mockSend = vi.fn();
const mockReset = vi.fn();
const mockAbort = vi.fn();

vi.mock('../../src/components/ai-search/useSearchChat', () => ({
    useSearchChat: vi.fn(() => ({
        ...defaultHookReturn,
        send: mockSend,
        abort: mockAbort,
        reset: mockReset
    })),
    // ActiveFilterChips (rendered for real, not mocked, by SearchChatPanel)
    // imports this map directly from useSearchChat — the mock must re-export
    // it so that import doesn't fail.
    INTENT_TO_PARAM_KEY: {
        accommodationType: 'type',
        amenitySlugs: 'amenities',
        featureSlugs: 'features'
    }
}));

// HOS-369 WB0-4: the panel resolves the session client-side via
// `useAccountPermissions`, which reads `auth-cache`. See test/helpers/auth-session.ts.
const mockReadCachedAuthMe = vi.fn();

vi.mock('@/lib/auth-cache', () => ({
    readCachedAuthMe: () => mockReadCachedAuthMe(),
    fetchAuthMe: () => new Promise(() => undefined),
    writeCachedAuthMe: () => undefined,
    resetInFlightAuthMe: () => undefined
}));

// Import after mocks are set up.
import { useSearchChat } from '../../src/components/ai-search/useSearchChat';
import { buildAuthSnapshot } from '../helpers/auth-session';
import { tFromCatalog } from '../helpers/i18n-catalog';

// ─── Helpers ──────────────────────────────────────────────────────────────────

/**
 * Render the panel for a signed-in visitor by default.
 *
 * `isAuthenticated` is no longer a prop — it arranges the session the panel
 * resolves. An authenticated snapshot is applied synchronously inside the
 * hook's mount effect, so callers can assert immediately after rendering.
 */
function renderPanel({
    isAuthenticated = true,
    ...props
}: Partial<SearchChatPanelProps> & { readonly isAuthenticated?: boolean } = {}) {
    mockReadCachedAuthMe.mockReturnValue(buildAuthSnapshot({ isAuthenticated }));
    return render(
        <SearchChatPanel
            locale="es"
            apiUrl="http://localhost:3001"
            currentUrl="http://localhost:4321/es/alojamientos"
            {...props}
        />
    );
}

function mockHook(overrides: Partial<typeof defaultHookReturn>) {
    vi.mocked(useSearchChat).mockReturnValue({
        ...defaultHookReturn,
        send: mockSend,
        abort: mockAbort,
        reset: mockReset,
        ...overrides
    } as ReturnType<typeof useSearchChat>);
}

// ─── Tests ────────────────────────────────────────────────────────────────────

describe('SearchChatPanel', () => {
    beforeEach(() => {
        mockSend.mockClear();
        mockReset.mockClear();
        mockAbort.mockClear();
        // Reset hook to default state before each test.
        vi.mocked(useSearchChat).mockReturnValue({
            ...defaultHookReturn,
            send: mockSend,
            abort: mockAbort,
            reset: mockReset
        } as ReturnType<typeof useSearchChat>);
    });

    // ── Initial empty state ─────────────────────────────────────────────────

    describe('Initial empty state', () => {
        // HOS-111 T-001: the panel used to render its own "Búsqueda
        // conversacional" heading, duplicating the drawer's "Búsqueda
        // inteligente" title. The panel no longer owns a title at all — the
        // drawer wrapper (AiSearchEntry) is the single source of the visible
        // heading now.
        it('does NOT render its own heading (unified into the drawer header, HOS-111 T-001)', () => {
            renderPanel();
            expect(screen.queryByText('Búsqueda conversacional')).not.toBeInTheDocument();
            expect(screen.queryAllByRole('heading')).toHaveLength(0);
        });

        it('renders empty-state message before first turn', () => {
            renderPanel();
            expect(
                screen.getByText(
                    'Hacé tu primera pregunta y te ayudo a encontrar el alojamiento ideal.'
                )
            ).toBeInTheDocument();
        });

        it('renders the message textarea', () => {
            renderPanel();
            expect(screen.getByRole('textbox')).toBeInTheDocument();
        });

        it('renders the send button', () => {
            renderPanel();
            expect(screen.getByRole('button', { name: /enviar mensaje/i })).toBeInTheDocument();
        });

        it('does NOT render the reset button when there are no messages', () => {
            renderPanel();
            expect(
                screen.queryByRole('button', { name: /nueva conversación/i })
            ).not.toBeInTheDocument();
        });
    });

    // ── Message history ─────────────────────────────────────────────────────

    describe('Message history', () => {
        it('renders user and assistant bubbles from messages array', () => {
            mockHook({
                messages: [
                    { role: 'user', content: 'Cabaña con pileta' },
                    { role: 'assistant', content: 'Encontré varias opciones.' }
                ]
            });
            renderPanel();
            expect(screen.getByText('Cabaña con pileta')).toBeInTheDocument();
            expect(screen.getByText('Encontré varias opciones.')).toBeInTheDocument();
        });

        it('shows reset button when there are messages', () => {
            mockHook({
                messages: [{ role: 'user', content: 'hola' }]
            });
            renderPanel();
            expect(screen.getByRole('button', { name: /nueva conversación/i })).toBeInTheDocument();
        });

        it('does NOT show empty-state when messages exist', () => {
            mockHook({
                messages: [{ role: 'user', content: 'busco algo' }]
            });
            renderPanel();
            expect(
                screen.queryByText(
                    'Hacé tu primera pregunta y te ayudo a encontrar el alojamiento ideal.'
                )
            ).not.toBeInTheDocument();
        });

        // ── Assistant markdown rendering (bug fix) ──────────────────────────
        //
        // Regression coverage: assistant replies used to render as a plain
        // React text child, so markdown markers (**bold**) showed up
        // literally instead of being interpreted.

        it('renders markdown emphasis in a completed assistant message as HTML, not literal asterisks', () => {
            mockHook({
                messages: [{ role: 'assistant', content: 'Encontré **3 opciones** para vos.' }]
            });
            renderPanel();
            const reply = screen.getByTestId('ai-search-reply');
            expect(reply.innerHTML).toContain('<strong>3 opciones</strong>');
            expect(reply.textContent).not.toContain('**');
        });

        it('does NOT render markdown for a user message (kept as plain text)', () => {
            mockHook({
                messages: [{ role: 'user', content: 'busco **algo** con pileta' }]
            });
            renderPanel();
            // The literal asterisks must survive untouched for user bubbles.
            expect(screen.getByText('busco **algo** con pileta')).toBeInTheDocument();
        });
    });

    // ── Streaming reply ─────────────────────────────────────────────────────

    describe('Streaming reply', () => {
        it('renders streamed tokens when currentReply is non-empty and isStreaming', () => {
            mockHook({
                isStreaming: true,
                currentReply: 'Aquí van las opciones que encontr'
            });
            renderPanel();
            expect(screen.getByText('Aquí van las opciones que encontr')).toBeInTheDocument();
        });

        it('does NOT render an assistant bubble when currentReply is empty', () => {
            mockHook({
                isStreaming: true,
                currentReply: ''
            });
            renderPanel();
            // When currentReply is empty the streaming bubble must not be shown.
            // The thinking indicator (role=status) is shown instead, but no bubble.
            const bubbles = document.querySelectorAll('.assistantBubble');
            expect(bubbles.length).toBe(0);
        });

        it('thinking indicator is visible when isStreaming and currentReply is empty', () => {
            mockHook({
                isStreaming: true,
                currentReply: ''
            });
            renderPanel();
            expect(screen.getByRole('status', { name: /pensando/i })).toBeInTheDocument();
        });

        it('thinking indicator is NOT shown when currentReply has content', () => {
            mockHook({
                isStreaming: true,
                currentReply: 'algo'
            });
            renderPanel();
            expect(screen.queryByRole('status', { name: /pensando/i })).not.toBeInTheDocument();
        });

        it('thinking indicator is NOT shown when not streaming', () => {
            mockHook({ isStreaming: false, currentReply: '' });
            renderPanel();
            expect(screen.queryByRole('status', { name: /pensando/i })).not.toBeInTheDocument();
        });

        it('renders markdown emphasis in the live-streamed reply as HTML, not literal asterisks', () => {
            mockHook({
                isStreaming: true,
                currentReply: 'Aquí tenés **algunas opciones**'
            });
            renderPanel();
            const bubble = document.querySelector('.streaming');
            expect(bubble?.innerHTML).toContain('<strong>algunas opciones</strong>');
        });
    });

    // ── Results grid ────────────────────────────────────────────────────────

    describe('Results grid', () => {
        const mockResults = [
            {
                id: 'acc-1',
                slug: 'cabana-rio',
                name: 'Cabaña Río Verde',
                type: 'CABIN',
                media: null,
                price: { price: 500000, currency: 'ARS' },
                averageRating: 4.5,
                reviewsCount: 12,
                cityDestination: { id: 'd1', name: 'Concepción del Uruguay' }
            },
            {
                id: 'acc-2',
                slug: 'hotel-centro',
                name: 'Hotel Centro',
                type: 'HOTEL',
                media: null,
                price: null,
                averageRating: 0,
                reviewsCount: 0,
                cityDestination: null
            }
        ];

        it('renders result cards when results is non-empty', () => {
            mockHook({ results: mockResults as ReturnType<typeof useSearchChat>['results'] });
            renderPanel();
            expect(screen.getByText('Cabaña Río Verde')).toBeInTheDocument();
            expect(screen.getByText('Hotel Centro')).toBeInTheDocument();
        });

        it('renders result card links pointing to detail pages', () => {
            mockHook({ results: mockResults as ReturnType<typeof useSearchChat>['results'] });
            renderPanel();
            const link = screen.getByRole('link', { name: /Cabaña Río Verde/ });
            expect(link).toHaveAttribute('href', '/es/alojamientos/cabana-rio/');
        });

        it('renders price for accommodations that have one', () => {
            mockHook({ results: [mockResults[0]] as ReturnType<typeof useSearchChat>['results'] });
            renderPanel();
            // Price is formatted; just check "Desde" label appears
            expect(screen.getByText(/desde/i)).toBeInTheDocument();
        });

        it('renders consult-price label for accommodations without price', () => {
            mockHook({ results: [mockResults[1]] as ReturnType<typeof useSearchChat>['results'] });
            renderPanel();
            expect(screen.getByText('Consultar precio')).toBeInTheDocument();
        });

        // ── Compact card + overlaid badges (HOS-111 T-002) ──────────────────

        it('renders the type badge overlaid on the photo, not in a separate meta row', () => {
            mockHook({ results: [mockResults[0]] as ReturnType<typeof useSearchChat>['results'] });
            renderPanel();
            // Compared against the catalog, not a literal: HOS-616 removed the
            // inline `'CABIN'` fallback this used to render.
            expect(screen.getByTestId('ai-search-result-type-badge')).toHaveTextContent(
                tFromCatalog('common.enums.accommodationType.cabin', 'CABIN')
            );
        });

        it('renders a single star + numeric rating badge overlaid on the photo', () => {
            mockHook({ results: [mockResults[0]] as ReturnType<typeof useSearchChat>['results'] });
            renderPanel();
            const badge = screen.getByTestId('ai-search-result-rating-badge');
            // Single numeric value — no repeated star glyphs.
            expect(badge.textContent).toContain('4.5');
            expect(badge.textContent?.match(/★/g)?.length ?? 0).toBeLessThanOrEqual(1);
        });

        it('does NOT render a rating badge when the accommodation has no rating', () => {
            mockHook({ results: [mockResults[1]] as ReturnType<typeof useSearchChat>['results'] });
            renderPanel();
            expect(screen.queryByTestId('ai-search-result-rating-badge')).not.toBeInTheDocument();
        });

        it('applies the compact card layout class', () => {
            mockHook({ results: [mockResults[0]] as ReturnType<typeof useSearchChat>['results'] });
            renderPanel();
            const link = screen.getByRole('link', { name: /Cabaña Río Verde/ });
            expect(link.className).toContain('resultCardCompact');
        });

        it('does NOT render results section when results is empty and not loading and no search has run', () => {
            mockHook({ results: [], resultsLoading: false, hasSearched: false });
            renderPanel();
            expect(screen.queryByText('Resultados')).not.toBeInTheDocument();
        });

        // ── Zero-results empty state (bug fix) ──────────────────────────────
        //
        // Regression coverage: previously `showResults` only considered
        // `results.length > 0 || resultsLoading`, so a completed search with
        // ZERO matches (resultsLoading false, results empty, hasSearched
        // true) rendered nothing at all — the drawer looked exactly like the
        // "never searched" empty state, and the `resultsEmpty` copy was
        // unreachable dead code.

        it('renders the results section with an empty-state message once a search has run and matched zero results', () => {
            mockHook({ results: [], resultsLoading: false, hasSearched: true });
            renderPanel();
            expect(screen.getByTestId('ai-search-results')).toBeInTheDocument();
            expect(screen.getByTestId('ai-search-results-empty')).toBeInTheDocument();
        });

        it('says the requested type had no matches when the results are a type fallback (HOS-3016)', () => {
            mockHook({
                results: mockResults as ReturnType<typeof useSearchChat>['results'],
                hasSearched: true,
                typeFallback: ['HOUSE']
            });
            renderPanel();
            const notice = screen.getByTestId('ai-search-type-fallback-notice');
            expect(notice).toHaveTextContent('No encontramos alojamientos de tipo Casa');
            expect(notice).toHaveTextContent('opciones parecidas');
        });

        it('shows no fallback notice for a normal result set (HOS-3016)', () => {
            mockHook({
                results: mockResults as ReturnType<typeof useSearchChat>['results'],
                hasSearched: true
            });
            renderPanel();
            expect(screen.queryByTestId('ai-search-type-fallback-notice')).not.toBeInTheDocument();
        });

        it('does NOT render the zero-results empty state before any search has run', () => {
            mockHook({ results: [], resultsLoading: false, hasSearched: false });
            renderPanel();
            expect(screen.queryByTestId('ai-search-results-empty')).not.toBeInTheDocument();
        });

        it('does NOT render the zero-results empty state while a search is still loading', () => {
            mockHook({ results: [], resultsLoading: true, hasSearched: true });
            renderPanel();
            expect(screen.queryByTestId('ai-search-results-empty')).not.toBeInTheDocument();
        });

        it('prefers the results grid over the empty state once results arrive after hasSearched is true', () => {
            mockHook({
                results: mockResults as ReturnType<typeof useSearchChat>['results'],
                resultsLoading: false,
                hasSearched: true
            });
            renderPanel();
            expect(screen.queryByTestId('ai-search-results-empty')).not.toBeInTheDocument();
            expect(screen.getByText('Cabaña Río Verde')).toBeInTheDocument();
        });

        // ── Results surface background (HOS-111 T-003) ──────────────────────

        it('applies the resultsSurface background class to the results container', () => {
            mockHook({ results: mockResults as ReturnType<typeof useSearchChat>['results'] });
            renderPanel();
            expect(screen.getByTestId('ai-search-results').className).toContain('resultsSurface');
        });

        // ── Prominent results count (HOS-111 T-004) ──────────────────────────

        describe('Prominent results count', () => {
            it('renders the count matching the number of results', () => {
                mockHook({ results: mockResults as ReturnType<typeof useSearchChat>['results'] });
                renderPanel();
                expect(screen.getByTestId('ai-search-results-count')).toHaveTextContent('2');
            });

            it('updates the count when the results array length changes', () => {
                mockHook({
                    results: [mockResults[0]] as ReturnType<typeof useSearchChat>['results']
                });
                const { rerender } = renderPanel();
                expect(screen.getByTestId('ai-search-results-count')).toHaveTextContent('1');

                mockHook({ results: mockResults as ReturnType<typeof useSearchChat>['results'] });
                rerender(
                    <SearchChatPanel
                        locale="es"
                        apiUrl="http://localhost:3001"
                        currentUrl="http://localhost:4321/es/alojamientos"
                    />
                );
                expect(screen.getByTestId('ai-search-results-count')).toHaveTextContent('2');
            });

            it('does NOT render the count while results are loading', () => {
                mockHook({ resultsLoading: true, results: [] });
                renderPanel();
                expect(screen.queryByTestId('ai-search-results-count')).not.toBeInTheDocument();
            });
        });

        // ── HOS-111 T-014: nearby destinations indicator (G-9) ─────────────────

        describe('Nearby destinations indicator', () => {
            it('renders the included destination names when nearbyDestinations is non-empty', () => {
                mockHook({
                    nearbyDestinations: [
                        { id: 'dest-1', name: 'Pueblo Liebig', slug: 'pueblo-liebig' },
                        { id: 'dest-2', name: 'San José', slug: 'san-jose' },
                        {
                            id: 'dest-3',
                            name: 'Concepción del Uruguay',
                            slug: 'concepcion-del-uruguay'
                        }
                    ]
                });
                renderPanel();
                const indicator = screen.getByTestId('ai-search-nearby-destinations');
                expect(indicator).toHaveTextContent('Pueblo Liebig');
                expect(indicator).toHaveTextContent('San José');
                expect(indicator).toHaveTextContent('Concepción del Uruguay');
            });

            it('does NOT render the indicator when nearbyDestinations is empty (normal, non-expanded turn)', () => {
                mockHook({ nearbyDestinations: [] });
                renderPanel();
                expect(
                    screen.queryByTestId('ai-search-nearby-destinations')
                ).not.toBeInTheDocument();
            });
        });

        // ── Bug #8 regression: multi-column grid vs empty-state (HOS-111 T-008) ──
        //
        // Confirmed diagnosis (per spec §6): the "2 columns → 1 column" report
        // was never a `.resultsGrid` CSS regression — it was the empty-state
        // paragraph (full-width, not a grid at all) rendering on a 0-result
        // refinement and reading as "the grid collapsed". These two tests lock
        // in the distinction: >1 result always renders the real grid; 0
        // results always renders the (visually distinct, T-003) empty-state
        // card — never the other way around.

        describe('Bug #8 regression — grid vs empty-state distinction', () => {
            it('renders a real multi-item <ul> grid (not the empty-state) when there is more than one result', () => {
                mockHook({
                    results: mockResults as ReturnType<typeof useSearchChat>['results'],
                    resultsLoading: false,
                    hasSearched: true
                });
                renderPanel();
                const grid = screen.getByRole('list', { name: /resultados encontrados/i });
                expect(grid.className).toContain('resultsGrid');
                expect(within(grid).getAllByRole('listitem')).toHaveLength(2);
                expect(screen.queryByTestId('ai-search-results-empty')).not.toBeInTheDocument();
            });

            it('renders the empty-state card (not a 1-column grid) when a refinement matches zero results', () => {
                mockHook({ results: [], resultsLoading: false, hasSearched: true });
                renderPanel();
                expect(
                    screen.queryByRole('list', { name: /resultados encontrados/i })
                ).not.toBeInTheDocument();
                expect(screen.getByTestId('ai-search-results-empty')).toBeInTheDocument();
            });
        });
    });

    // ── Results loading skeleton ────────────────────────────────────────────

    describe('Results loading skeleton', () => {
        it('renders skeleton when resultsLoading is true', () => {
            mockHook({ resultsLoading: true });
            renderPanel();
            expect(
                screen.getByRole('status', { name: /buscando alojamientos/i })
            ).toBeInTheDocument();
        });

        it('renders skeleton AND streaming state simultaneously (D-9)', () => {
            mockHook({
                isStreaming: true,
                currentReply: 'Buscando',
                resultsLoading: true
            });
            renderPanel();
            // Streamed reply visible
            expect(screen.getByText('Buscando')).toBeInTheDocument();
            // Skeleton visible
            expect(
                screen.getByRole('status', { name: /buscando alojamientos/i })
            ).toBeInTheDocument();
        });

        it('does NOT render skeleton when resultsLoading is false', () => {
            mockHook({ resultsLoading: false, results: [] });
            renderPanel();
            expect(
                screen.queryByRole('status', { name: /buscando alojamientos/i })
            ).not.toBeInTheDocument();
        });
    });

    // ── Error banner ────────────────────────────────────────────────────────

    describe('Error banner', () => {
        it('renders the error banner when error is set', () => {
            mockHook({ error: 'El servicio no está disponible.' });
            renderPanel();
            expect(screen.getByRole('alert')).toBeInTheDocument();
            expect(screen.getByText('El servicio no está disponible.')).toBeInTheDocument();
        });

        it('does NOT render the error banner when error is null', () => {
            mockHook({ error: null });
            renderPanel();
            expect(screen.queryByRole('alert')).not.toBeInTheDocument();
        });
    });

    // ── Composer interaction ─────────────────────────────────────────────────

    describe('Composer interaction', () => {
        it('typing into the textarea updates the draft', () => {
            renderPanel();
            const input = screen.getByRole('textbox');
            fireEvent.change(input, { target: { value: 'cabaña para 4' } });
            expect(input).toHaveValue('cabaña para 4');
        });

        it('submitting the form calls send with the input text', async () => {
            renderPanel();
            const input = screen.getByRole('textbox');
            fireEvent.change(input, { target: { value: 'cabaña para 4' } });
            fireEvent.submit(input.closest('form')!);
            await waitFor(() => {
                expect(mockSend).toHaveBeenCalledWith('cabaña para 4');
            });
        });

        it('pressing Enter (without Shift) submits the form', async () => {
            renderPanel();
            const input = screen.getByRole('textbox');
            fireEvent.change(input, { target: { value: 'pileta y wifi' } });
            fireEvent.keyDown(input, { key: 'Enter', shiftKey: false });
            await waitFor(() => {
                expect(mockSend).toHaveBeenCalledWith('pileta y wifi');
            });
        });

        it('pressing Shift+Enter does NOT submit', () => {
            renderPanel();
            const input = screen.getByRole('textbox');
            fireEvent.change(input, { target: { value: 'multi\nline' } });
            fireEvent.keyDown(input, { key: 'Enter', shiftKey: true });
            expect(mockSend).not.toHaveBeenCalled();
        });

        it('clears the input after submission', async () => {
            renderPanel();
            const input = screen.getByRole('textbox');
            fireEvent.change(input, { target: { value: 'algo' } });
            fireEvent.submit(input.closest('form')!);
            await waitFor(() => {
                expect(input).toHaveValue('');
            });
        });

        it('does NOT call send when the draft is whitespace only', () => {
            renderPanel();
            const input = screen.getByRole('textbox');
            fireEvent.change(input, { target: { value: '   ' } });
            fireEvent.submit(input.closest('form')!);
            expect(mockSend).not.toHaveBeenCalled();
        });

        it('replaces the send button with a Stop button while streaming (SPEC-265 C1)', () => {
            mockHook({ isStreaming: true });
            renderPanel();
            // The send button is gone during streaming...
            expect(
                screen.queryByRole('button', { name: /enviar mensaje/i })
            ).not.toBeInTheDocument();
            // ...replaced by a Stop button that aborts the stream.
            expect(screen.getByRole('button', { name: /detener/i })).toBeInTheDocument();
        });

        it('textarea is disabled while isStreaming', () => {
            mockHook({ isStreaming: true });
            renderPanel();
            expect(screen.getByRole('textbox')).toBeDisabled();
        });
    });

    // ── Reset button ────────────────────────────────────────────────────────

    describe('Reset button', () => {
        it('clicking reset calls the hook reset function', () => {
            mockHook({
                messages: [{ role: 'user', content: 'hola' }]
            });
            renderPanel();
            fireEvent.click(screen.getByRole('button', { name: /nueva conversación/i }));
            expect(mockReset).toHaveBeenCalledOnce();
        });
    });

    // ── Accessibility ────────────────────────────────────────────────────────

    describe('Accessibility', () => {
        it('the message region has aria-live="polite"', () => {
            renderPanel();
            const liveRegion = document.querySelector('[aria-live="polite"]');
            expect(liveRegion).not.toBeNull();
        });

        it('the textarea has an accessible label', () => {
            renderPanel();
            // The label text is exactly "Mensaje" (fallback key for 'aiSearch.chat.inputLabel').
            // Use exact:true to avoid matching the send button aria-label "Enviar mensaje".
            expect(screen.getByLabelText('Mensaje', { exact: true })).toBeInTheDocument();
        });

        it('the panel root has an accessible aria-label', () => {
            renderPanel();
            expect(
                screen.getByRole('region', { name: /panel de búsqueda conversacional/i })
            ).toBeInTheDocument();
        });
    });

    describe('auth gate (anonymous)', () => {
        it('hides the chat input and shows login/register links when not authenticated', () => {
            renderPanel({ isAuthenticated: false });

            // The chat composer must not render for anonymous users.
            expect(screen.queryByRole('textbox')).not.toBeInTheDocument();
            expect(
                screen.queryByRole('button', { name: /enviar mensaje/i })
            ).not.toBeInTheDocument();

            // The login CTA renders login + register links instead.
            expect(screen.getAllByRole('link').length).toBeGreaterThanOrEqual(1);
        });

        it('renders the chat composer when authenticated', () => {
            renderPanel({ isAuthenticated: true });
            expect(screen.getByRole('textbox')).toBeInTheDocument();
        });

        it('no longer accepts isAuthenticated — removed from SearchChatPanelProps (HOS-369 WB0-5)', () => {
            // Assert — this only typechecks if the field is gone. If a future
            // change resurrects it, `@ts-expect-error` starts reporting an
            // unused-directive error and typecheck fails.
            // @ts-expect-error — isAuthenticated was removed; session is resolved client-side via useAccountPermissions.
            const props: SearchChatPanelProps = {
                locale: 'es',
                apiUrl: 'http://localhost:3001',
                currentUrl: 'http://localhost:4321/es/alojamientos',
                isAuthenticated: false
            };
            expect(props.locale).toBe('es');
        });

        it('renders the chat for a signed-in visitor — state comes only from the session, never a prop', () => {
            // HOS-369 WB0-4: cached anonymous HTML served to a reader who has a
            // session. Before this, AI search silently disappeared for them.
            // There is no prop left that could disagree with that session.
            mockReadCachedAuthMe.mockReturnValue(buildAuthSnapshot({ isAuthenticated: true }));
            render(
                <SearchChatPanel
                    locale="es"
                    apiUrl="http://localhost:3001"
                    currentUrl="http://localhost:4321/es/alojamientos"
                />
            );

            expect(screen.getByRole('textbox')).toBeInTheDocument();
        });
    });

    // ── Send button spinner (SPEC-228 T-021) ─────────────────────────────────

    describe('Send button spinner replaces ⏳ (SPEC-228 T-021)', () => {
        it('does NOT show ⏳ on the send button when idle', () => {
            renderPanel();
            expect(document.body.textContent).not.toContain('⏳');
        });

        it('does NOT show ⏳ on the send button when streaming', () => {
            mockHook({ isStreaming: true });
            renderPanel();
            expect(document.body.textContent).not.toContain('⏳');
        });

        it('shows the Stop button (with no ⏳ emoji) while streaming', () => {
            // SPEC-265 C1 replaced the streaming "Enviando" spinner button with a
            // Stop button. The SPEC-228 intent (never use the ⏳ emoji) still holds.
            mockHook({ isStreaming: true });
            renderPanel();
            const stopBtn = screen.getByRole('button', { name: /detener/i });
            expect(stopBtn).toBeInTheDocument();
            expect(stopBtn.textContent).not.toContain('⏳');
        });

        it('shows the up-arrow (↑) on the send button when not streaming', () => {
            renderPanel();
            const sendBtn = screen.getByRole('button', { name: /enviar mensaje/i });
            expect(sendBtn.textContent).toContain('↑');
        });
    });

    // ── SPEC-265: controls, transparency & onboarding ────────────────────────

    describe('Char counter (SPEC-265 C2)', () => {
        it('renders the char counter referencing the 500 cap', () => {
            renderPanel();
            const counter = screen.getByTestId('ai-search-char-count');
            expect(counter).toBeInTheDocument();
            expect(counter.textContent).toContain('/500');
        });
    });

    describe('Stop streaming (SPEC-265 C1)', () => {
        it('clicking Stop calls the hook abort function', () => {
            mockHook({ isStreaming: true });
            renderPanel();
            fireEvent.click(screen.getByRole('button', { name: /detener/i }));
            expect(mockAbort).toHaveBeenCalledOnce();
        });
    });

    describe('Low-confidence notice (SPEC-265 A2)', () => {
        it('shows the notice when confidence is below threshold', () => {
            mockHook({ confidence: 0.2, lastTurnHadEntities: true });
            renderPanel();
            expect(screen.getByTestId('ai-search-low-confidence')).toBeInTheDocument();
        });

        it('shows the notice when entities are empty even with high confidence', () => {
            mockHook({ confidence: 0.95, lastTurnHadEntities: false });
            renderPanel();
            expect(screen.getByTestId('ai-search-low-confidence')).toBeInTheDocument();
        });

        it('hides the notice when confidence is high and entities were extracted', () => {
            mockHook({ confidence: 0.95, lastTurnHadEntities: true });
            renderPanel();
            expect(screen.queryByTestId('ai-search-low-confidence')).not.toBeInTheDocument();
        });

        it('does not trip the notice when chips are cleared on a good turn', () => {
            // Regression: lastTurnHadEntities is a snapshot of the turn, so an
            // empty currentFilters (all chips removed) must NOT show the notice.
            mockHook({ confidence: 0.9, lastTurnHadEntities: true, currentFilters: null });
            renderPanel();
            expect(screen.queryByTestId('ai-search-low-confidence')).not.toBeInTheDocument();
        });

        it('hides the notice while streaming', () => {
            mockHook({ confidence: 0.1, isStreaming: true });
            renderPanel();
            expect(screen.queryByTestId('ai-search-low-confidence')).not.toBeInTheDocument();
        });
    });

    describe('Results vs uninterpreted turn (HOS-983)', () => {
        const twoResults = [1, 2].map((n) => ({
            id: `acc-${n}`,
            slug: `acc-${n}`,
            name: `Alojamiento ${n}`,
            type: 'CABIN',
            media: null,
            price: null,
            averageRating: 0 as const,
            reviewsCount: 0 as const,
            cityDestination: null
        }));

        it('interpreted turn with results: shows the results and no notice', () => {
            mockHook({
                confidence: 0.9,
                lastTurnHadEntities: true,
                hasSearched: true,
                results: twoResults
            });
            renderPanel();
            expect(screen.getByTestId('ai-search-results-count')).toHaveTextContent('2');
            expect(screen.queryByTestId('ai-search-low-confidence')).not.toBeInTheDocument();
        });

        it('uninterpreted turn with fallback (unfiltered) results: hides the results panel', () => {
            mockHook({
                confidence: 0.9,
                lastTurnHadEntities: false,
                hasSearched: true,
                results: twoResults
            });
            renderPanel();
            expect(screen.getByTestId('ai-search-low-confidence')).toBeInTheDocument();
            expect(screen.queryByTestId('ai-search-results')).not.toBeInTheDocument();
            expect(screen.queryByTestId('ai-search-results-count')).not.toBeInTheDocument();
        });

        it('uninterpreted turn with no results: shows the notice only, no empty-state card', () => {
            mockHook({
                confidence: 0.9,
                lastTurnHadEntities: false,
                hasSearched: true,
                results: []
            });
            renderPanel();
            expect(screen.getByTestId('ai-search-low-confidence')).toBeInTheDocument();
            expect(screen.queryByTestId('ai-search-results')).not.toBeInTheDocument();
            expect(screen.queryByTestId('ai-search-results-empty')).not.toBeInTheDocument();
        });

        it('low confidence but a filter reached the search: keeps the filtered results', () => {
            mockHook({
                confidence: 0.2,
                lastTurnHadEntities: true,
                hasSearched: true,
                currentFilters: { hasPool: true },
                lastSearchParams: { page: 1, pageSize: 20, hasPool: true },
                results: twoResults
            });
            renderPanel();
            expect(screen.getByTestId('ai-search-low-confidence')).toBeInTheDocument();
            expect(screen.getByTestId('ai-search-results-count')).toHaveTextContent('2');
        });

        it('low confidence and the extracted entity never reached the search: hides the catalog', () => {
            // Intent carries an entity (so lastTurnHadEntities is true) but the
            // mapper forwarded none of it: params are pagination-only, i.e. the
            // plain catalog. Reading intent instead of params would keep it.
            mockHook({
                confidence: 0.2,
                lastTurnHadEntities: true,
                hasSearched: true,
                currentFilters: { hasPool: true },
                lastSearchParams: { page: 1, pageSize: 20 },
                results: twoResults
            });
            renderPanel();
            expect(screen.getByTestId('ai-search-low-confidence')).toBeInTheDocument();
            expect(screen.queryByTestId('ai-search-results')).not.toBeInTheDocument();
        });

        it('uninterpreted turn while still streaming: keeps the catalog hidden (no flash before done)', () => {
            mockHook({
                confidence: 0.9,
                lastTurnHadEntities: false,
                hasSearched: true,
                isStreaming: true,
                results: twoResults
            });
            renderPanel();
            expect(screen.queryByTestId('ai-search-results')).not.toBeInTheDocument();
            expect(screen.queryByTestId('ai-search-low-confidence')).not.toBeInTheDocument();
        });

        it('resets the composer placeholder on an uninterpreted turn instead of the has-results hint', () => {
            mockHook({
                confidence: 0.9,
                lastTurnHadEntities: false,
                hasSearched: true,
                results: twoResults
            });
            renderPanel();
            const textarea = screen.getByRole('textbox') as HTMLTextAreaElement;
            expect(textarea.placeholder).toBe('Ej.: cabaña con pileta');
            expect(textarea.placeholder).not.toMatch(/afiná tu búsqueda/i);
        });

        it('keeps the has-results placeholder when the turn was interpreted', () => {
            mockHook({
                confidence: 0.9,
                lastTurnHadEntities: true,
                hasSearched: true,
                results: twoResults
            });
            renderPanel();
            const textarea = screen.getByRole('textbox') as HTMLTextAreaElement;
            expect(textarea.placeholder).toMatch(/afiná tu búsqueda/i);
        });
    });

    describe('Classified error copy (SPEC-265 C3)', () => {
        it('maps a 429 status to the rate-limit copy', () => {
            mockHook({ error: 'HTTP 429', errorStatus: 429 });
            renderPanel();
            const banner = screen.getByTestId('ai-search-error');
            expect(banner.textContent).toContain('Demasiadas búsquedas');
            expect(banner.textContent).not.toContain('HTTP 429');
        });

        it('maps a 5xx status to the service-error copy', () => {
            mockHook({ error: 'HTTP 503', errorStatus: 503 });
            renderPanel();
            const banner = screen.getByTestId('ai-search-error');
            expect(banner.textContent).toContain('El servicio no está disponible');
        });

        it('falls back to the raw error message for unclassified statuses', () => {
            mockHook({ error: 'boom', errorStatus: 400 });
            renderPanel();
            expect(screen.getByTestId('ai-search-error').textContent).toContain('boom');
        });
    });

    describe('Onboarding example chips (SPEC-265 B1)', () => {
        it('renders clickable example chips in the empty state', () => {
            renderPanel();
            const examples = screen.getByTestId('ai-search-examples');
            expect(within(examples).getAllByRole('button').length).toBeGreaterThan(0);
        });

        it('clicking an example chip sends that query', () => {
            renderPanel();
            const examples = screen.getByTestId('ai-search-examples');
            fireEvent.click(within(examples).getAllByRole('button')[0]);
            expect(mockSend).toHaveBeenCalledOnce();
        });

        it('prepends a type-specific example when pageType is set', () => {
            renderPanel({ pageType: 'CABIN' });
            const examples = screen.getByTestId('ai-search-examples');
            // The type-specific example key is prepended to the generic pool.
            expect(within(examples).getAllByRole('button')[0].textContent).toContain(
                tFromCatalog('aiSearch.examples.typeCabin')
            );
        });
    });

    // ── Chips derive from applied params, not raw intent (HOS-111 T-006 / AC-6) ──

    describe('Filter chips wired to applied params (HOS-111 T-006)', () => {
        it('passes the hook lastSearchParams through to ActiveFilterChips as appliedParams', () => {
            // maxGuests is present in the raw intent but the mapper never
            // forwards it (min-only guest semantics) — lastSearchParams
            // reflects that by omitting it entirely.
            mockHook({
                currentFilters: { maxGuests: 4, minGuests: 4 },
                lastSearchParams: { minGuests: 4 }
            });
            renderPanel();
            // Only the applied (minGuests) chip renders; maxGuests is suppressed.
            const chips = screen.getAllByRole('listitem');
            expect(chips).toHaveLength(1);
            expect(chips[0].textContent).toContain('minGuests');
        });

        it('renders no chips at all when lastSearchParams applies none of the extracted intent', () => {
            mockHook({
                currentFilters: { maxGuests: 6 },
                lastSearchParams: {}
            });
            renderPanel();
            expect(screen.queryAllByRole('listitem')).toHaveLength(0);
        });
    });

    // ── State-aware composer placeholder (HOS-111 T-007 / OQ-5) ─────────────

    describe('State-aware composer placeholder (HOS-111 T-007)', () => {
        it('shows the initial onboarding placeholder before any search has run', () => {
            mockHook({ results: [], hasSearched: false, resultsLoading: false });
            renderPanel();
            expect(screen.getByRole('textbox')).toHaveAttribute(
                'placeholder',
                'Ej.: cabaña con pileta'
            );
        });

        it('shows the has-results refinement placeholder once there is at least one match', () => {
            mockHook({
                results: [{ id: 'acc-1' }] as ReturnType<typeof useSearchChat>['results'],
                hasSearched: true,
                resultsLoading: false
            });
            renderPanel();
            expect(screen.getByRole('textbox')).toHaveAttribute(
                'placeholder',
                'Afiná tu búsqueda: sumá precio, características, o pedí destinos cercanos'
            );
        });

        it('shows the no-results placeholder once a completed search matched zero results', () => {
            mockHook({ results: [], hasSearched: true, resultsLoading: false });
            renderPanel();
            expect(screen.getByRole('textbox')).toHaveAttribute(
                'placeholder',
                'No encontré nada con esos filtros. Probá quitando alguno o buscá en destinos cercanos.'
            );
        });

        it('keeps the initial placeholder while a search is still loading (not yet zero-confirmed)', () => {
            mockHook({ results: [], hasSearched: true, resultsLoading: true });
            renderPanel();
            expect(screen.getByRole('textbox')).toHaveAttribute(
                'placeholder',
                'Ej.: cabaña con pileta'
            );
        });
    });
});
