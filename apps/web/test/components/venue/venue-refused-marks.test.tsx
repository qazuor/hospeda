/**
 * @file venue-refused-marks.test.tsx
 * @description The «refused row» marks of the events and menu editors are positions, so
 * removing, moving or discarding rows drops them instead of leaving them on another row.
 */

import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { VenueEventsManager } from '@/components/venue/VenueEventsManager.client';
import { VenueMenuManager } from '@/components/venue/VenueMenuManager.client';

const mocks = vi.hoisted(() => ({ get: vi.fn(), put: vi.fn() }));
vi.mock('@/hooks/useListingPlanGate', () => ({ useListingPlanGate: () => ({ gate: 'open' }) }));
vi.mock('@/hooks/useMyEntitlements', () => ({ useMyEntitlements: () => ({ has: () => true }) }));
vi.mock('@/lib/api/client', () => ({
    apiClient: { getProtected: mocks.get, put: mocks.put, postProtected: vi.fn() }
}));
vi.mock('@/lib/forms/show-confirmation-dialog', () => ({
    showConfirmationDialog: vi.fn(async () => true)
}));
vi.mock('@/lib/env', () => ({
    getApiUrl: () => 'https://api.test',
    isLoggingEnabled: () => false
}));

const LISTING = '22222222-2222-4222-8222-222222222222';
const TOO_LONG = 'x'.repeat(600);
const MARK = 'Revisá los datos de esta fila.';

beforeEach(() => {
    vi.clearAllMocks();
    mocks.put.mockResolvedValue({ ok: false, error: { status: 400, message: 'invalid' } });
});
afterEach(() => cleanup());

const event = (n: number, title: string) => ({
    id: `33333333-3333-4333-8333-33333333333${n}`,
    title,
    description: null,
    recurrence: 'once',
    date: '2999-01-10',
    weekday: null,
    startTime: '21:00',
    endTime: null,
    ticketUrl: null,
    isActive: true,
    isPast: false
});

async function refusedEvents() {
    mocks.get.mockResolvedValue({
        ok: true,
        data: {
            events: [event(1, 'Jazz'), event(2, TOO_LONG)],
            limits: { maxActiveEvents: 10, activeCount: 2, recurrenceAllowed: true }
        }
    });
    render(
        <VenueEventsManager
            listingId={LISTING}
            locale="es"
            weekdayLabels={['D', 'L', 'M', 'X', 'J', 'V', 'S']}
        />
    );
    fireEvent.click(await screen.findByRole('button', { name: 'Editar Jazz' }));
    fireEvent.change(screen.getByDisplayValue('Jazz'), { target: { value: 'Jazz trío' } });
    fireEvent.click(screen.getByRole('button', { name: 'Guardar cambios' }));
    await screen.findByText(MARK);
}

async function refusedDishes() {
    const dish = (name: string) => ({ name, isAvailable: true, priceCents: 100 });
    mocks.get.mockResolvedValue({
        ok: true,
        data: {
            sections: [{ name: 'Entradas', items: [dish('Locro'), dish(TOO_LONG)] }],
            file: null,
            externalUrl: null
        }
    });
    render(
        <VenueMenuManager
            listingId={LISTING}
            locale="es"
        />
    );
    fireEvent.click(await screen.findByRole('button', { name: 'Editar Locro' }));
    fireEvent.change(screen.getByDisplayValue('Locro'), { target: { value: 'Locro criollo' } });
    fireEvent.click(screen.getByRole('button', { name: 'Guardar cambios' }));
    await screen.findByText(MARK);
}

describe('refused-row marks', () => {
    it.each([
        ['moving', 'Bajar Jazz trío'],
        ['removing', 'Quitar Jazz trío']
    ])('events: %s a row drops the mark', async (_label, button) => {
        await refusedEvents();

        fireEvent.click(screen.getByRole('button', { name: button }));
        // Removing asks first; the confirm button only exists after that click.
        if (button.startsWith('Quitar')) {
            const confirm = button.includes('Locro') ? 'Quitar plato' : 'Quitar';
            fireEvent.click(await screen.findByRole('button', { name: confirm }));
        }

        await waitFor(() => expect(screen.queryByText(MARK)).toBeNull());
    });

    it.each([
        ['moving', 'Bajar Locro criollo'],
        ['removing', 'Quitar Locro criollo'],
        ['discarding', 'Descartar']
    ])('dishes: %s drops the mark', async (_label, button) => {
        await refusedDishes();

        fireEvent.click(screen.getByRole('button', { name: button }));
        // Removing asks first; the confirm button only exists after that click.
        if (button.startsWith('Quitar')) {
            const confirm = button.includes('Locro') ? 'Quitar plato' : 'Quitar';
            fireEvent.click(await screen.findByRole('button', { name: confirm }));
        }

        await waitFor(() => expect(screen.queryByText(MARK)).toBeNull());
    });
});
