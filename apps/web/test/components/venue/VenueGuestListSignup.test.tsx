/**
 * @file VenueGuestListSignup.test.tsx
 * @description States of the public guest list island (HOS-2274): no list
 * (renders nothing), open, full, closed, sign-in required, email not verified,
 * the companions bound, the weekly date selector and the confirmation.
 */

import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { VenueGuestListSignup } from '../../../src/components/venue/VenueGuestListSignup.client';

const session = vi.hoisted(() => ({
    value: {
        user: { id: 'u1', name: 'Ana', email: 'ana@example.com' } as {
            id: string;
            name: string;
            email: string;
        } | null,
        isResolved: true
    }
}));
vi.mock('../../../src/hooks/use-account-permissions', () => ({
    useAccountPermissions: () => session.value
}));

vi.mock('../../../src/lib/api/client', () => ({
    apiClient: { get: vi.fn(), getProtected: vi.fn(), postProtected: vi.fn() }
}));
vi.mock('../../../src/lib/auth-client', () => ({
    resendVerificationEmail: vi.fn(async () => ({ error: null }))
}));

import { apiClient } from '../../../src/lib/api/client';
import { resendVerificationEmail } from '../../../src/lib/auth-client';

const mockGet = vi.mocked(apiClient.get);
const mockPost = vi.mocked(apiClient.postProtected);
const mockGetProtected = vi.mocked(apiClient.getProtected);

const VENUE_ID = '11111111-1111-4111-8111-111111111111';
const EVENT_ID = '22222222-2222-4222-8222-222222222222';
const ONCE_EVENT = {
    id: EVENT_ID,
    recurrence: 'once',
    date: '2099-12-31',
    weekday: null
} as const;
const SIGN_IN = '/es/auth/signin/?redirect=/es/comer-y-salir/x/';

const OPEN_STATUS = {
    ok: true as const,
    data: { open: true, full: false, closesAt: null, maxCompanions: 3 }
};

function renderIsland(event: Parameters<typeof VenueGuestListSignup>[0]['event'] = ONCE_EVENT) {
    return render(
        <VenueGuestListSignup
            venueId={VENUE_ID}
            event={event}
            locale="es"
            signInHref={SIGN_IN}
        />
    );
}

beforeEach(() => {
    vi.clearAllMocks();
    mockGetProtected.mockResolvedValue({ ok: true, data: { items: [] } });
    session.value = {
        user: { id: 'u1', name: 'Ana', email: 'ana@example.com' },
        isResolved: true
    };
});

describe('VenueGuestListSignup states', () => {
    it('renders nothing when the event has no list (404)', async () => {
        // Arrange
        mockGet.mockResolvedValue({ ok: false, error: { status: 404, message: 'nf' } });

        // Act
        const { container } = renderIsland();

        // Assert
        await waitFor(() => expect(mockGet).toHaveBeenCalled());
        expect(container.firstChild).toBeNull();
    });

    it('asks the public status route for the venue, the event and the date', async () => {
        // Arrange
        mockGet.mockResolvedValue(OPEN_STATUS);

        // Act
        renderIsland();

        // Assert
        await screen.findByRole('button', { name: 'Anotarme' });
        expect(mockGet).toHaveBeenCalledWith({
            path: `/api/v1/public/venues/${VENUE_ID}/events/${EVENT_ID}/guest-list-status`,
            params: { date: '2099-12-31' }
        });
    });

    it('shows the form with a companions input bounded by maxCompanions and the 90-day privacy text', async () => {
        // Arrange
        mockGet.mockResolvedValue(OPEN_STATUS);

        // Act
        renderIsland();
        const input = await screen.findByRole('spinbutton');

        // Assert
        expect(input).toHaveAttribute('min', '0');
        expect(input).toHaveAttribute('max', '3');
        fireEvent.change(input, { target: { value: '9' } });
        expect(input).toHaveValue(3);
        expect(screen.getByText(/90 días/)).toBeInTheDocument();
    });

    it('hides the companions input when the venue allows none', async () => {
        // Arrange
        mockGet.mockResolvedValue({
            ok: true,
            data: { open: true, full: false, closesAt: null, maxCompanions: 0 }
        });

        // Act
        renderIsland();

        // Assert
        await screen.findByRole('button', { name: 'Anotarme' });
        expect(screen.queryByRole('spinbutton')).not.toBeInTheDocument();
    });

    it('shows "Lista llena" and no form when the list is full', async () => {
        // Arrange
        mockGet.mockResolvedValue({
            ok: true,
            data: { open: false, full: true, closesAt: null, maxCompanions: 3 }
        });

        // Act
        renderIsland();

        // Assert
        expect(await screen.findByTestId('guest-list-full')).toHaveTextContent('Lista llena');
        expect(screen.queryByRole('button', { name: 'Anotarme' })).not.toBeInTheDocument();
    });

    it('shows "Lista cerrada" and no form when the list is closed', async () => {
        // Arrange
        mockGet.mockResolvedValue({
            ok: true,
            data: { open: false, full: false, closesAt: null, maxCompanions: 3 }
        });

        // Act
        renderIsland();

        // Assert
        expect(await screen.findByTestId('guest-list-closed')).toHaveTextContent('Lista cerrada');
        expect(screen.queryByRole('button', { name: 'Anotarme' })).not.toBeInTheDocument();
    });

    it('asks a signed-out visitor to sign in, with the sign-in link and no form', async () => {
        // Arrange
        session.value = { user: null, isResolved: true };
        mockGet.mockResolvedValue(OPEN_STATUS);

        // Act
        renderIsland();

        // Assert
        const link = await screen.findByTestId('guest-list-sign-in');
        expect(link).toHaveAttribute('href', SIGN_IN);
        expect(screen.queryByRole('button', { name: 'Anotarme' })).not.toBeInTheDocument();
    });

    it('shows neither the form nor the sign-in link while the session is unresolved', async () => {
        // Arrange
        session.value = { user: null, isResolved: false };
        mockGet.mockResolvedValue(OPEN_STATUS);

        // Act
        renderIsland();

        // Assert
        await waitFor(() => expect(mockGet).toHaveBeenCalled());
        await screen.findByRole('heading', { name: 'Lista de invitados' });
        expect(screen.queryByTestId('guest-list-sign-in')).not.toBeInTheDocument();
        expect(screen.queryByRole('button', { name: 'Anotarme' })).not.toBeInTheDocument();
    });

    it('shows the place and its code, not the form, to someone already signed up (P-167)', async () => {
        // Arrange
        mockGet.mockResolvedValue(OPEN_STATUS);
        mockGetProtected.mockResolvedValue({
            ok: true,
            data: {
                items: [
                    {
                        eventId: EVENT_ID,
                        occurrenceDate: '2099-12-31',
                        status: 'CONFIRMED',
                        shortCode: 'AB12CD'
                    }
                ]
            }
        });

        // Act
        renderIsland();

        // Assert
        expect(await screen.findByTestId('guest-list-registered')).toHaveTextContent('AB12CD');
        expect(screen.queryByRole('button', { name: 'Anotarme' })).not.toBeInTheDocument();
    });

    it('writes the closing time in 24 h, with a single period (P-158)', async () => {
        // Arrange: 00:00 UTC is 21:00 in Argentina.
        mockGet.mockResolvedValue({
            ok: true,
            data: { ...OPEN_STATUS.data, closesAt: '2100-01-01T00:00:00.000Z' }
        });

        // Act
        renderIsland();

        // Assert
        expect(await screen.findByText('La lista cierra a las 21:00.')).toBeInTheDocument();
    });

    it('offers a date selector for a weekly event', async () => {
        // Arrange
        mockGet.mockResolvedValue(OPEN_STATUS);

        // Act
        renderIsland({ id: EVENT_ID, recurrence: 'weekly', date: null, weekday: 5 });

        // Assert
        const select = await screen.findByRole('combobox');
        expect(select.querySelectorAll('option').length).toBeGreaterThanOrEqual(2);
        expect(select.querySelectorAll('option').length).toBeLessThanOrEqual(3);
    });
});

describe('VenueGuestListSignup submit', () => {
    it('registers with the companions and shows the short code', async () => {
        // Arrange
        mockGet.mockResolvedValue(OPEN_STATUS);
        mockPost.mockResolvedValue({ ok: true, data: { id: 'e1', shortCode: 'K7Q2M9' } });
        renderIsland();
        fireEvent.change(await screen.findByRole('spinbutton'), { target: { value: '2' } });

        // Act
        fireEvent.click(screen.getByRole('button', { name: 'Anotarme' }));

        // Assert
        expect(await screen.findByText('Tu código: K7Q2M9')).toBeInTheDocument();
        expect(mockPost).toHaveBeenCalledWith({
            path: '/api/v1/protected/guest-list-entries',
            body: { eventId: EVENT_ID, date: '2099-12-31', companions: 2 }
        });
    });

    it('turns a LIST_FULL answer into the full state', async () => {
        // Arrange
        mockGet.mockResolvedValue(OPEN_STATUS);
        mockPost.mockResolvedValue({
            ok: false,
            error: { status: 409, message: 'full', code: 'LIST_FULL', reason: 'LIST_FULL' }
        });
        renderIsland();

        // Act
        fireEvent.click(await screen.findByRole('button', { name: 'Anotarme' }));

        // Assert
        expect(await screen.findByTestId('guest-list-full')).toBeInTheDocument();
    });

    it('shows the email-not-verified notice and can resend the verification email', async () => {
        // Arrange
        mockGet.mockResolvedValue(OPEN_STATUS);
        mockPost.mockResolvedValue({
            ok: false,
            error: { status: 403, message: 'unverified', code: 'EMAIL_NOT_VERIFIED' }
        });
        renderIsland();
        fireEvent.click(await screen.findByRole('button', { name: 'Anotarme' }));

        // Act
        const notice = await screen.findByTestId('guest-list-email-not-verified');
        fireEvent.click(screen.getByRole('button', { name: 'Reenviar email de verificación' }));

        // Assert
        expect(notice).toHaveTextContent('verificar tu email');
        await waitFor(() =>
            expect(resendVerificationEmail).toHaveBeenCalledWith({
                email: 'ana@example.com',
                callbackURL: `${window.location.origin}/es/auth/continuar/?returnUrl=%2F`
            })
        );
        expect(
            await screen.findByText('Te mandamos el email de verificación.')
        ).toBeInTheDocument();
    });

    it('says the visitor is already on the list', async () => {
        // Arrange
        mockGet.mockResolvedValue(OPEN_STATUS);
        mockPost.mockResolvedValue({
            ok: false,
            error: { status: 409, message: 'dup', reason: 'ALREADY_REGISTERED' }
        });
        renderIsland();

        // Act
        fireEvent.click(await screen.findByRole('button', { name: 'Anotarme' }));

        // Assert
        expect(await screen.findByText(/Ya estás anotado en esta fecha/)).toBeInTheDocument();
    });
});
