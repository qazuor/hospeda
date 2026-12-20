/**
 * @file VenueEventNotifyButton.test.tsx
 * @description «Avisame» island of a venue agenda event (HOS-2266): the ONE shared
 * `notification-state` call for N buttons plus the header button, the sign-in link,
 * subscribe / cancel, the inline «follow the venue» prompt (decision 13) in both
 * answers, and its independence from «Avisame».
 */

import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { VenueEventNotifyButton } from '../../../src/components/venue/VenueEventNotifyButton.client';
import { VenueFollowButton } from '../../../src/components/venue/VenueFollowButton.client';
import { resetVenueNotificationStore } from '../../../src/lib/venue/venue-notification-store';

vi.mock('../../../src/lib/api/client', () => ({
    apiClient: { getProtected: vi.fn(), put: vi.fn(), delete: vi.fn() }
}));

import { apiClient } from '../../../src/lib/api/client';

const mockGet = vi.mocked(apiClient.getProtected);
const mockPut = vi.mocked(apiClient.put);
const mockDelete = vi.mocked(apiClient.delete);

const VENUE_ID = '11111111-1111-4111-8111-111111111111';
const EVENT_A = '22222222-2222-4222-8222-222222222222';
const EVENT_B = '33333333-3333-4333-8333-333333333333';
const SIGN_IN = '/es/auth/signin/?redirect=/es/comer-y-salir/x/';
const FOLLOW_PATH = `/api/v1/protected/venues/${VENUE_ID}/follow`;
const SUB_PATH = (eventId: string) =>
    `/api/v1/protected/venues/${VENUE_ID}/events/${eventId}/subscription`;

const state = ({
    following = false,
    subscribedEventIds = [] as string[]
}: {
    following?: boolean;
    subscribedEventIds?: string[];
} = {}) => ({
    ok: true as const,
    data: { following, subscribedEventIds }
});

function renderButton(eventId = EVENT_A) {
    return (
        <VenueEventNotifyButton
            venueId={VENUE_ID}
            eventId={eventId}
            locale="es"
            signInHref={SIGN_IN}
        />
    );
}

async function readyButton(name: string) {
    const button = await screen.findByRole('button', { name });
    await waitFor(() => expect(button).toBeEnabled());
    return button;
}

beforeEach(() => {
    vi.clearAllMocks();
    resetVenueNotificationStore();
});

describe('shared state call', () => {
    it('calls notification-state ONCE for the header button and three event buttons', async () => {
        // Arrange
        mockGet.mockResolvedValue(state({ subscribedEventIds: [EVENT_B] }));

        // Act
        render(
            <>
                <VenueFollowButton
                    venueId={VENUE_ID}
                    locale="es"
                    signInHref={SIGN_IN}
                />
                {renderButton(EVENT_A)}
                {renderButton(EVENT_B)}
                {renderButton('44444444-4444-4444-8444-444444444444')}
            </>
        );

        // Assert
        await screen.findByRole('button', { name: 'Te avisamos' });
        expect(screen.getAllByRole('button', { name: 'Avisame' })).toHaveLength(2);
        expect(mockGet).toHaveBeenCalledTimes(1);
    });
});

describe('VenueEventNotifyButton', () => {
    it('is a sign-in link that returns to the listing for a visitor without session', async () => {
        // Arrange
        mockGet.mockResolvedValue({ ok: false, error: { status: 401, message: 'no' } });

        // Act
        render(renderButton());

        // Assert
        const link = await screen.findByRole('link', { name: 'Avisame' });
        expect(link).toHaveAttribute('href', SIGN_IN);
        expect(mockPut).not.toHaveBeenCalled();
    });

    it('subscribes with a PUT and shows «Te avisamos»', async () => {
        // Arrange
        mockGet.mockResolvedValue(state({ following: true }));
        mockPut.mockResolvedValue({ ok: true, data: { subscribed: true } });
        render(renderButton());

        // Act
        fireEvent.click(await readyButton('Avisame'));

        // Assert
        await screen.findByRole('button', { name: 'Te avisamos' });
        expect(mockPut).toHaveBeenCalledWith({ path: SUB_PATH(EVENT_A) });
        expect(screen.queryByTestId('venue-follow-prompt')).not.toBeInTheDocument();
    });

    it('cancels a subscribed event with a DELETE', async () => {
        // Arrange
        mockGet.mockResolvedValue(state({ subscribedEventIds: [EVENT_A] }));
        mockDelete.mockResolvedValue({ ok: true, data: { subscribed: false } });
        render(renderButton());

        // Act
        fireEvent.click(await readyButton('Te avisamos'));

        // Assert
        await screen.findByRole('button', { name: 'Avisame' });
        expect(mockDelete).toHaveBeenCalledWith({ path: SUB_PATH(EVENT_A) });
    });

    it('shows the limit message on LIMIT_REACHED', async () => {
        // Arrange
        mockGet.mockResolvedValue(state());
        mockPut.mockResolvedValue({
            ok: false,
            error: { status: 403, message: 'x', code: 'LIMIT_REACHED' }
        });
        render(renderButton());

        // Act
        fireEvent.click(await readyButton('Avisame'));

        // Assert
        expect(await screen.findByRole('alert')).toHaveTextContent(/máximo de avisos/);
    });

    it('says the event is gone on a 404', async () => {
        // Arrange
        mockGet.mockResolvedValue(state());
        mockPut.mockResolvedValue({ ok: false, error: { status: 404, message: 'x' } });
        render(renderButton());

        // Act
        fireEvent.click(await readyButton('Avisame'));

        // Assert
        expect(await screen.findByRole('alert')).toHaveTextContent(/ya no está disponible/);
    });

    it('hides itself on a 422 NOTIFICATIONS_NOT_AVAILABLE', async () => {
        // Arrange
        mockGet.mockResolvedValue(state());
        mockPut.mockResolvedValue({
            ok: false,
            error: { status: 422, message: 'x', details: { reason: 'NOTIFICATIONS_NOT_AVAILABLE' } }
        });
        const { container } = render(renderButton());

        // Act
        fireEvent.click(await readyButton('Avisame'));

        // Assert
        await waitFor(() => expect(container.firstChild).toBeNull());
    });
});

describe('follow prompt (decision 13)', () => {
    it('asks inline after «Avisame» when the visitor does not follow, and «Seguir al local» follows', async () => {
        // Arrange
        mockGet.mockResolvedValue(state());
        mockPut.mockResolvedValue({ ok: true, data: { subscribed: true } });
        render(
            <>
                <VenueFollowButton
                    venueId={VENUE_ID}
                    locale="es"
                    signInHref={SIGN_IN}
                />
                {renderButton()}
            </>
        );
        fireEvent.click(await readyButton('Avisame'));
        const prompt = await screen.findByTestId('venue-follow-prompt');
        expect(prompt).toHaveTextContent(
            '¿Querés también seguir a este local para enterarte de los eventos nuevos?'
        );
        mockPut.mockResolvedValue({ ok: true, data: { following: true } });

        // Act
        fireEvent.click(screen.getByTestId('venue-follow-prompt-yes'));

        // Assert
        await screen.findByTestId('venue-follow-prompt-done');
        expect(mockPut).toHaveBeenCalledWith({ path: SUB_PATH(EVENT_A) });
        expect(mockPut).toHaveBeenCalledWith({ path: FOLLOW_PATH });
        // The header button reads the same store, so it flips to «Siguiendo».
        expect(await screen.findByRole('button', { name: 'Siguiendo' })).toBeInTheDocument();
        expect(screen.getByRole('button', { name: 'Te avisamos' })).toBeInTheDocument();
    });

    it('«No, gracias» closes the prompt, does NOT follow and keeps the reminder', async () => {
        // Arrange
        mockGet.mockResolvedValue(state());
        mockPut.mockResolvedValue({ ok: true, data: { subscribed: true } });
        render(renderButton());
        fireEvent.click(await readyButton('Avisame'));
        await screen.findByTestId('venue-follow-prompt');

        // Act
        fireEvent.click(screen.getByTestId('venue-follow-prompt-no'));

        // Assert
        await waitFor(() =>
            expect(screen.queryByTestId('venue-follow-prompt')).not.toBeInTheDocument()
        );
        expect(mockPut).toHaveBeenCalledTimes(1);
        expect(mockPut).not.toHaveBeenCalledWith({ path: FOLLOW_PATH });
        expect(screen.getByRole('button', { name: 'Te avisamos' })).toBeInTheDocument();
    });

    it('saves «Avisame» BEFORE the prompt and does not wait for the answer', async () => {
        // Arrange
        mockGet.mockResolvedValue(state());
        mockPut.mockResolvedValue({ ok: true, data: { subscribed: true } });
        render(renderButton());

        // Act
        fireEvent.click(await readyButton('Avisame'));
        await screen.findByTestId('venue-follow-prompt');

        // Assert: the reminder call is done and the button already shows the saved state
        // while the question is still open and unanswered.
        expect(mockPut).toHaveBeenCalledTimes(1);
        expect(mockPut).toHaveBeenCalledWith({ path: SUB_PATH(EVENT_A) });
        expect(screen.getByRole('button', { name: 'Te avisamos' })).toBeInTheDocument();
    });

    it('keeps the reminder when the follow answer fails', async () => {
        // Arrange
        mockGet.mockResolvedValue(state());
        mockPut.mockResolvedValue({ ok: true, data: { subscribed: true } });
        render(renderButton());
        fireEvent.click(await readyButton('Avisame'));
        await screen.findByTestId('venue-follow-prompt');
        mockPut.mockResolvedValue({ ok: false, error: { status: 500, message: 'boom' } });

        // Act
        fireEvent.click(screen.getByTestId('venue-follow-prompt-yes'));

        // Assert
        expect(await screen.findByRole('alert')).toHaveTextContent(/tu aviso quedó guardado/);
        expect(screen.getByRole('button', { name: 'Te avisamos' })).toBeInTheDocument();
    });
});
