/**
 * @file VenueEventsManager.suspension.test.tsx
 * @description HOS-2269: the manager confirms, calls the suspend/resume routes,
 * updates the entry without dirtying the agenda, maps the refusals, and a later
 * agenda save never sends `suspendedForDate`.
 */
import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { VenueEventsManager } from '../../../src/components/venue/VenueEventsManager.client';

vi.mock('../../../src/lib/i18n', async (importOriginal) => ({
    ...(await importOriginal<typeof import('../../../src/lib/i18n')>()),
    createTranslations: () => ({
        t: (key: string, fallback?: string) => fallback ?? key,
        tPlural: (key: string) => key
    })
}));

vi.mock('../../../src/lib/api/client', () => ({
    apiClient: {
        get: vi.fn(),
        getProtected: vi.fn(),
        put: vi.fn(),
        postProtected: vi.fn(),
        delete: vi.fn()
    }
}));

const { confirmMock } = vi.hoisted(() => ({
    confirmMock: vi.fn<(options: unknown) => Promise<boolean>>()
}));
vi.mock('../../../src/lib/forms/show-confirmation-dialog', () => ({
    showConfirmationDialog: confirmMock
}));

import { apiClient } from '../../../src/lib/api/client';

const mockGet = vi.mocked(apiClient.getProtected);
const mockPut = vi.mocked(apiClient.put);
const mockPost = vi.mocked(apiClient.postProtected);

const LISTING = '22222222-2222-4222-8222-222222222222';
const EVENT_ID = '33333333-3333-4333-8333-333333333333';
const WEEKDAYS = ['Domingo', 'Lunes', 'Martes', 'Miércoles', 'Jueves', 'Viernes', 'Sábado'];

const stored = (suspendedForDate: string | null) => ({
    ok: true as const,
    data: {
        events: [
            {
                id: EVENT_ID,
                title: 'Jueves de jazz',
                description: null,
                recurrence: 'weekly',
                date: null,
                weekday: 4,
                startTime: '21:00',
                endTime: null,
                isActive: true,
                suspendedForDate
            }
        ]
    }
});

async function mount() {
    render(
        <VenueEventsManager
            listingId={LISTING}
            locale="es"
            weekdayLabels={WEEKDAYS}
            sectionState="available"
        />
    );
    // Events start collapsed (P-044).
    fireEvent.click(await screen.findByRole('button', { name: 'Editar Jueves de jazz' }));
}

beforeEach(() => {
    vi.clearAllMocks();
    confirmMock.mockResolvedValue(true);
});

describe('VenueEventsManager suspension (HOS-2269)', () => {
    it('asks for confirmation, posts to the suspend route and shows Reanudar without dirtying the agenda', async () => {
        mockGet.mockResolvedValue(stored(null));
        mockPost.mockResolvedValue({
            ok: true as const,
            data: { id: EVENT_ID, suspendedForDate: '2999-12-24' }
        });
        await mount();

        fireEvent.click(await screen.findByRole('button', { name: 'Suspender evento' }));

        await waitFor(() => expect(mockPost).toHaveBeenCalledTimes(1));
        expect(mockPost.mock.calls[0]?.[0].path).toBe(
            `/api/v1/protected/venues/${LISTING}/events/${EVENT_ID}/suspend`
        );
        const options = confirmMock.mock.calls[0]?.[0] as { message: string };
        expect(options.message).toBe(
            'Se les avisa por correo a quienes tocaron Avisame. Afecta solo a la próxima fecha; el evento vuelve solo.'
        );
        expect(await screen.findByRole('button', { name: 'Reanudar' })).toBeDefined();
        expect(screen.getByText(/^Suspendido el /)).toBeDefined();
        expect(screen.queryByRole('button', { name: 'Guardar cambios' })).toBeNull();
    });

    it('does not call the API when the owner cancels the confirmation', async () => {
        mockGet.mockResolvedValue(stored(null));
        confirmMock.mockResolvedValue(false);
        await mount();

        fireEvent.click(await screen.findByRole('button', { name: 'Suspender evento' }));

        await waitFor(() => expect(confirmMock).toHaveBeenCalled());
        expect(mockPost).not.toHaveBeenCalled();
    });

    it('posts to the resume route and clears the label', async () => {
        mockGet.mockResolvedValue(stored('2999-12-24'));
        mockPost.mockResolvedValue({
            ok: true as const,
            data: { id: EVENT_ID, suspendedForDate: null }
        });
        await mount();

        fireEvent.click(await screen.findByRole('button', { name: 'Reanudar' }));

        await waitFor(() => expect(mockPost).toHaveBeenCalledTimes(1));
        expect(mockPost.mock.calls[0]?.[0].path).toBe(
            `/api/v1/protected/venues/${LISTING}/events/${EVENT_ID}/resume`
        );
        expect(await screen.findByRole('button', { name: 'Suspender evento' })).toBeDefined();
        expect(screen.queryByText(/^Suspendido el /)).toBeNull();
    });

    it.each([
        [409, 'Este evento ya está suspendido o cambió. Recargá la agenda.'],
        [422, 'Este evento no tiene una próxima fecha para suspender.'],
        [403, 'No tenés permiso para suspender este evento.'],
        [500, 'No se pudo suspender el evento. Probá de nuevo.']
    ])('shows the message for a %s refusal and keeps the state', async (status, text) => {
        mockGet.mockResolvedValue(stored(null));
        mockPost.mockResolvedValue({
            ok: false as const,
            error: { status, message: 'x' }
        } as never);
        await mount();

        fireEvent.click(await screen.findByRole('button', { name: 'Suspender evento' }));

        expect(await screen.findByText(text)).toBeDefined();
        expect(screen.getByRole('button', { name: 'Suspender evento' })).toBeDefined();
    });

    it('saving the agenda keeps the suspension: the PUT body carries no suspendedForDate', async () => {
        mockGet.mockResolvedValue(stored('2999-12-24'));
        mockPut.mockResolvedValue({ ok: true as const, data: { events: [] } });
        await mount();

        const title = (await screen.findByLabelText('Título')) as HTMLInputElement;
        fireEvent.change(title, { target: { value: `${title.value} ` } });
        fireEvent.click(screen.getByRole('button', { name: 'Guardar cambios' }));

        await waitFor(() => expect(mockPut).toHaveBeenCalledTimes(1));
        const body = mockPut.mock.calls[0]?.[0].body as { events: Array<Record<string, unknown>> };
        expect(body.events[0]).not.toHaveProperty('suspendedForDate');
        expect(screen.getByRole('button', { name: 'Reanudar' })).toBeDefined();
    });
});
