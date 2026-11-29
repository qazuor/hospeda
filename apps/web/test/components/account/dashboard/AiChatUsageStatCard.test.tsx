/**
 * @file AiChatUsageStatCard.test.tsx
 * @description The owner dashboards' AI chat usage card (HOS-2674 US-7): normal,
 * near the limit, at the limit, unlimited, not entitled (absent) and error.
 * Runs against the real es/en/pt copy (no i18n mock), so a missing key fails here.
 */

import { render, screen, waitFor } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';

const mockGetMine = vi.fn();

vi.mock('@/lib/api/endpoints-protected-ai-usage', () => ({
    aiUsageApi: { getMine: (...args: unknown[]) => mockGetMine(...args) }
}));

import { AiChatUsageStatCard } from '../../../../src/components/account/dashboard/AiChatUsageStatCard.client';

const PERIOD = {
    startsAt: '2026-11-01T03:00:00.000Z',
    resetsAt: '2026-12-01T03:00:00.000Z',
    timeZone: 'America/Argentina/Buenos_Aires'
} as const;
const PLANS_HREF = '/es/planes/anfitriones/precios/';

const LIMIT_KEY = {
    accommodation: 'max_ai_chat_per_month',
    venue: 'max_ai_chat_venue_per_month',
    experience: 'max_ai_chat_experience_per_month'
} as const;

const metered = (used: number, limit: number) => ({
    kind: 'metered' as const,
    used,
    limit,
    remaining: Math.max(0, limit - used)
});

const respond = (
    owner: ReadonlyArray<{
        vertical: 'accommodation' | 'venue' | 'experience';
        balance: ReturnType<typeof metered> | { kind: 'unlimited'; used: number };
    }>
) =>
    mockGetMine.mockResolvedValue({
        ok: true,
        data: {
            period: PERIOD,
            owner: owner.map((entry) => ({ ...entry, limitKey: LIMIT_KEY[entry.vertical] }))
        }
    });

const card = (container: HTMLElement, vertical = 'accommodation') =>
    container.querySelector(`[data-widget="aiChatUsage-${vertical}"]`) as HTMLElement | null;

const renderCard = (vertical: 'accommodation' | 'venue' | 'experience' = 'accommodation') =>
    render(
        <AiChatUsageStatCard
            locale="es"
            vertical={vertical}
            plansHref={PLANS_HREF}
        />
    );

afterEach(() => {
    vi.clearAllMocks();
});

describe('AiChatUsageStatCard (HOS-2674 US-7)', () => {
    it('AC-7.1: shows the used count, the limit and the calendar-month renewal date', async () => {
        // Arrange
        respond([{ vertical: 'accommodation', balance: metered(12, 50) }]);

        // Act
        const { container } = renderCard();

        // Assert
        await waitFor(() => expect(card(container)).toHaveAttribute('data-state', 'normal'));
        expect(
            screen.getByText(
                'Los turistas hicieron 12 de 50 consultas de IA en tus fichas este mes'
            )
        ).toBeInTheDocument();
        expect(
            screen.getByText('Se renueva el 1 de diciembre (mes calendario)')
        ).toBeInTheDocument();
        expect(card(container)?.querySelector('a')).toBeNull();
        expect(mockGetMine).toHaveBeenCalledWith({ scope: 'owner' });
    });

    it('AC-7.3: at 80% uses the near-limit style and links to the plans page', async () => {
        respond([{ vertical: 'accommodation', balance: metered(40, 50) }]);

        const { container } = renderCard();

        await waitFor(() => expect(card(container)).toHaveAttribute('data-state', 'near-limit'));
        expect(screen.getByText(/Te queda poco/)).toBeInTheDocument();
        expect(screen.getByRole('link', { name: 'Ver planes' })).toHaveAttribute(
            'href',
            PLANS_HREF
        );
    });

    it('AC-7.3: below the 80% threshold (39 of 50) is still normal', async () => {
        respond([{ vertical: 'accommodation', balance: metered(39, 50) }]);

        const { container } = renderCard();

        await waitFor(() => expect(card(container)).toHaveAttribute('data-state', 'normal'));
        expect(screen.queryByText(/Te queda poco/)).toBeNull();
    });

    it('AC-7.3: at 100% says tourists see Consultar until the renewal date', async () => {
        respond([{ vertical: 'accommodation', balance: metered(50, 50) }]);

        const { container } = renderCard();

        await waitFor(() => expect(card(container)).toHaveAttribute('data-state', 'at-limit'));
        expect(
            screen.getByText(
                'Tus fichas llegaron al límite de consultas de IA de este mes: los viajeros ven el botón Consultar en lugar del chat hasta el 1 de diciembre.'
            )
        ).toBeInTheDocument();
        expect(screen.getByRole('link', { name: 'Ver planes' })).toBeInTheDocument();
    });

    it('AC-7.4: an unlimited limit shows the unlimited line and no fraction', async () => {
        respond([{ vertical: 'accommodation', balance: { kind: 'unlimited', used: 120 } }]);

        const { container } = renderCard();

        await waitFor(() => expect(card(container)).toHaveAttribute('data-state', 'unlimited'));
        expect(screen.getByText('Consultas de IA ilimitadas en tus fichas')).toBeInTheDocument();
        expect(card(container)?.textContent ?? '').not.toMatch(/\d+ de \d+/);
    });

    it('AC-7.5: a vertical the owner is not entitled to renders no card', async () => {
        // Arrange: the response only has the venue vertical
        respond([{ vertical: 'venue', balance: metered(1, 10) }]);

        // Act
        const { container } = renderCard('accommodation');
        await waitFor(() => expect(mockGetMine).toHaveBeenCalled());
        await waitFor(() => expect(container.firstChild).toBeNull());

        // Assert
        expect(card(container)).toBeNull();
    });

    it('AC-7.2: each vertical shows its own balance', async () => {
        respond([
            { vertical: 'venue', balance: metered(3, 10) },
            { vertical: 'experience', balance: metered(7, 20) }
        ]);

        const venue = renderCard('venue');
        await waitFor(() => expect(card(venue.container, 'venue')).not.toBeNull());
        expect(
            screen.getByText('Los turistas hicieron 3 de 10 consultas de IA en tus fichas este mes')
        ).toBeInTheDocument();
        venue.unmount();

        const experience = renderCard('experience');
        expect(
            await screen.findByText(
                'Los turistas hicieron 7 de 20 consultas de IA en tus fichas este mes'
            )
        ).toBeInTheDocument();
        expect(card(experience.container, 'experience')).not.toBeNull();
    });

    it('AC-7.6: a failed read renders nothing, never an error or a zero', async () => {
        mockGetMine.mockResolvedValue({ ok: false, error: { code: 'INTERNAL_ERROR' } });

        const { container } = renderCard();

        await waitFor(() => expect(container.firstChild).toBeNull());
        expect(container.textContent).toBe('');
    });

    it('AC-7.6: a rejected request renders nothing', async () => {
        mockGetMine.mockRejectedValue(new Error('network'));

        const { container } = renderCard();

        await waitFor(() => expect(container.firstChild).toBeNull());
    });

    it('shows a skeleton while loading', () => {
        mockGetMine.mockReturnValue(new Promise(() => undefined));

        const { container } = renderCard();

        expect(card(container)).toHaveAttribute('data-state', 'loading');
    });

    it.each([
        ['en', 'Travellers asked 12 of 50 AI questions on your listings this month'],
        ['pt', 'Os viajantes fizeram 12 de 50 consultas de IA nos seus anúncios neste mês']
    ] as const)('renders the %s copy', async (locale, expected) => {
        respond([{ vertical: 'accommodation', balance: metered(12, 50) }]);

        render(
            <AiChatUsageStatCard
                locale={locale}
                vertical="accommodation"
                plansHref={PLANS_HREF}
            />
        );

        expect(await screen.findByText(expected)).toBeInTheDocument();
    });

    it('uses the singular form for a limit of 1', async () => {
        respond([{ vertical: 'accommodation', balance: metered(0, 1) }]);

        renderCard();

        expect(
            await screen.findByText(
                'Los turistas hicieron 0 de 1 consulta de IA en tus fichas este mes'
            )
        ).toBeInTheDocument();
    });
});
