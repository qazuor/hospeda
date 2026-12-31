import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { VenueEventsManager } from '../../../src/components/venue/VenueEventsManager.client';

vi.mock('../../../src/lib/i18n', async (importOriginal) => ({
    ...(await importOriginal<typeof import('../../../src/lib/i18n')>()),
    createTranslations: () => ({
        t: (key: string, fallback?: string, params?: Record<string, unknown>) =>
            (fallback ?? key).replace(/\{\{(\w+)\}\}/g, (_match: string, name: string) =>
                String(params?.[name] ?? `{{${name}}}`)
            ),
        tPlural: (key: string, count: number) => `${key}:${count}`
    })
}));
vi.mock('../../../src/lib/api/client', () => ({
    apiClient: { get: vi.fn(), getProtected: vi.fn(), put: vi.fn(), delete: vi.fn() }
}));

import { apiClient } from '../../../src/lib/api/client';

const mockGet = vi.mocked(apiClient.getProtected);
const mockPut = vi.mocked(apiClient.put);
const WEEKDAYS = ['Domingo', 'Lunes', 'Martes', 'Miércoles', 'Jueves', 'Viernes', 'Sábado'];

function load(input: { recurrenceAllowed: boolean; events?: Array<Record<string, unknown>> }) {
    mockGet.mockResolvedValue({
        ok: true as const,
        data: {
            events: input.events ?? [],
            limits: {
                maxActiveEvents: 10,
                activeCount: 0,
                recurrenceAllowed: input.recurrenceAllowed
            }
        }
    } as never);
    mockPut.mockResolvedValue({ ok: true as const, data: { events: [] } } as never);
    render(
        <VenueEventsManager
            listingId="22222222-2222-4222-8222-222222222222"
            locale="es"
            weekdayLabels={WEEKDAYS}
            recurrenceUpsellPlanName="Plan X"
        />
    );
}

/** The button is disabled while the agenda loads, and a click on it then does nothing. */
async function clickAddEvent() {
    const button = await screen.findByRole('button', { name: 'Agregar evento' });
    await waitFor(() => expect(button).toBeEnabled());
    fireEvent.click(button);
}

beforeEach(() => {
    vi.clearAllMocks();
});

describe('VenueEventsManager recurrence gate', () => {
    it('defaults new events to once and hides weekly without the grant', async () => {
        // Arrange
        load({ recurrenceAllowed: false });

        // Act
        await clickAddEvent();

        // Assert
        expect(screen.getByLabelText('Un solo día')).toBeChecked();
        expect(screen.queryByLabelText('Todas las semanas')).toBeNull();
        expect(
            screen.getByText('Los eventos semanales están disponibles desde el plan Plan X.')
        ).toBeTruthy();
    });

    it('offers weekly when recurrence is allowed', async () => {
        // Arrange
        load({ recurrenceAllowed: true });

        // Act
        await clickAddEvent();

        // Assert
        expect(screen.getByLabelText('Un solo día')).toBeChecked();
        expect(screen.getByLabelText('Todas las semanas')).toBeInTheDocument();
    });

    it('shows the draft badge and an unchecked, disabled switch without the grant', async () => {
        // Arrange
        load({
            recurrenceAllowed: false,
            events: [
                {
                    id: '33333333-3333-4333-8333-333333333333',
                    title: 'Semanal',
                    description: null,
                    recurrence: 'weekly',
                    date: null,
                    weekday: 2,
                    startTime: '21:00',
                    endTime: '23:00',
                    isActive: true,
                    isPast: false,
                    isDraftByPlan: true
                }
            ]
        });
        const active = await screen.findByLabelText(/^Activo/);

        // Assert: the draft is not live under this plan, so the switch says so (HOS-3194).
        expect(screen.getByText('Borrador: tu plan no incluye eventos recurrentes')).toBeTruthy();
        expect(active).not.toBeChecked();
        expect(active).toBeDisabled();
        expect(active.closest('label')).toHaveTextContent(
            'Para publicarlo o reactivarlo necesitás el plan Plan X.'
        );
    });

    it('keeps the switch of a weekly event live when the plan has recurrence', async () => {
        // Arrange
        load({
            recurrenceAllowed: true,
            events: [
                {
                    id: '33333333-3333-4333-8333-333333333333',
                    title: 'Semanal',
                    description: null,
                    recurrence: 'weekly',
                    date: null,
                    weekday: 2,
                    startTime: '21:00',
                    endTime: '23:00',
                    isActive: true,
                    isPast: false,
                    isDraftByPlan: false
                }
            ]
        });

        // Assert
        const active = await screen.findByLabelText(/^Activo/);
        expect(active).toBeChecked();
        expect(active).toBeEnabled();
    });

    it('clears the draft badge when a stored weekly becomes a one-off event', async () => {
        // Arrange
        load({
            recurrenceAllowed: false,
            events: [
                {
                    id: '33333333-3333-4333-8333-333333333333',
                    title: 'Semanal',
                    description: null,
                    recurrence: 'weekly',
                    date: null,
                    weekday: 2,
                    startTime: '21:00',
                    endTime: '23:00',
                    isActive: false,
                    isPast: false,
                    isDraftByPlan: true
                }
            ]
        });

        // Act
        fireEvent.click(await screen.findByLabelText('Un solo día'));

        // Assert
        expect(screen.queryByText('Borrador: tu plan no incluye eventos recurrentes')).toBeNull();
    });

    it('recurrence ENTITLEMENT_REQUIRED shows its upsell, not the section lock', async () => {
        // Arrange
        load({ recurrenceAllowed: true });
        mockPut.mockResolvedValue({
            ok: false as const,
            error: {
                status: 403,
                code: 'ENTITLEMENT_REQUIRED',
                message: 'Entitlement required',
                details: { entitlementKey: 'venue_event_recurrence' }
            }
        } as never);

        // Act
        await clickAddEvent();
        fireEvent.click(screen.getByRole('button', { name: 'Guardar cambios' }));

        // Assert
        expect(
            await screen.findAllByText(
                'Los eventos semanales están disponibles desde el plan Plan X.'
            )
        ).toHaveLength(2);
        expect(screen.queryByText(/Mantener una agenda de eventos está disponible/)).toBeNull();
    });
});
