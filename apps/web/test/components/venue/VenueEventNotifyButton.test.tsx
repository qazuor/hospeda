/**
 * @file VenueEventNotifyButton.test.tsx
 * @description «Avisame» island of a venue agenda event (HOS-2266): the ONE shared
 * `notification-state` call for N buttons plus the header button, the sign-in link,
 * subscribe / cancel, the inline «follow the venue» prompt (decision 13) in both
 * answers, and its independence from «Avisame».
 */

import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { VenueEventNotifyButton } from '../../../src/components/venue/VenueEventNotifyButton.client';
import { VenueFollowButton } from '../../../src/components/venue/VenueFollowButton.client';
import { resetVenueNotificationStore } from '../../../src/lib/venue/venue-notification-store';

vi.mock('../../../src/lib/auth-cache', () => ({
    resolveSession: vi.fn(async () => ({ isAuthenticated: true }))
}));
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
    subscribedEventIds = [] as string[],
    unsendableEventIds = [] as string[],
    reminderDates = {} as Record<string, string>
}: {
    following?: boolean;
    subscribedEventIds?: string[];
    unsendableEventIds?: string[];
    reminderDates?: Record<string, string>;
} = {}) => ({
    ok: true as const,
    data: { following, subscribedEventIds, unsendableEventIds, reminderDates }
});

type EventShape = {
    readonly recurrence: 'once' | 'weekly';
    readonly date: string | null;
    readonly weekday: number | null;
    readonly startTime: string;
};

const FAR_EVENT = {
    recurrence: 'once',
    date: '2099-01-01',
    weekday: null,
    startTime: '21:00'
} as const;

function renderButton(eventId = EVENT_A, event: typeof FAR_EVENT | EventShape = FAR_EVENT) {
    return (
        <VenueEventNotifyButton
            venueId={VENUE_ID}
            eventId={eventId}
            locale="es"
            event={event}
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

    it('shows the disabled «no avisos» text on a 422 NOTIFICATIONS_NOT_AVAILABLE', async () => {
        // Arrange
        mockGet.mockResolvedValue(state());
        mockPut.mockResolvedValue({
            ok: false,
            error: { status: 422, message: 'x', details: { reason: 'NOTIFICATIONS_NOT_AVAILABLE' } }
        });
        render(renderButton());

        // Act
        fireEvent.click(await readyButton('Avisame'));

        // Assert
        const note = await screen.findByTestId('venue-event-notify-disabled');
        expect(note).toHaveTextContent('Este local ya no ofrece avisos.');
        expect(screen.queryByRole('button', { name: 'Avisame' })).not.toBeInTheDocument();
    });
});

describe('a reminder that can no longer be sent (HOS-3207)', () => {
    // Event today 2026-12-22 at 13:00 local: its reminder left yesterday 18:00.
    const TODAY_13 = {
        recurrence: 'once',
        date: '2026-12-22',
        weekday: null,
        startTime: '13:00'
    } as const;

    afterEach(() => {
        vi.useRealTimers();
    });

    it('AC-1: offers a disabled text instead of «Avisame» after the send time', async () => {
        // Arrange: 10:00 local the day of the event.
        vi.useFakeTimers({ toFake: ['Date'] });
        vi.setSystemTime(new Date('2026-12-22T13:00:00Z'));
        mockGet.mockResolvedValue(state());

        // Act
        render(renderButton(EVENT_A, TODAY_13));

        // Assert
        const note = await screen.findByTestId('venue-event-notify-disabled');
        expect(note).toHaveTextContent('Es muy tarde para recordártelo.');
        expect(screen.queryByRole('button', { name: 'Avisame' })).not.toBeInTheDocument();
        expect(mockPut).not.toHaveBeenCalled();
    });

    it('AC-1: also for a visitor without session', async () => {
        // Arrange
        vi.useFakeTimers({ toFake: ['Date'] });
        vi.setSystemTime(new Date('2026-12-22T13:00:00Z'));
        mockGet.mockResolvedValue({ ok: false, error: { status: 401, message: 'no' } });

        // Act
        render(renderButton(EVENT_A, TODAY_13));

        // Assert
        await screen.findByTestId('venue-event-notify-disabled');
        expect(screen.queryByRole('link', { name: 'Avisame' })).not.toBeInTheDocument();
    });

    it('AC-3: a subscription the server flags as unsendable stops showing «Te avisamos»', async () => {
        // Arrange: the server dropped it from subscribedEventIds (weekly discarded, or inside the lead).
        mockGet.mockResolvedValue(state({ unsendableEventIds: [EVENT_A] }));

        // Act
        render(renderButton(EVENT_A, TODAY_13));

        // Assert
        await screen.findByTestId('venue-event-notify-disabled');
        expect(screen.queryByRole('button', { name: 'Te avisamos' })).not.toBeInTheDocument();
    });

    it('a subscription the server keeps (already sent, or pending) shows «Te avisamos» with cancel, even after the send time', async () => {
        // Arrange: 10:00 local the day of the event, the reminder already left yesterday.
        vi.useFakeTimers({ toFake: ['Date'] });
        vi.setSystemTime(new Date('2026-12-22T13:00:00Z'));
        mockGet.mockResolvedValue(state({ subscribedEventIds: [EVENT_A] }));
        mockDelete.mockResolvedValue({ ok: true, data: { subscribed: false } });

        // Act
        render(renderButton(EVENT_A, TODAY_13));
        const button = await screen.findByRole('button', { name: 'Te avisamos' });

        // Assert
        expect(button).toHaveAttribute('title', 'Cancelar el aviso');
        expect(screen.queryByTestId('venue-event-notify-disabled')).not.toBeInTheDocument();
    });

    it('renders nothing when the state call says the venue is missing (404), not the no-notices note', async () => {
        // Arrange
        mockGet.mockResolvedValue({ ok: false, error: { status: 404, message: 'x' } });

        // Act
        const { container } = render(renderButton());

        // Assert
        await waitFor(() => expect(container.firstChild).toBeNull());
        expect(screen.queryByTestId('venue-event-notify-disabled')).not.toBeInTheDocument();
    });

    it('swaps to the disabled text when the API answers 409 REMINDER_TOO_LATE', async () => {
        // Arrange: the browser clock thinks it is early; the server disagrees.
        mockGet.mockResolvedValue(state());
        mockPut.mockResolvedValue({
            ok: false,
            error: {
                status: 409,
                code: 'REMINDER_TOO_LATE',
                message: 'x',
                details: { reason: 'REMINDER_TOO_LATE' }
            }
        });
        render(renderButton());

        // Act
        fireEvent.click(await readyButton('Avisame'));

        // Assert
        const note = await screen.findByTestId('venue-event-notify-disabled');
        expect(note).toHaveTextContent('Es muy tarde para recordártelo.');
    });
});

describe('the day the reminder is for (HOS-3207)', () => {
    afterEach(() => {
        vi.useRealTimers();
    });

    const WEEKLY_THU = {
        recurrence: 'weekly',
        date: null,
        weekday: 4,
        startTime: '13:00'
    } as const;

    it('names the date of an existing subscription', async () => {
        mockGet.mockResolvedValue(
            state({
                subscribedEventIds: [EVENT_A],
                reminderDates: { [EVENT_A]: '2026-12-31' }
            })
        );

        render(renderButton(EVENT_A, WEEKLY_THU));

        expect(
            await screen.findByRole('button', { name: 'Te avisamos para el jueves 31/12' })
        ).toBeInTheDocument();
    });

    it('offers «Avisame» on a weekly event too late this week and names next week after the PUT', async () => {
        // Arrange: Thursday 10:00 local, the reminder of today already left.
        vi.useFakeTimers({ toFake: ['Date'] });
        vi.setSystemTime(new Date('2026-12-24T13:00:00Z'));
        mockGet.mockResolvedValue(state({ following: true }));
        mockPut.mockResolvedValue({
            ok: true,
            data: { subscribed: true, reminderDate: '2026-12-31' }
        });
        render(renderButton(EVENT_A, WEEKLY_THU));

        // Act
        fireEvent.click(await readyButton('Avisame'));

        // Assert
        expect(
            await screen.findByRole('button', { name: 'Te avisamos para el jueves 31/12' })
        ).toBeInTheDocument();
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
