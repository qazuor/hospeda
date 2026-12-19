import { UNLIMITED_LIMIT_VALUE } from '@repo/schemas';
import { fireEvent, render, screen } from '@testing-library/react';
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

function row(index: number, overrides: Record<string, unknown> = {}) {
    return {
        id: `33333333-3333-4333-8333-${String(index).padStart(12, '0')}`,
        title: `Evento ${index}`,
        description: null,
        recurrence: 'once',
        date: '2027-01-10',
        weekday: null,
        startTime: '21:00',
        endTime: '23:00',
        isActive: true,
        isPast: false,
        isDraftByPlan: false,
        ...overrides
    };
}

function load(
    input: {
        events?: Array<Record<string, unknown>>;
        maxActiveEvents?: number;
        recurrenceAllowed?: boolean;
        activeLimitOptions?: Array<{ name: string; maxActive: number }>;
    } = {}
) {
    const {
        events = [row(1)],
        maxActiveEvents = 10,
        recurrenceAllowed = true,
        activeLimitOptions = [{ name: 'Plan X', maxActive: 10 }]
    } = input;
    mockGet.mockResolvedValue({
        ok: true as const,
        data: {
            events,
            limits: {
                maxActiveEvents,
                activeCount: 0,
                recurrenceAllowed
            }
        }
    } as never);
    mockPut.mockResolvedValue({ ok: true as const, data: { events: [] } } as never);
    render(
        <VenueEventsManager
            listingId="22222222-2222-4222-8222-222222222222"
            locale="es"
            weekdayLabels={WEEKDAYS}
            activeLimitOptions={activeLimitOptions}
            upsellPlanName="Plan X"
            recurrenceUpsellPlanName="Plan X"
        />
    );
}

beforeEach(() => {
    vi.clearAllMocks();
});

describe('VenueEventsManager active-event limit', () => {
    it('shows the live finite counter and remaining slots', async () => {
        // Arrange / Act
        load({ maxActiveEvents: 10 });

        // Assert
        expect(await screen.findByText('Eventos activos: 1 de 10')).toBeTruthy();
        expect(screen.getByText('quedan 9')).toBeTruthy();
    });

    it('shows the unlimited label without printing the sentinel', async () => {
        // Arrange / Act
        load({ maxActiveEvents: UNLIMITED_LIMIT_VALUE });

        // Assert
        expect(await screen.findByText('Eventos activos: 1 (sin tope)')).toBeTruthy();
        expect(document.body.textContent).not.toContain(String(UNLIMITED_LIMIT_VALUE));
    });

    it('disables adding at the cap and shows quedan 0 with the catalog upsell', async () => {
        // Arrange / Act
        load({ maxActiveEvents: 1 });

        // Assert
        expect(await screen.findByRole('button', { name: 'Agregar evento' })).toBeDisabled();
        expect(screen.getByText(/quedan 0/)).toBeTruthy();
        expect(screen.getByText(/El plan Plan X permite más eventos activos./)).toBeTruthy();
    });

    it('blocks reactivation at the cap while still allowing deactivation', async () => {
        // Arrange
        load({
            events: [row(1), row(2, { isActive: false })],
            maxActiveEvents: 1
        });
        await screen.findAllByLabelText('Título');
        const active = screen.getAllByRole('checkbox', { name: /Activo/ });
        expect(active).toHaveLength(2);

        // Act: the second row cannot switch on at the cap; the first can switch off.
        fireEvent.click(active[1] as HTMLElement);
        expect(screen.getAllByText('No podés activar otro evento: quedan 0.')).toHaveLength(2);
        fireEvent.click(active[0] as HTMLElement);

        // Assert
        expect(active[0]).not.toBeChecked();
        expect(active[1]).not.toBeChecked();
    });

    it('shows the downgrade notice above the cap without locking content edits', async () => {
        // Arrange / Act
        load({ events: Array.from({ length: 8 }, (_, index) => row(index)), maxActiveEvents: 1 });

        // Assert
        expect(
            await screen.findByText(
                'Tu plan permite 1 eventos activos. Los que ya cargaste se mantienen hasta su fecha; no podés sumar nuevos hasta bajar de 1.'
            )
        ).toBeTruthy();
        expect(screen.getAllByLabelText('Título')).toHaveLength(8);
    });

    it('LIMIT_REACHED shows the limit error and never locks the section', async () => {
        // Arrange
        load({ events: [], maxActiveEvents: 10 });
        mockPut.mockResolvedValue({
            ok: false as const,
            error: {
                status: 403,
                code: 'LIMIT_REACHED',
                message: 'Limit reached',
                details: {
                    limitKey: 'max_venue_active_events',
                    currentCount: 1,
                    maxAllowed: 1
                }
            }
        } as never);

        // Act
        fireEvent.click(await screen.findByRole('button', { name: 'Agregar evento' }));
        fireEvent.click(screen.getByRole('button', { name: 'Guardar cambios' }));

        // Assert
        expect(
            await screen.findAllByText(
                'Ya tenés 1 de 1 evento activo en tu local. Para agregar otro, terminá uno o cambiá de plan.'
            )
        ).toHaveLength(2);
        expect(screen.queryByText(/Mantener una agenda de eventos está disponible/)).toBeNull();
        expect(screen.queryByTestId('venue-section-locked-notice')).toBeNull();
    });

    it('ENTITLEMENT_REQUIRED for manage_venue_events keeps the section upsell', async () => {
        // Arrange
        load({ events: [] });
        mockPut.mockResolvedValue({
            ok: false as const,
            error: {
                status: 403,
                code: 'ENTITLEMENT_REQUIRED',
                message: 'Entitlement required',
                details: { entitlementKey: 'manage_venue_events' }
            }
        } as never);

        // Act
        fireEvent.click(await screen.findByRole('button', { name: 'Agregar evento' }));
        fireEvent.click(screen.getByRole('button', { name: 'Guardar cambios' }));

        // Assert
        expect(
            await screen.findByText(
                'Mantener una agenda de eventos está disponible desde el plan Plan X.'
            )
        ).toBeTruthy();
    });
});
