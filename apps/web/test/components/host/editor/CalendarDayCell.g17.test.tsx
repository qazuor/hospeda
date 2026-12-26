import { OccupancySourceEnum } from '@repo/schemas';
import { fireEvent, render, screen } from '@testing-library/react';
import { describe, expect, it, vi } from 'vitest';
import type { CalendarDayCellProps } from '@/components/host/editor/CalendarDayCell.client';
import { CalendarDayCell } from '@/components/host/editor/CalendarDayCell.client';
import { createTranslations } from '@/lib/i18n';

const props: CalendarDayCellProps = {
    date: new Date(2026, 10, 25),
    dateKey: '2026-11-25',
    locale: 'en',
    t: createTranslations('en').t,
    row: undefined,
    isPast: false,
    isSelected: false,
    isPending: false,
    barMode: true,
    onSelect: vi.fn()
};

describe('G17 calendar classification', () => {
    it('labels a selected day as pending without treating it as blocked', () => {
        const { rerender } = render(<CalendarDayCell {...props} />);
        expect(screen.getByRole('button', { name: /Free$/ })).toBeEnabled();
        rerender(
            <CalendarDayCell
                {...props}
                isSelected
            />
        );
        const selected = screen.getByRole('button', { name: /Selected for blocking$/ });
        expect(selected).toHaveAttribute('title', 'Selected for blocking');
        expect(selected).toBeEnabled();
        rerender(<CalendarDayCell {...props} />);
        expect(screen.getByRole('button', { name: /Free$/ })).toBeEnabled();
    });
    it('classifies free and past days separately and prevents past selections', () => {
        const { rerender } = render(<CalendarDayCell {...props} />);
        expect(screen.getByRole('button')).toHaveAttribute('data-day-state', 'free');
        expect(screen.getByRole('button')).toBeEnabled();
        rerender(
            <CalendarDayCell
                {...props}
                isPast
            />
        );
        expect(screen.getByRole('button')).toHaveAttribute('data-day-state', 'past');
        expect(screen.getByRole('button')).toBeDisabled();
        fireEvent.click(screen.getByRole('button'));
        expect(props.onSelect).not.toHaveBeenCalled();
    });

    it('retains the blocked signal in bar mode, including past occupied days', () => {
        const row = {
            id: 'occupancy',
            accommodationId: 'listing',
            unitId: null,
            date: '2026-11-25',
            source: OccupancySourceEnum.MANUAL,
            isBlocked: true,
            externalEventId: null,
            note: null,
            createdById: 'owner',
            createdAt: new Date('2026-11-01'),
            updatedAt: new Date('2026-11-01')
        };
        render(
            <CalendarDayCell
                {...props}
                row={row}
                isPast
            />
        );
        const cell = screen.getByRole('button');
        expect(cell).toHaveAttribute('data-day-state', 'blocked');
        expect(cell.className).toContain('dayOccupied');
        expect(cell.className).not.toContain('dayPast');
        expect(cell).toBeDisabled();
    });

    it('marks today and exposes it to assistive tech (HOS-3023)', () => {
        const { rerender } = render(<CalendarDayCell {...props} />);
        expect(screen.getByRole('button')).not.toHaveAttribute('data-today');
        expect(screen.getByRole('button')).not.toHaveAttribute('aria-current');
        rerender(
            <CalendarDayCell
                {...props}
                isToday
            />
        );
        const today = screen.getByRole('button');
        expect(today).toHaveAttribute('data-today', 'true');
        expect(today).toHaveAttribute('aria-current', 'date');
        expect(today).toHaveAccessibleName(/^Today, /);
        expect(today).toBeEnabled();
    });

    it('keeps a next-month day free, enabled and selectable (HOS-3023)', () => {
        const onSelect = vi.fn();
        render(
            <CalendarDayCell
                {...props}
                date={new Date(2027, 0, 2)}
                dateKey="2027-01-02"
                onSelect={onSelect}
            />
        );
        const cell = screen.getByRole('button');
        expect(cell).toHaveAttribute('data-day-state', 'free');
        expect(cell).toBeEnabled();
        fireEvent.click(cell);
        expect(onSelect).toHaveBeenCalledWith('2027-01-02');
    });

    it('gives past days the dedicated disabled class and state (HOS-3023)', () => {
        render(
            <CalendarDayCell
                {...props}
                isPast
            />
        );
        const cell = screen.getByRole('button');
        expect(cell).toBeDisabled();
        expect(cell).toHaveAttribute('data-day-state', 'past');
        expect(cell.className).toMatch(/dayPast/);
    });
});

describe('HOS-3038 checkout day', () => {
    const syncRow = {
        id: 'occupancy',
        accommodationId: 'listing',
        unitId: null,
        date: '2026-11-25',
        source: OccupancySourceEnum.GOOGLE_CALENDAR,
        isBlocked: true,
        externalEventId: 'evt',
        note: null,
        createdById: 'owner',
        createdAt: new Date('2026-11-01'),
        updatedAt: new Date('2026-11-01')
    };

    it('renders a free-for-availability Salida day: labelled, classified and still selectable', () => {
        render(
            <CalendarDayCell
                {...props}
                isCheckout
            />
        );
        const cell = screen.getByRole('button', { name: /— Check-out$/ });
        expect(cell).toHaveAttribute('data-day-state', 'checkout');
        expect(cell).toBeEnabled();
        expect(cell.className).toContain('dayCheckout');
    });

    it('labels it in Spanish and Portuguese', () => {
        const { rerender } = render(
            <CalendarDayCell
                {...props}
                locale="es"
                t={createTranslations('es').t}
                isCheckout
            />
        );
        expect(screen.getByRole('button', { name: /— Salida$/ })).toBeInTheDocument();
        rerender(
            <CalendarDayCell
                {...props}
                locale="pt"
                t={createTranslations('pt').t}
                isCheckout
            />
        );
        expect(screen.getByRole('button', { name: /— Saída$/ })).toBeInTheDocument();
    });

    it('reads as occupied when another booking arrives the same day', () => {
        render(
            <CalendarDayCell
                {...props}
                row={syncRow as never}
                isCheckout
            />
        );
        const cell = screen.getByRole('button', { name: /Occupied/ });
        expect(cell).toHaveAttribute('data-day-state', 'blocked');
        expect(cell).toBeDisabled();
        expect(cell.className).not.toContain('dayCheckout');
    });

    it('keeps a past Salida day inert', () => {
        render(
            <CalendarDayCell
                {...props}
                isCheckout
                isPast
            />
        );
        expect(screen.getByRole('button', { name: /— Check-out$/ })).toBeDisabled();
    });
});
