/**
 * AiQuotaCounter (HOS-2674): one test per state of the spec table, against the
 * real es/en/pt copy so a missing or malformed key fails here.
 */
import type { AiQuotaBalance } from '@repo/schemas';
import { render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { describe, expect, it, vi } from 'vitest';
import { AiQuotaCounter } from '@/components/accommodation/AiQuotaCounter';

const RESETS_AT = '2026-12-01T03:00:00.000Z';
const metered = (used: number, limit: number): AiQuotaBalance => ({
    kind: 'metered',
    used,
    limit,
    remaining: Math.max(0, limit - used)
});
const UPSELL = { name: 'Fixture Plan Gold', href: '/es/planes/turistas/precios/' };

describe('AiQuotaCounter', () => {
    it('should show the remaining balance and the calendar-month renewal date', () => {
        // Arrange + Act
        render(
            <AiQuotaCounter
                balance={metered(3, 10)}
                resetsAt={RESETS_AT}
                locale="es"
                kind="chat"
            />
        );

        // Assert
        expect(screen.getByText('Te quedan 7 de 10 consultas de IA este mes')).toBeTruthy();
        expect(
            screen.getByText('Se renueva el 1 de diciembre (mes calendario, hora de Argentina)')
        ).toBeTruthy();
        expect(screen.getByTestId('ai-quota-counter').getAttribute('data-state')).toBe('normal');
    });

    it('should use the singular form when one is left', () => {
        render(
            <AiQuotaCounter
                balance={metered(9, 10)}
                resetsAt={RESETS_AT}
                locale="es"
                kind="chat"
            />
        );
        expect(screen.getByText('Te queda 1 de 10 consultas de IA este mes')).toBeTruthy();
    });

    it('should word the search balance as searches', () => {
        render(
            <AiQuotaCounter
                balance={metered(5, 20)}
                resetsAt={RESETS_AT}
                locale="es"
                kind="search"
            />
        );
        expect(screen.getByText('Te quedan 15 de 20 búsquedas con IA este mes')).toBeTruthy();
    });

    it('should highlight the near-limit state at 80% and offer the catalog plan by name', () => {
        // Arrange + Act
        render(
            <AiQuotaCounter
                balance={metered(8, 10)}
                resetsAt={RESETS_AT}
                locale="es"
                kind="chat"
                upsell={UPSELL}
            />
        );

        // Assert
        expect(screen.getByTestId('ai-quota-counter').getAttribute('data-state')).toBe(
            'near-limit'
        );
        expect(
            screen.getByText('Con Fixture Plan Gold tenés más consultas cada mes calendario.')
        ).toBeTruthy();
        const link = screen.getByRole('link', { name: 'Ver Fixture Plan Gold' });
        expect(link.getAttribute('href')).toBe(UPSELL.href);
    });

    it('should not show the upsell while the viewer is far from the limit', () => {
        render(
            <AiQuotaCounter
                balance={metered(3, 10)}
                resetsAt={RESETS_AT}
                locale="es"
                kind="chat"
                upsell={UPSELL}
            />
        );
        expect(screen.queryByText(/Fixture Plan Gold/)).toBeNull();
    });

    it('should render nothing for an unlimited balance', () => {
        const { container } = render(
            <AiQuotaCounter
                balance={{ kind: 'unlimited', used: 41 }}
                resetsAt={RESETS_AT}
                locale="es"
                kind="chat"
                upsell={UPSELL}
            />
        );
        expect(container.innerHTML).toBe('');
    });

    it('should show the at-limit message with the date and the upsell', () => {
        // Arrange + Act
        render(
            <AiQuotaCounter
                balance={metered(10, 10)}
                resetsAt={RESETS_AT}
                locale="es"
                kind="chat"
                upsell={UPSELL}
            />
        );

        // Assert
        expect(
            screen.getByText(
                'Usaste tus 10 consultas de IA de este mes. Se renuevan el 1 de diciembre.'
            )
        ).toBeTruthy();
        expect(screen.getByRole('link', { name: 'Ver Fixture Plan Gold' })).toBeTruthy();
        expect(screen.queryByText(/Te quedan/)).toBeNull();
    });

    it('should not crash when used is past the limit and say none are left', () => {
        render(
            <AiQuotaCounter
                balance={metered(14, 10)}
                resetsAt={RESETS_AT}
                locale="es"
                kind="chat"
            />
        );
        expect(screen.getByText(/Usaste tus 10 consultas de IA/)).toBeTruthy();
    });

    it('should show no counter for limit 0, only the plan message with the upsell', () => {
        // Arrange + Act
        render(
            <AiQuotaCounter
                balance={metered(0, 0)}
                resetsAt={RESETS_AT}
                locale="es"
                kind="chat"
                upsell={UPSELL}
            />
        );

        // Assert
        expect(screen.getByText('Tu plan actual no incluye consultas de IA.')).toBeTruthy();
        expect(screen.queryByText(/Te quedan|Te queda/)).toBeNull();
        expect(screen.getByRole('link', { name: 'Ver Fixture Plan Gold' })).toBeTruthy();
    });

    it('should hide the at-limit message when asked to', () => {
        const { container } = render(
            <AiQuotaCounter
                balance={metered(10, 10)}
                resetsAt={RESETS_AT}
                locale="es"
                kind="chat"
                hideAtLimit
            />
        );
        expect(container.innerHTML).toBe('');
    });

    it('should call the upsell click handler', async () => {
        // Arrange
        const onClick = vi.fn();
        render(
            <AiQuotaCounter
                balance={metered(9, 10)}
                resetsAt={RESETS_AT}
                locale="es"
                kind="chat"
                upsell={{ ...UPSELL, href: '#plans', onClick }}
            />
        );

        // Act
        await userEvent.click(screen.getByRole('link', { name: 'Ver Fixture Plan Gold' }));

        // Assert
        expect(onClick).toHaveBeenCalledTimes(1);
    });

    it.each([
        [
            'en',
            'You have 7 of 10 AI questions left this month',
            'Renews on December 1 (calendar month, Argentina time)'
        ],
        [
            'pt',
            'Restam 7 de 10 perguntas à IA neste mês',
            'Renova em 1 de dezembro (mês calendário, horário da Argentina)'
        ]
    ] as const)('should render the %s copy with the Argentina-time date', (locale, line, resets) => {
        render(
            <AiQuotaCounter
                balance={metered(3, 10)}
                resetsAt={RESETS_AT}
                locale={locale}
                kind="chat"
            />
        );
        expect(screen.getByText(line)).toBeTruthy();
        expect(screen.getByText(resets)).toBeTruthy();
    });
});
