/**
 * @file VenueEventsManager.boost-removal.test.tsx
 * @description HOS-2288 (AC-15): removing an event that holds a live paid boost asks first and
 * says the boost is lost without refund; cancelling keeps the event; an event without a boost
 * keeps the plain removal confirmation.
 */
import { fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { VenueEventsManager } from '../../../src/components/venue/VenueEventsManager.client';

vi.mock('../../../src/lib/api/client', () => ({
    apiClient: { get: vi.fn(), getProtected: vi.fn(), put: vi.fn(), postProtected: vi.fn() }
}));

import { apiClient } from '../../../src/lib/api/client';

const mockGet = vi.mocked(apiClient.getProtected);
const WEEKDAYS = ['Domingo', 'Lunes', 'Martes', 'Miércoles', 'Jueves', 'Viernes', 'Sábado'];

const event = (id: string, title: string, isBoosted?: boolean) => ({
    id,
    title,
    description: null,
    recurrence: 'once',
    date: '2099-03-14',
    weekday: null,
    startTime: '21:00',
    endTime: null,
    isActive: true,
    isPast: false,
    ...(isBoosted === undefined ? {} : { isBoosted })
});

function mount(events: readonly unknown[]) {
    mockGet.mockResolvedValue({ ok: true, data: { events } } as never);
    render(
        <VenueEventsManager
            listingId="22222222-2222-4222-8222-222222222222"
            locale="es"
            weekdayLabels={WEEKDAYS}
            sectionState="available"
        />
    );
}
const removeButton = async (title: string) =>
    (await screen.findByRole('button', { name: new RegExp(`Quitar.*${title}`) })) as HTMLElement;

beforeEach(() => vi.clearAllMocks());

describe('HOS-2288 AC-15: removing an event with a live boost', () => {
    it('warns that the paid feature is lost without refund, and removes the event once confirmed', async () => {
        // Arrange
        mount([event('e-1', 'Noche de jazz', true), event('e-2', 'Karaoke')]);
        // Act
        fireEvent.click(await removeButton('Noche de jazz'));
        // Assert
        const dialog = await screen.findByRole('alertdialog');
        expect(dialog.textContent).toContain('perdés el destacado y no se reembolsa');
        fireEvent.click(
            within(dialog).getByRole('button', { name: 'Borrar y perder el destacado' })
        );
        await waitFor(() => expect(screen.queryByDisplayValue('Noche de jazz')).toBeNull());
        expect(screen.getByDisplayValue('Karaoke')).toBeTruthy();
    });

    it('keeps the event when the owner cancels', async () => {
        // Arrange
        mount([event('e-1', 'Noche de jazz', true)]);
        fireEvent.click(await removeButton('Noche de jazz'));
        const dialog = await screen.findByRole('alertdialog');
        // Act
        fireEvent.click(within(dialog).getByRole('button', { name: 'Cancelar' }));
        // Assert
        await waitFor(() => expect(screen.queryByRole('alertdialog')).toBeNull());
        expect(screen.getByDisplayValue('Noche de jazz')).toBeTruthy();
    });

    it('does not mention the lost feature for an event without a live boost', async () => {
        // Arrange
        mount([event('e-2', 'Karaoke', false)]);
        // Act
        fireEvent.click(await removeButton('Karaoke'));
        // Assert
        const dialog = await screen.findByRole('alertdialog');
        expect(dialog.textContent).not.toContain('destacado');
    });
});
