/**
 * @file SearchChatPanel.test.tsx
 * @description Component tests for the SearchChatPanel React island (SPEC-212 T-010,
 * HOS-3158 preview). Strategy: mock `useSearchChat` and `useListingPreview` at the
 * module level to inject controlled state and assert rendering / interaction.
 *
 * Coverage:
 * - Empty state, message history, streamed reply, thinking indicator, error banner
 * - The compact results PREVIEW (loading / ready with N / empty / error / see-all /
 *   type fallback notice / attraction conflict) — no full cards remain
 * - Composer interaction, reset, accessibility, low-confidence notice, onboarding
 */

import { fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import {
    SearchChatPanel,
    type SearchChatPanelProps
} from '../../src/components/ai-search/SearchChatPanel.client';

// ─── Module mocks ─────────────────────────────────────────────────────────────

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

vi.mock('../../src/components/ai-search/SearchChatPanel.module.css', () => ({
    default: new Proxy({} as Record<string, string>, {
        get: (_target, prop) => String(prop)
    })
}));

vi.mock('../../src/components/ai-search/SearchResultsPreview.module.css', () => ({
    default: new Proxy({} as Record<string, string>, {
        get: (_target, prop) => String(prop)
    })
}));

vi.mock('../../src/components/shared/feedback/Spinner.module.css', () => ({
    default: new Proxy({} as Record<string, string>, {
        get: (_target, prop) => String(prop)
    })
}));

vi.mock('@/lib/urls', () => ({
    buildUrl: ({ path }: { locale: string; path: string }) => `/es${path}`
}));

vi.mock('@/lib/ai-search/accommodation-results-href', () => ({
    buildAccommodationResultsHref: () => '/es/alojamientos/?q=cabana'
}));

// Centralised hook mock state.
const defaultHookReturn = {
    messages: [] as Array<{ role: 'user' | 'assistant'; content: string }>,
    currentFilters: null,
    lastSearchParams: null,
    hasSearched: false,
    currentReply: '',
    isStreaming: false,
    conversationId: null,
    confidence: null,
    nearbyDestinations: [] as Array<{ id: string; name: string; slug: string }>,
    attractionLocationConflict: null,
    lastTurnHadEntities: false,
    error: null,
    errorCode: null,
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
    INTENT_TO_PARAM_KEY: {
        accommodationType: 'type',
        amenitySlugs: 'amenities',
        featureSlugs: 'features',
        city: 'q'
    }
}));

// The preview hook is mocked: its return (state + effective href + type fallback)
// is controlled per test, so the panel's wiring is what is under test.
const mockUseListingPreview = vi.fn();

vi.mock('../../src/components/ai-search/useListingPreview', () => ({
    useListingPreview: (...args: unknown[]) => mockUseListingPreview(...args)
}));

// HOS-369 WB0-4: the panel resolves the session client-side via `useAccountPermissions`.
const mockReadCachedAuthMe = vi.fn();

vi.mock('@/lib/auth-cache', () => ({
    readCachedAuthMe: () => mockReadCachedAuthMe(),
    fetchAuthMe: () => new Promise(() => undefined),
    writeCachedAuthMe: () => undefined,
    resetInFlightAuthMe: () => undefined
}));

import { useSearchChat } from '../../src/components/ai-search/useSearchChat';
import { buildAuthSnapshot } from '../helpers/auth-session';
import { tFromCatalog } from '../helpers/i18n-catalog';

// ─── Helpers ──────────────────────────────────────────────────────────────────

interface PreviewItem {
    readonly href: string;
    readonly name: string;
    readonly detail: string;
    readonly imageUrl: string | null;
    readonly fallbackImageUrl: string;
}

interface PreviewResult {
    readonly state:
        | { readonly kind: 'idle' | 'loading' | 'error' }
        | { readonly kind: 'ready'; readonly items: readonly PreviewItem[] };
    readonly href: string | null;
    readonly typeFallback: readonly string[] | null;
}

const idlePreview = (): PreviewResult => ({
    state: { kind: 'idle' },
    href: null,
    typeFallback: null
});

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

function mockPreview(
    overrides: Partial<PreviewResult> & { readonly state: PreviewResult['state'] }
) {
    mockUseListingPreview.mockReturnValue({ href: null, typeFallback: null, ...overrides });
}

/** A ready preview item for the compact list. */
const previewItem = (name: string, id = name): PreviewItem => ({
    href: `/es/alojamientos/${id}/`,
    name,
    detail: 'Desde $50.000 / noche',
    imageUrl: null,
    fallbackImageUrl: '/assets/images/placeholder-accommodation.svg'
});

// ─── Tests ────────────────────────────────────────────────────────────────────

describe('SearchChatPanel', () => {
    beforeEach(() => {
        mockSend.mockClear();
        mockReset.mockClear();
        mockAbort.mockClear();
        mockUseListingPreview.mockReset();
        mockUseListingPreview.mockReturnValue(idlePreview());
        vi.mocked(useSearchChat).mockReturnValue({
            ...defaultHookReturn,
            send: mockSend,
            abort: mockAbort,
            reset: mockReset
        } as ReturnType<typeof useSearchChat>);
    });

    describe('Initial empty state', () => {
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

        it('renders no preview before a turn', () => {
            renderPanel();
            expect(screen.queryByTestId('ai-search-results')).not.toBeInTheDocument();
        });
    });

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
            mockHook({ messages: [{ role: 'user', content: 'hola' }] });
            renderPanel();
            expect(screen.getByRole('button', { name: /nueva conversación/i })).toBeInTheDocument();
        });

        it('renders markdown emphasis in a completed assistant message as HTML', () => {
            mockHook({
                messages: [{ role: 'assistant', content: 'Encontré **3 opciones** para vos.' }]
            });
            renderPanel();
            const reply = screen.getByTestId('ai-search-reply');
            expect(reply.innerHTML).toContain('<strong>3 opciones</strong>');
        });

        it('does NOT render markdown for a user message', () => {
            mockHook({ messages: [{ role: 'user', content: 'busco **algo** con pileta' }] });
            renderPanel();
            expect(screen.getByText('busco **algo** con pileta')).toBeInTheDocument();
        });
    });

    describe('Streaming reply', () => {
        it('renders streamed tokens when currentReply is non-empty and isStreaming', () => {
            mockHook({ isStreaming: true, currentReply: 'Aquí van las opciones' });
            renderPanel();
            expect(screen.getByText('Aquí van las opciones')).toBeInTheDocument();
        });

        it('thinking indicator is visible when isStreaming and currentReply is empty', () => {
            mockHook({ isStreaming: true, currentReply: '' });
            renderPanel();
            expect(screen.getByRole('status', { name: /pensando/i })).toBeInTheDocument();
        });

        it('thinking indicator is NOT shown when not streaming', () => {
            mockHook({ isStreaming: false, currentReply: '' });
            renderPanel();
            expect(screen.queryByRole('status', { name: /pensando/i })).not.toBeInTheDocument();
        });
    });

    describe('Results preview (HOS-3158)', () => {
        it('renders the loading state through the preview status line', () => {
            mockHook({ lastSearchParams: { q: 'cabana' } });
            mockPreview({ state: { kind: 'loading' }, href: '/es/alojamientos/?q=cabana' });
            renderPanel();
            expect(screen.getByTestId('ai-search-results')).toBeInTheDocument();
            expect(screen.getByRole('status').textContent).toBe(
                tFromCatalog('aiSearch.preview.loading')
            );
            expect(screen.getByTestId('ai-search-results-link')).toBeInTheDocument();
        });

        it('renders up to three preview links with the see-all link', () => {
            mockHook({ lastSearchParams: { q: 'cabana' } });
            mockPreview({
                state: {
                    kind: 'ready',
                    items: [previewItem('Casa A'), previewItem('Casa B'), previewItem('Casa C')]
                },
                href: '/es/alojamientos/?q=cabana'
            });
            renderPanel();
            const list = screen.getByRole('list', { name: tFromCatalog('aiSearch.preview.label') });
            expect(
                within(list)
                    .getAllByRole('link')
                    .map((l) => l.textContent)
            ).toEqual(['Casa A', 'Casa B', 'Casa C']);
            expect(screen.getByTestId('ai-search-results-link')).toHaveAttribute(
                'href',
                '/es/alojamientos/?q=cabana'
            );
        });

        it('renders fewer than three items when the listing has fewer', () => {
            mockHook({ lastSearchParams: { q: 'cabana' } });
            mockPreview({
                state: { kind: 'ready', items: [previewItem('Casa A')] },
                href: '/es/alojamientos/?q=cabana'
            });
            renderPanel();
            const list = screen.getByRole('list', { name: tFromCatalog('aiSearch.preview.label') });
            expect(within(list).getAllByRole('link')).toHaveLength(1);
        });

        it('announces an empty listing through the preview status and keeps see-all', () => {
            mockHook({ lastSearchParams: { q: 'cabana' } });
            mockPreview({
                state: { kind: 'ready', items: [] },
                href: '/es/alojamientos/?q=cabana'
            });
            renderPanel();
            expect(screen.getByRole('status').textContent).toBe(
                tFromCatalog('aiSearch.preview.empty')
            );
            expect(screen.getByTestId('ai-search-results-link')).toBeInTheDocument();
        });

        it('announces a failed preview and keeps see-all', () => {
            mockHook({ lastSearchParams: { q: 'cabana' } });
            mockPreview({ state: { kind: 'error' }, href: '/es/alojamientos/?q=cabana' });
            renderPanel();
            expect(screen.getByRole('status').textContent).toBe(
                tFromCatalog('aiSearch.preview.error')
            );
            expect(screen.getByTestId('ai-search-results-link')).toBeInTheDocument();
        });

        it('each preview link has a distinct accessible name', () => {
            mockHook({ lastSearchParams: { q: 'cabana' } });
            mockPreview({
                state: { kind: 'ready', items: [previewItem('Casa A'), previewItem('Casa B')] },
                href: '/es/alojamientos/?q=cabana'
            });
            renderPanel();
            expect(screen.getByRole('link', { name: 'Casa A' })).toBeInTheDocument();
            expect(screen.getByRole('link', { name: 'Casa B' })).toBeInTheDocument();
            expect(screen.getByRole('link', { name: 'Ver todos' })).toBeInTheDocument();
        });

        it('shows the type-fallback notice and points see-all at the relaxed href (Decision B)', () => {
            mockHook({ lastSearchParams: { q: 'cabana', type: 'HOUSE' } });
            mockPreview({
                state: { kind: 'ready', items: [previewItem('Casa A')] },
                href: '/es/alojamientos/?q=cabana',
                typeFallback: ['HOUSE']
            });
            renderPanel();
            const notice = screen.getByTestId('ai-search-type-fallback-notice');
            expect(notice).toHaveTextContent('No encontramos alojamientos de tipo Casa');
            expect(screen.getByTestId('ai-search-results-link')).toHaveAttribute(
                'href',
                '/es/alojamientos/?q=cabana'
            );
        });

        it('renders the conflict empty state with NO see-all link (Decision A)', () => {
            mockHook({
                hasSearched: true,
                lastSearchParams: {},
                attractionLocationConflict: { attractionSlugs: ['sede_carnaval'] }
            });
            renderPanel();
            expect(screen.getByTestId('ai-search-results-empty')).toBeInTheDocument();
            expect(screen.queryByTestId('ai-search-results-link')).not.toBeInTheDocument();
            expect(
                screen.queryByRole('list', { name: tFromCatalog('aiSearch.preview.label') })
            ).not.toBeInTheDocument();
        });

        it('does NOT render the results block before a turn or on an uninterpreted turn', () => {
            mockHook({ lastSearchParams: null });
            renderPanel();
            expect(screen.queryByTestId('ai-search-results')).not.toBeInTheDocument();
        });
    });

    describe('Error banner', () => {
        it('renders the error banner when error is set', () => {
            mockHook({ error: 'El servicio no está disponible.' });
            renderPanel();
            expect(screen.getByRole('alert')).toBeInTheDocument();
        });

        it('does NOT render the error banner when error is null', () => {
            mockHook({ error: null });
            renderPanel();
            expect(screen.queryByRole('alert')).not.toBeInTheDocument();
        });
    });

    describe('Composer interaction', () => {
        it('submitting the form calls send with the input text', async () => {
            renderPanel();
            const input = screen.getByRole('textbox');
            fireEvent.change(input, { target: { value: 'cabaña para 4' } });
            fireEvent.submit(input.closest('form')!);
            await waitFor(() => expect(mockSend).toHaveBeenCalledWith('cabaña para 4'));
        });

        it('pressing Enter (without Shift) submits the form', async () => {
            renderPanel();
            const input = screen.getByRole('textbox');
            fireEvent.change(input, { target: { value: 'pileta y wifi' } });
            fireEvent.keyDown(input, { key: 'Enter', shiftKey: false });
            await waitFor(() => expect(mockSend).toHaveBeenCalledWith('pileta y wifi'));
        });

        it('pressing Shift+Enter does NOT submit', () => {
            renderPanel();
            const input = screen.getByRole('textbox');
            fireEvent.change(input, { target: { value: 'multi\nline' } });
            fireEvent.keyDown(input, { key: 'Enter', shiftKey: true });
            expect(mockSend).not.toHaveBeenCalled();
        });

        it('does NOT call send when the draft is whitespace only', () => {
            renderPanel();
            const input = screen.getByRole('textbox');
            fireEvent.change(input, { target: { value: '   ' } });
            fireEvent.submit(input.closest('form')!);
            expect(mockSend).not.toHaveBeenCalled();
        });

        it('replaces the send button with a Stop button while streaming', () => {
            mockHook({ isStreaming: true });
            renderPanel();
            expect(
                screen.queryByRole('button', { name: /enviar mensaje/i })
            ).not.toBeInTheDocument();
            expect(screen.getByRole('button', { name: /detener/i })).toBeInTheDocument();
        });

        it('textarea is disabled while isStreaming', () => {
            mockHook({ isStreaming: true });
            renderPanel();
            expect(screen.getByRole('textbox')).toBeDisabled();
        });
    });

    describe('Reset button', () => {
        it('clicking reset calls the hook reset function', () => {
            mockHook({ messages: [{ role: 'user', content: 'hola' }] });
            renderPanel();
            fireEvent.click(screen.getByRole('button', { name: /nueva conversación/i }));
            expect(mockReset).toHaveBeenCalledOnce();
        });
    });

    describe('Accessibility', () => {
        it('the message region has aria-live="polite"', () => {
            renderPanel();
            expect(document.querySelector('[aria-live="polite"]')).not.toBeNull();
        });

        it('the textarea has an accessible label', () => {
            renderPanel();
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
        it('hides the chat input and shows login links when not authenticated', () => {
            renderPanel({ isAuthenticated: false });
            expect(screen.queryByRole('textbox')).not.toBeInTheDocument();
            expect(screen.getAllByRole('link').length).toBeGreaterThanOrEqual(1);
        });

        it('renders the chat composer when authenticated', () => {
            renderPanel({ isAuthenticated: true });
            expect(screen.getByRole('textbox')).toBeInTheDocument();
        });

        it('no longer accepts isAuthenticated — removed from SearchChatPanelProps', () => {
            // @ts-expect-error — isAuthenticated was removed; session is resolved client-side.
            const props: SearchChatPanelProps = {
                locale: 'es',
                apiUrl: 'http://localhost:3001',
                currentUrl: 'http://localhost:4321/es/alojamientos',
                isAuthenticated: false
            };
            expect(props.locale).toBe('es');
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
    });

    describe('Results vs uninterpreted turn (HOS-983)', () => {
        it('uninterpreted turn with fallback results: hides the preview panel', () => {
            mockHook({
                confidence: 0.9,
                lastTurnHadEntities: false,
                hasSearched: true,
                lastSearchParams: { q: 'cabana' }
            });
            mockPreview({
                state: { kind: 'ready', items: [previewItem('Casa A')] },
                href: '/es/alojamientos/?q=cabana'
            });
            renderPanel();
            expect(screen.getByTestId('ai-search-low-confidence')).toBeInTheDocument();
            expect(screen.queryByTestId('ai-search-results')).not.toBeInTheDocument();
        });

        it('low confidence but a filter reached the search: keeps the preview', () => {
            mockHook({
                confidence: 0.2,
                lastTurnHadEntities: true,
                hasSearched: true,
                currentFilters: { hasPool: true },
                lastSearchParams: { hasPool: true }
            });
            mockPreview({
                state: { kind: 'ready', items: [previewItem('Casa A')] },
                href: '/es/alojamientos/?hasPool=true'
            });
            renderPanel();
            expect(screen.getByTestId('ai-search-low-confidence')).toBeInTheDocument();
            expect(screen.getByTestId('ai-search-results')).toBeInTheDocument();
        });
    });

    describe('Classified error copy (SPEC-265 C3)', () => {
        it('maps a 429 status to the rate-limit copy', () => {
            mockHook({ error: 'HTTP 429', errorStatus: 429 });
            renderPanel();
            expect(screen.getByTestId('ai-search-error').textContent).toContain(
                'Demasiadas búsquedas'
            );
        });

        it('maps a 5xx status to the service-error copy', () => {
            mockHook({ error: 'HTTP 503', errorStatus: 503 });
            renderPanel();
            expect(screen.getByTestId('ai-search-error').textContent).toContain(
                'El servicio no está disponible'
            );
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
    });

    describe('Filter chips wired to applied params (HOS-111 T-006)', () => {
        it('passes the hook lastSearchParams through to ActiveFilterChips as appliedParams', () => {
            mockHook({
                currentFilters: { maxGuests: 4, minGuests: 4 },
                lastSearchParams: { minGuests: 4 }
            });
            renderPanel();
            const chips = screen.getAllByRole('listitem');
            expect(chips).toHaveLength(1);
            expect(chips[0].textContent).toContain('minGuests');
        });

        it('renders no chips at all when lastSearchParams applies none of the intent', () => {
            mockHook({ currentFilters: { maxGuests: 6 }, lastSearchParams: {} });
            renderPanel();
            expect(screen.queryAllByRole('listitem')).toHaveLength(0);
        });
    });

    describe('State-aware composer placeholder (HOS-111 T-007)', () => {
        it('shows the initial onboarding placeholder before any search has run', () => {
            mockHook({ hasSearched: false });
            renderPanel();
            expect(screen.getByRole('textbox')).toHaveAttribute(
                'placeholder',
                'Ej.: cabaña con pileta'
            );
        });

        it('shows the has-results refinement placeholder once the preview has a match', () => {
            mockHook({ lastSearchParams: { q: 'cabana' }, hasSearched: true });
            mockPreview({
                state: { kind: 'ready', items: [previewItem('Casa A')] },
                href: '/es/alojamientos/?q=cabana'
            });
            renderPanel();
            expect(screen.getByRole('textbox')).toHaveAttribute(
                'placeholder',
                'Afiná tu búsqueda: sumá precio, características, o pedí destinos cercanos'
            );
        });

        it('shows the no-results placeholder once the preview resolved to zero matches', () => {
            mockHook({ lastSearchParams: { q: 'cabana' }, hasSearched: true });
            mockPreview({
                state: { kind: 'ready', items: [] },
                href: '/es/alojamientos/?q=cabana'
            });
            renderPanel();
            expect(screen.getByRole('textbox')).toHaveAttribute(
                'placeholder',
                'No encontré nada con esos filtros. Probá quitando alguno o buscá en destinos cercanos.'
            );
        });
    });
});
