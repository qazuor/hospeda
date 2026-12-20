/**
 * @file MyGuestListEntries.test.tsx
 * @description "Mis reservas" island (HOS-2274): the list, the empty and error
 * states, the cancel flow behind the confirm dialog and the "cannot cancel yet"
 * hint driven by the API's `canCancel`.
 */

import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { MyGuestListEntries } from '../../../src/components/account/MyGuestListEntries.client';

vi.mock('../../../src/lib/api/client', () => ({
    apiClient: { getProtected: vi.fn(), postProtected: vi.fn() }
}));
vi.mock('../../../src/store/toast-store', () => ({ addToast: vi.fn() }));

import { apiClient } from '../../../src/lib/api/client';

const mockGet = vi.mocked(apiClient.getProtected);
const mockPost = vi.mocked(apiClient.postProtected);

function entry(overrides: Record<string, unknown> = {}) {
    return {
        id: '33333333-3333-4333-8333-333333333333',
        status: 'CONFIRMED',
        occurrenceDate: '2099-12-31',
        partySize: 3,
        shortCode: 'K7Q2M9',
        canCancel: true,
        eventId: '22222222-2222-4222-8222-222222222222',
        eventTitle: 'Noche de DJ',
        startTime: '23:00',
        venueId: '11111111-1111-4111-8111-111111111111',
        venueName: 'La Bodega',
        venueSlug: 'la-bodega',
        ...overrides
    };
}

beforeEach(() => {
    vi.clearAllMocks();
});

describe('MyGuestListEntries', () => {
    it('lists the entries with people, code, status and a link to the venue', async () => {
        // Arrange
        mockGet.mockResolvedValue({ ok: true, data: { items: [entry()] } });

        // Act
        render(<MyGuestListEntries locale="es" />);

        // Assert
        expect(await screen.findByText('Noche de DJ')).toBeInTheDocument();
        expect(screen.getByText('K7Q2M9')).toBeInTheDocument();
        expect(screen.getByRole('link', { name: 'Noche de DJ' })).toHaveAttribute(
            'href',
            '/es/comer-y-salir/la-bodega/'
        );
        expect(mockGet).toHaveBeenCalledWith({ path: '/api/v1/protected/me/guest-list-entries' });
    });

    it('shows the empty state when there are no entries', async () => {
        // Arrange
        mockGet.mockResolvedValue({ ok: true, data: { items: [] } });

        // Act
        render(<MyGuestListEntries locale="es" />);

        // Assert
        expect(
            await screen.findByText('Todavía no te anotaste en ninguna lista.')
        ).toBeInTheDocument();
    });

    it('shows an error state, never an empty one, when the load fails', async () => {
        // Arrange
        mockGet.mockResolvedValue({ ok: false, error: { status: 500, message: 'boom' } });

        // Act
        render(<MyGuestListEntries locale="es" />);

        // Assert
        expect(await screen.findByRole('alert')).toBeInTheDocument();
        expect(
            screen.queryByText('Todavía no te anotaste en ninguna lista.')
        ).not.toBeInTheDocument();
    });

    it('cancels after the confirmation and shows the entry as cancelled', async () => {
        // Arrange
        mockGet.mockResolvedValue({ ok: true, data: { items: [entry()] } });
        mockPost.mockResolvedValue({ ok: true, data: {} });
        render(<MyGuestListEntries locale="es" />);
        fireEvent.click(await screen.findByRole('button', { name: /^Cancelar:/ }));

        // Act
        fireEvent.click(await screen.findByRole('button', { name: 'Cancelar anotación' }));

        // Assert
        await waitFor(() => expect(mockPost).toHaveBeenCalled());
        expect(mockPost).toHaveBeenCalledWith({
            path: '/api/v1/protected/me/guest-list-entries/33333333-3333-4333-8333-333333333333/cancel'
        });
        await waitFor(() =>
            expect(screen.queryByRole('button', { name: /^Cancelar:/ })).not.toBeInTheDocument()
        );
        expect(screen.getByText('Cancelada por el invitado')).toBeInTheDocument();
    });

    it('hides the cancel button and explains the 2 h cut-off when the API says it is too late', async () => {
        // Arrange
        mockGet.mockResolvedValue({ ok: true, data: { items: [entry({ canCancel: false })] } });

        // Act
        render(<MyGuestListEntries locale="es" />);

        // Assert
        expect(await screen.findByText(/hasta 2 horas antes/)).toBeInTheDocument();
        expect(screen.queryByRole('button', { name: /^Cancelar:/ })).not.toBeInTheDocument();
    });
});
