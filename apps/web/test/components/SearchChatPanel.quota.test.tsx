/**
 * @file SearchChatPanel.quota.test.tsx
 * @description The monthly AI search quota in the search panel (HOS-2674).
 *
 * Starts with the AC-4.3 regression: a `403 LIMIT_REACHED` used to fall through
 * to the raw API message (the English "Limit reached"). The panel must show the
 * translated at-limit text instead. Runs against the real es copy.
 */

import { act, render, screen, waitFor } from '@testing-library/react';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { buildAuthSnapshot } from '../helpers/auth-session';

const mockGetMine = vi.fn();
const mockPlans = vi.fn();
const mockReadCachedAuthMe = vi.fn();
const mockFetchAuthMe = vi.fn();
const mockSearchChat = vi.fn();

vi.mock('@/lib/api/endpoints-protected-ai-usage', () => ({
    aiUsageApi: { getMine: (...args: unknown[]) => mockGetMine(...args) }
}));
vi.mock('@/lib/billing/fetch-plans', () => ({ fetchPublicPlans: () => mockPlans() }));
vi.mock('@/lib/auth-cache', () => ({
    readCachedAuthMe: () => mockReadCachedAuthMe(),
    fetchAuthMe: () => mockFetchAuthMe(),
    writeCachedAuthMe: () => undefined,
    resetInFlightAuthMe: () => undefined
}));
vi.mock('../../src/components/ai-search/useSearchChat', () => ({
    useSearchChat: (...args: unknown[]) => mockSearchChat(...args),
    INTENT_TO_PARAM_KEY: {}
}));

import { SearchChatPanel } from '../../src/components/ai-search/SearchChatPanel.client';

const PROPS = {
    locale: 'es' as const,
    apiUrl: 'http://localhost:3001',
    currentUrl: '/es/alojamientos/'
};

const PERIOD = {
    startsAt: '2026-11-01T03:00:00.000Z',
    resetsAt: '2026-12-01T03:00:00.000Z',
    timeZone: 'America/Argentina/Buenos_Aires'
} as const;

const usage = (search: unknown) => ({
    ok: true,
    data: {
        period: PERIOD,
        tourist: { chat: { kind: 'unlimited', used: 0 }, search }
    }
});
const metered = (used: number, limit: number) => ({
    kind: 'metered',
    used,
    limit,
    remaining: Math.max(0, limit - used)
});

const chatHook = (overrides: Record<string, unknown> = {}) => ({
    messages: [],
    currentFilters: null,
    lastSearchParams: null,
    results: [],
    resultsLoading: false,
    hasSearched: false,
    currentReply: '',
    isStreaming: false,
    conversationId: null,
    confidence: null,
    nearbyDestinations: [],
    lastTurnHadEntities: false,
    error: null,
    errorStatus: null,
    errorCode: null,
    send: vi.fn(),
    removeFilter: vi.fn(),
    abort: vi.fn(),
    reset: vi.fn(),
    ...overrides
});

const limitRefusal = () =>
    chatHook({ error: 'Limit reached', errorStatus: null, errorCode: 'LIMIT_REACHED' });

describe('SearchChatPanel monthly quota (HOS-2674)', () => {
    beforeEach(() => {
        vi.clearAllMocks();
        mockReadCachedAuthMe.mockReturnValue(buildAuthSnapshot({ isAuthenticated: true }));
        mockFetchAuthMe.mockReturnValue(new Promise(() => undefined));
        mockSearchChat.mockReturnValue(chatHook());
        mockPlans.mockResolvedValue({
            ok: true,
            plans: [
                {
                    id: 'fixture-gold',
                    vertical: 'tourist',
                    slug: 'fixture-gold',
                    name: 'Fixture Gold',
                    isActive: true,
                    billingOptions: { monthly: 'm', annual: null },
                    monthlyPriceArs: 5000,
                    entitlements: [],
                    sortOrder: 1,
                    limits: { max_ai_search_per_month: 99 }
                }
            ]
        });
    });

    describe('403 LIMIT_REACHED mapping (AC-4.3 regression)', () => {
        it('should render the translated at-limit text with the date, never the raw API message', async () => {
            // Arrange
            mockGetMine.mockResolvedValue(usage(metered(20, 20)));
            mockSearchChat.mockReturnValue(limitRefusal());

            // Act
            render(<SearchChatPanel {...PROPS} />);

            // Assert
            const banner = await screen.findByTestId('ai-search-error');
            await waitFor(() =>
                expect(banner.textContent).toContain(
                    'Usaste tus 20 búsquedas con IA de este mes. Se renuevan el 1 de diciembre.'
                )
            );
            expect(screen.queryByText('Limit reached')).toBeNull();
        });

        it('should fall back to the calendar-month message when the balance is unknown', async () => {
            // Arrange
            mockGetMine.mockResolvedValue({ ok: false, error: { status: 500, message: 'x' } });
            mockSearchChat.mockReturnValue(limitRefusal());

            // Act
            render(<SearchChatPanel {...PROPS} />);

            // Assert
            const banner = await screen.findByTestId('ai-search-error');
            expect(banner.textContent).toContain(
                'Alcanzaste el límite de búsquedas con IA de este mes calendario.'
            );
            expect(screen.queryByText('Limit reached')).toBeNull();
        });

        it('should keep the 429 and 5xx mapping unchanged', async () => {
            // Arrange
            mockGetMine.mockResolvedValue(usage(metered(1, 20)));
            mockSearchChat.mockReturnValue(chatHook({ error: 'x', errorStatus: 429 }));

            // Act
            const { rerender } = render(<SearchChatPanel {...PROPS} />);

            // Assert
            expect((await screen.findByTestId('ai-search-error')).textContent).toContain(
                'Demasiadas búsquedas'
            );
            mockSearchChat.mockReturnValue(chatHook({ error: 'x', errorStatus: 503 }));
            rerender(<SearchChatPanel {...PROPS} />);
            expect(screen.getByTestId('ai-search-error').textContent).toContain(
                'El servicio no está disponible'
            );
        });

        it('should still show the raw message for other errors', async () => {
            // Arrange
            mockGetMine.mockResolvedValue(usage(metered(1, 20)));
            mockSearchChat.mockReturnValue(
                chatHook({ error: 'Something else', errorCode: 'MODERATION_BLOCKED' })
            );

            // Act
            render(<SearchChatPanel {...PROPS} />);

            // Assert
            expect((await screen.findByTestId('ai-search-error')).textContent).toBe(
                'Something else'
            );
        });
    });

    describe('search counter', () => {
        it('should show 15 of 20 left with the renewal date on mount', async () => {
            // Arrange
            mockGetMine.mockResolvedValue(usage(metered(5, 20)));

            // Act
            render(<SearchChatPanel {...PROPS} />);

            // Assert
            expect(
                await screen.findByText('Te quedan 15 de 20 búsquedas con IA este mes')
            ).toBeTruthy();
            expect(
                screen.getByText('Se renueva el 1 de diciembre (mes calendario, hora de Argentina)')
            ).toBeTruthy();
            expect(mockGetMine).toHaveBeenCalledWith({ scope: 'tourist' });
        });

        it('should highlight the near-limit state and name the catalog plan', async () => {
            // Arrange
            mockGetMine.mockResolvedValue(usage(metered(16, 20)));

            // Act
            render(<SearchChatPanel {...PROPS} />);

            // Assert
            expect(
                await screen.findByText(
                    'Con Fixture Gold tenés más búsquedas con IA cada mes calendario.'
                )
            ).toBeTruthy();
            expect(screen.getByTestId('ai-quota-counter').getAttribute('data-state')).toBe(
                'near-limit'
            );
        });

        it('should show nothing for an unlimited balance', async () => {
            // Arrange
            mockGetMine.mockResolvedValue(usage({ kind: 'unlimited', used: 4 }));

            // Act
            render(<SearchChatPanel {...PROPS} />);

            // Assert
            await waitFor(() => expect(mockGetMine).toHaveBeenCalled());
            expect(screen.queryByTestId('ai-quota-counter')).toBeNull();
        });

        it('should show the plan message and disable the composer for limit 0', async () => {
            // Arrange
            mockGetMine.mockResolvedValue(usage(metered(0, 0)));

            // Act
            render(<SearchChatPanel {...PROPS} />);

            // Assert
            expect(
                await screen.findByText('Tu plan actual no incluye búsquedas con IA.')
            ).toBeTruthy();
            expect(screen.queryByText(/Te quedan|Te queda/)).toBeNull();
            expect(screen.getByRole('textbox')).toBeDisabled();
        });

        it('should disable the composer at the limit', async () => {
            // Arrange
            mockGetMine.mockResolvedValue(usage(metered(20, 20)));

            // Act
            render(<SearchChatPanel {...PROPS} />);

            // Assert
            await screen.findByText(/Usaste tus 20 búsquedas con IA/);
            expect(screen.getByRole('textbox')).toBeDisabled();
        });

        it('should show no counter and keep the panel usable when the endpoint fails', async () => {
            // Arrange
            mockGetMine.mockRejectedValue(new Error('offline'));

            // Act
            render(<SearchChatPanel {...PROPS} />);

            // Assert
            await waitFor(() => expect(mockGetMine).toHaveBeenCalled());
            expect(screen.queryByTestId('ai-quota-counter')).toBeNull();
            expect(screen.getByRole('textbox')).not.toBeDisabled();
        });

        it('should refresh the counter when a turn completes', async () => {
            // Arrange
            mockGetMine.mockResolvedValueOnce(usage(metered(5, 20)));
            mockSearchChat.mockReturnValue(chatHook({ isStreaming: true }));
            const { rerender } = render(<SearchChatPanel {...PROPS} />);
            await screen.findByText('Te quedan 15 de 20 búsquedas con IA este mes');
            mockGetMine.mockResolvedValueOnce(usage(metered(6, 20)));

            // Act
            mockSearchChat.mockReturnValue(chatHook({ isStreaming: false }));
            await act(async () => {
                rerender(<SearchChatPanel {...PROPS} />);
            });

            // Assert
            expect(
                await screen.findByText('Te quedan 14 de 20 búsquedas con IA este mes')
            ).toBeTruthy();
            expect(mockGetMine).toHaveBeenCalledTimes(2);
        });

        it('should show the login CTA and never call the endpoint for a guest', async () => {
            // Arrange
            mockReadCachedAuthMe.mockReturnValue(null);
            mockFetchAuthMe.mockResolvedValue(buildAuthSnapshot({ isAuthenticated: false }));

            // Act
            render(<SearchChatPanel {...PROPS} />);

            // Assert
            expect(await screen.findByText('Iniciá sesión para buscar con IA')).toBeTruthy();
            expect(mockGetMine).not.toHaveBeenCalled();
        });
    });
});
