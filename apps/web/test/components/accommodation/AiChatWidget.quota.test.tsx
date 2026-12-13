/**
 * @file AiChatWidget.quota.test.tsx
 * @description The monthly AI quota in the listing chat (HOS-2674): the counter,
 * its refresh, the at-limit and limit-0 states, and the owner-limit refusal.
 * Runs against the real es copy (no i18n mock), so a missing key fails here.
 */

import { act, render, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { buildAuthSnapshot } from '../../helpers/auth-session';

const mockGetMine = vi.fn();
const mockChat = vi.fn();
const mockPlans = vi.fn();
const mockOpenContact = vi.fn();
const mockReadCachedAuthMe = vi.fn();
const mockFetchAuthMe = vi.fn();
const mockTrack = vi.fn();

vi.mock('@/lib/api/endpoints-protected-ai-usage', () => ({
    aiUsageApi: { getMine: (...args: unknown[]) => mockGetMine(...args) }
}));
vi.mock('@/lib/analytics/umami-client', () => ({
    trackEvent: (...args: unknown[]) => mockTrack(...args)
}));
vi.mock('@/lib/billing/fetch-plans', () => ({ fetchPublicPlans: () => mockPlans() }));
vi.mock('@/hooks/use-listing-chat-plan', () => ({ useListingChatPlan: () => undefined }));
vi.mock('@/hooks/useAccommodationChat', () => ({
    useAccommodationChat: (...args: unknown[]) => mockChat(...args)
}));
vi.mock('@/lib/listing-contact/listing-contact-events', () => ({
    openListingContactPanel: (...args: unknown[]) => mockOpenContact(...args)
}));
vi.mock('@/lib/auth-cache', () => ({
    readCachedAuthMe: () => mockReadCachedAuthMe(),
    fetchAuthMe: () => mockFetchAuthMe(),
    writeCachedAuthMe: () => undefined,
    resetInFlightAuthMe: () => undefined
}));
vi.mock('@/components/shared/feedback/Spinner.module.css', () => ({
    default: new Proxy({} as Record<string, string>, { get: (_t, prop) => String(prop) })
}));
vi.mock('@/components/shared/feedback/LoadingButton.module.css', () => ({
    default: new Proxy({} as Record<string, string>, { get: (_t, prop) => String(prop) })
}));

import { AiChatWidget } from '../../../src/components/accommodation/AiChatWidget';

const PERIOD = {
    startsAt: '2026-11-01T03:00:00.000Z',
    resetsAt: '2026-12-01T03:00:00.000Z',
    timeZone: 'America/Argentina/Buenos_Aires'
} as const;

const usage = (used: number, limit: number) => ({
    ok: true,
    data: {
        period: PERIOD,
        tourist: {
            chat: { kind: 'metered', used, limit, remaining: Math.max(0, limit - used) },
            search: { kind: 'unlimited', used: 0 }
        }
    }
});

const chatState = (
    overrides: Partial<{
        status: string;
        errorCode: string | null;
        errorMessage: string | null;
    }> = {}
) => ({
    state: {
        messages: [],
        currentAssistantContent: '',
        hasPartialContent: false,
        conversationId: null,
        status: 'idle',
        errorMessage: null,
        errorCode: null,
        showPriceDisclaimer: false,
        ...overrides
    },
    send: vi.fn(),
    abort: vi.fn(),
    reset: vi.fn()
});

const PROPS = {
    entityType: 'accommodation' as const,
    entityId: '550e8400-e29b-41d4-a716-446655440000',
    locale: 'es' as const,
    apiUrl: 'http://localhost:3001'
};

async function openPanel(props: Partial<typeof PROPS & { canConsult: boolean }> = {}) {
    const user = userEvent.setup({ delay: null });
    const view = render(
        <AiChatWidget
            {...PROPS}
            {...props}
        />
    );
    await user.click(
        await screen.findByRole('button', { name: /Preguntarle a la IA sobre este alojamiento/ })
    );
    return { user, ...view };
}

describe('AiChatWidget monthly quota (HOS-2674)', () => {
    beforeEach(() => {
        vi.clearAllMocks();
        mockReadCachedAuthMe.mockReturnValue(buildAuthSnapshot({ isAuthenticated: true }));
        mockFetchAuthMe.mockReturnValue(new Promise(() => undefined));
        mockChat.mockReturnValue(chatState());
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
                    limits: { max_ai_chat_consumer_per_month: 99 }
                }
            ]
        });
    });

    it('should fetch the usage once and show the counter for a signed-in viewer', async () => {
        // Arrange
        mockGetMine.mockResolvedValue(usage(3, 10));

        // Act
        await openPanel();

        // Assert
        expect(await screen.findByText('Te quedan 7 de 10 consultas de IA este mes')).toBeTruthy();
        expect(
            screen.getByText('Se renueva el 1 de diciembre (mes calendario, hora de Argentina)')
        ).toBeTruthy();
        expect(mockGetMine).toHaveBeenCalledTimes(1);
        expect(mockGetMine).toHaveBeenCalledWith({ scope: 'tourist' });
    });

    it('should not call the usage endpoint for a guest, and show the guest upsell', async () => {
        // Arrange
        mockReadCachedAuthMe.mockReturnValue(null);
        mockFetchAuthMe.mockResolvedValue(buildAuthSnapshot({ isAuthenticated: false }));

        // Act
        await openPanel();

        // Assert
        expect(await screen.findByTestId('ai-chat-guest-upsell')).toBeTruthy();
        expect(mockGetMine).not.toHaveBeenCalled();
    });

    it('should refresh the counter after the stream finishes', async () => {
        // Arrange
        mockGetMine.mockResolvedValueOnce(usage(3, 10));
        const { rerender } = await openPanel();
        await screen.findByText('Te quedan 7 de 10 consultas de IA este mes');
        mockGetMine.mockResolvedValueOnce(usage(4, 10));

        // Act: the turn streams, then completes with `done`.
        mockChat.mockReturnValue(chatState({ status: 'streaming' }));
        rerender(<AiChatWidget {...PROPS} />);
        mockChat.mockReturnValue(chatState({ status: 'idle' }));
        rerender(<AiChatWidget {...PROPS} />);

        // Assert
        expect(await screen.findByText('Te quedan 6 de 10 consultas de IA este mes')).toBeTruthy();
        expect(mockGetMine).toHaveBeenCalledTimes(2);
    });

    it('should show no counter and keep the chat usable when the endpoint fails', async () => {
        // Arrange
        mockGetMine.mockResolvedValue({ ok: false, error: { status: 500, message: 'boom' } });

        // Act
        await openPanel();

        // Assert
        await waitFor(() => expect(mockGetMine).toHaveBeenCalled());
        expect(screen.queryByTestId('ai-quota-counter')).toBeNull();
        expect(screen.queryByText(/accommodations\.aiChat\./)).toBeNull();
        expect(screen.getByRole('textbox')).not.toBeDisabled();
    });

    it('should show nothing for an unlimited balance', async () => {
        // Arrange
        mockGetMine.mockResolvedValue({
            ok: true,
            data: {
                period: PERIOD,
                tourist: {
                    chat: { kind: 'unlimited', used: 12 },
                    search: { kind: 'unlimited', used: 0 }
                }
            }
        });

        // Act
        await openPanel();

        // Assert
        await waitFor(() => expect(mockGetMine).toHaveBeenCalled());
        expect(screen.queryByTestId('ai-quota-counter')).toBeNull();
        expect(mockPlans).not.toHaveBeenCalled();
    });

    it('should highlight the near-limit state and name the catalog plan', async () => {
        // Arrange
        mockGetMine.mockResolvedValue(usage(8, 10));

        // Act
        await openPanel();

        // Assert
        expect(
            await screen.findByText('Con Fixture Gold tenés más consultas cada mes calendario.')
        ).toBeTruthy();
        expect(screen.getByTestId('ai-quota-counter').getAttribute('data-state')).toBe(
            'near-limit'
        );
        expect(screen.getByRole('link', { name: 'Ver Fixture Gold' })).toHaveAttribute(
            'href',
            expect.stringContaining('/es/planes/turistas/precios/')
        );
    });

    it('should fire the upsell analytics event once per click', async () => {
        // Arrange
        mockGetMine.mockResolvedValue(usage(8, 10));
        const { user } = await openPanel();
        const link = await screen.findByRole('link', { name: 'Ver Fixture Gold' });
        link.addEventListener('click', (event) => event.preventDefault());

        // Act
        await user.click(link);

        // Assert
        expect(mockTrack).toHaveBeenCalledTimes(1);
        expect(mockTrack).toHaveBeenCalledWith('ai_quota_counter_upsell_clicked', {
            kind: 'chat',
            locale: 'es'
        });
    });

    it('should show the at-limit message with the date, the upsell and a disabled composer', async () => {
        // Arrange
        mockGetMine.mockResolvedValue(usage(10, 10));

        // Act
        await openPanel();

        // Assert
        expect(
            await screen.findByText(
                'Usaste tus 10 consultas de IA de este mes. Se renuevan el 1 de diciembre.'
            )
        ).toBeTruthy();
        expect(await screen.findByRole('link', { name: 'Ver Fixture Gold' })).toBeTruthy();
        expect(screen.getByRole('textbox')).toBeDisabled();
        expect(screen.queryByText(/Te quedan/)).toBeNull();
    });

    it('should show no counter for limit 0, the plan message, the upsell and a disabled composer', async () => {
        // Arrange
        mockGetMine.mockResolvedValue(usage(0, 0));

        // Act
        await openPanel();

        // Assert
        expect(await screen.findByText('Tu plan actual no incluye consultas de IA.')).toBeTruthy();
        expect(screen.queryByText(/Te quedan|Te queda/)).toBeNull();
        expect(await screen.findByRole('link', { name: 'Ver Fixture Gold' })).toBeTruthy();
        expect(screen.getByRole('textbox')).toBeDisabled();
    });

    it('should leave the per-conversation cap UI unchanged', async () => {
        // Arrange
        mockGetMine.mockResolvedValue(usage(3, 10));
        mockChat.mockReturnValue(chatState({ status: 'at_cap' }));

        // Act
        await openPanel();

        // Assert
        expect(screen.getByText('Alcanzaste el límite de esta conversación.')).toBeTruthy();
        expect(screen.queryByText(/Usaste tus/)).toBeNull();
    });

    it('should show the tourist refusal with the renewal date once the balance is known', async () => {
        // Arrange: the counter was stale (7 left) and the API still refused.
        mockGetMine.mockResolvedValue(usage(10, 10));
        mockChat.mockReturnValue(
            chatState({
                status: 'error',
                errorCode: 'LIMIT_REACHED',
                errorMessage: 'accommodations.aiChat.consumerLimitReached'
            })
        );

        // Act
        await openPanel();

        // Assert: one message (the bubble), not two.
        const messages = await screen.findAllByText(
            'Usaste tus 10 consultas de IA de este mes. Se renuevan el 1 de diciembre.'
        );
        expect(messages).toHaveLength(1);
    });

    describe('owner limit refusal', () => {
        const ownerRefusal = () =>
            chatState({
                status: 'error',
                errorCode: 'LIMIT_REACHED',
                errorMessage: 'accommodations.aiChat.ownerLimitReached'
            });

        beforeEach(() => {
            mockGetMine.mockResolvedValue(usage(3, 10));
            mockChat.mockReturnValue(ownerRefusal());
        });

        it('should show the tourist message and a Consultar button that opens the contact panel', async () => {
            // Arrange + Act
            const { user } = await openPanel({ canConsult: true });

            // Assert
            expect(
                screen.getByText(
                    'Esta ficha alcanzó su límite de consultas de IA de este mes. Podés escribirle directamente desde Consultar.'
                )
            ).toBeTruthy();
            await user.click(screen.getByRole('button', { name: 'Consultar' }));
            expect(mockOpenContact).toHaveBeenCalledWith({ origin: 'bar' });
            expect(mockTrack).toHaveBeenCalledTimes(1);
            expect(mockTrack).toHaveBeenCalledWith('ai_chat_owner_limit_consult_clicked', {
                listing_id: '550e8400-e29b-41d4-a716-446655440000',
                vertical: 'accommodation',
                locale: 'es'
            });
        });

        it('should end after the first sentence and offer no button without the contact flow', async () => {
            // Arrange + Act
            await openPanel({ canConsult: false });

            // Assert
            expect(
                screen.getByText('Esta ficha alcanzó su límite de consultas de IA de este mes.')
            ).toBeTruthy();
            expect(screen.queryByRole('button', { name: 'Consultar' })).toBeNull();
            expect(screen.queryByText(/Podés escribirle/)).toBeNull();
        });

        it('should never print the raw key and should leave the tourist balance untouched', async () => {
            // Arrange + Act
            await openPanel({ canConsult: true });

            // Assert
            await screen.findByText('Te quedan 7 de 10 consultas de IA este mes');
            expect(screen.queryByText(/accommodations\.aiChat\.ownerLimitReached/)).toBeNull();
        });
    });

    it('should not announce the counter as a live region', async () => {
        // Arrange
        mockGetMine.mockResolvedValue(usage(3, 10));

        // Act
        await openPanel();
        await act(async () => undefined);

        // Assert
        const counter = await screen.findByTestId('ai-quota-counter');
        expect(counter.closest('[aria-live]')).toBeNull();
    });
});
