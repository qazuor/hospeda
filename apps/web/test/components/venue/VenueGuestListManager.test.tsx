/**
 * @file VenueGuestListManager.test.tsx
 * @description States of the owner guest list panel (HOS-2274): no events, an
 * event without a list, saving the configuration (and the plan limit answer),
 * a ready list with check-in / no-show / cancel and the CSV export, disabling,
 * and the locked (read-only) mode after a plan downgrade.
 */

import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { VenueGuestListManager } from '../../../src/components/venue/VenueGuestListManager.client';

vi.mock('../../../src/lib/i18n', async (importOriginal) => ({
    ...(await importOriginal<typeof import('../../../src/lib/i18n')>()),
    createTranslations: () => ({
        t: (key: string, fallback?: string, params?: Record<string, string | number>) =>
            (fallback ?? key).replace(/\{\{(\w+)\}\}/g, (_match: string, name: string) =>
                String(params?.[name] ?? `{{${name}}}`)
            ),
        tPlural: (key: string) => key
    }),
    createT: () => (key: string, fallback?: string) => fallback ?? key
}));

vi.mock('../../../src/lib/api/client', () => ({
    apiClient: {
        getProtected: vi.fn(),
        put: vi.fn(),
        delete: vi.fn(),
        patch: vi.fn()
    }
}));

// The real alert resolves the catalog add-on through the network; the stub exposes what the card
// hands it: the limit key (so the pack is found by what it grants) and the vertical.
vi.mock('../../../src/components/billing/LimitAddonOfferAlert.client', () => ({
    LimitAddonOfferAlert: ({
        details,
        vertical
    }: {
        readonly details: { readonly limitKey?: string };
        readonly vertical?: string;
    }) => (
        <p data-testid="limit-offer">{`Llegaste al tope de tu plan. ${details.limitKey} ${vertical}`}</p>
    )
}));

const downloadCsv = vi.hoisted(() => vi.fn());
vi.mock('../../../src/lib/venue/venue-guest-list', async (importOriginal) => ({
    ...(await importOriginal<typeof import('../../../src/lib/venue/venue-guest-list')>()),
    downloadGuestListCsv: downloadCsv
}));

import { apiClient } from '../../../src/lib/api/client';

const mockGet = vi.mocked(apiClient.getProtected);
const mockPut = vi.mocked(apiClient.put);
const mockDelete = vi.mocked(apiClient.delete);
const mockPatch = vi.mocked(apiClient.patch);

const LISTING = '11111111-1111-4111-8111-111111111111';
const EVENT_ID = '22222222-2222-4222-8222-222222222222';
const ENTRY_ID = '33333333-3333-4333-8333-333333333333';
const WEEKDAYS = ['Domingo', 'Lunes', 'Martes', 'Miércoles', 'Jueves', 'Viernes', 'Sábado'];
const DATE = '2099-12-31';

const EVENTS = {
    ok: true as const,
    data: {
        events: [
            {
                id: EVENT_ID,
                title: 'Noche de DJ',
                description: null,
                recurrence: 'once' as const,
                date: DATE,
                weekday: null,
                startTime: '23:00',
                endTime: null,
                isActive: true
            }
        ]
    }
};

const VIEW = {
    config: {
        id: '44444444-4444-4444-8444-444444444444',
        eventId: EVENT_ID,
        isOpen: true,
        capacity: 40,
        closesBeforeStartMinutes: 30,
        maxCompanions: 3,
        createdAt: '2026-12-01T00:00:00.000Z',
        updatedAt: '2026-12-01T00:00:00.000Z'
    },
    date: DATE,
    rows: [
        {
            id: ENTRY_ID,
            displayName: 'Ana Pérez',
            partySize: 3,
            status: 'CONFIRMED' as const,
            shortCode: 'K7Q2M9',
            registeredAt: '2026-12-10T20:00:00.000Z',
            checkedInAt: null
        },
        {
            id: '55555555-5555-4555-8555-555555555555',
            displayName: 'Luis Gómez',
            partySize: 1,
            status: 'CHECKED_IN' as const,
            shortCode: 'AB12CD',
            registeredAt: '2026-12-10T21:00:00.000Z',
            checkedInAt: '2026-12-31T23:30:00.000Z'
        }
    ],
    noShowCount: 2
};

const NOT_FOUND = { ok: false as const, error: { status: 404, message: 'nf' } };

/** Routes the two protected reads of the panel: the events list and the owner view. */
function routeGets({ view }: { readonly view: unknown }) {
    mockGet.mockImplementation(async ({ path }: { path: string }) => {
        if (path.endsWith('/guest-list')) return view as never;
        return EVENTS as never;
    });
}

function renderPanel(props: { sectionState?: 'available' | 'locked' } = {}) {
    return render(
        <VenueGuestListManager
            listingId={LISTING}
            locale="es"
            weekdayLabels={WEEKDAYS}
            upsellPlanName="Plan X"
            {...props}
        />
    );
}

/** The event switch, once the owner view finished loading (it is disabled meanwhile). */
async function findEnabledToggle(): Promise<HTMLElement> {
    const toggle = await screen.findByRole('switch', {
        name: 'Lista de invitados para este evento'
    });
    await waitFor(() => expect(toggle).toBeEnabled());
    return toggle;
}

beforeEach(() => {
    vi.useRealTimers();
    vi.clearAllMocks();
});

describe('VenueGuestListManager — available', () => {
    it('invites to save an event first when the agenda is empty', async () => {
        // Arrange
        mockGet.mockResolvedValue({ ok: true, data: { events: [] } });

        // Act
        renderPanel();

        // Assert
        expect(await screen.findByText(/Primero guardá un evento/)).toBeInTheDocument();
    });

    it('shows the toggle off for an event without a list and reveals the form on', async () => {
        // Arrange
        routeGets({ view: NOT_FOUND });
        renderPanel();
        const toggle = await findEnabledToggle();

        // Act / Assert
        expect(toggle).toHaveAttribute('aria-checked', 'false');
        expect(screen.queryByRole('button', { name: 'Guardar lista' })).not.toBeInTheDocument();
        fireEvent.click(toggle);
        expect(screen.getByRole('button', { name: 'Guardar lista' })).toBeInTheDocument();
    });

    it('rejects a missing capacity without calling the API', async () => {
        // Arrange
        routeGets({ view: NOT_FOUND });
        renderPanel();
        fireEvent.click(await findEnabledToggle());

        // Act
        fireEvent.click(screen.getByRole('button', { name: 'Guardar lista' }));

        // Assert
        expect(await screen.findByText(/número entero mayor que cero/)).toBeInTheDocument();
        expect(mockPut).not.toHaveBeenCalled();
    });

    it('saves the configuration with a PUT to the event guest-list route', async () => {
        // Arrange
        routeGets({ view: NOT_FOUND });
        mockPut.mockResolvedValue({ ok: true, data: VIEW.config });
        renderPanel();
        fireEvent.click(await findEnabledToggle());
        fireEvent.change(screen.getByLabelText(/Cupo \(personas\)/), { target: { value: '40' } });

        // Act
        fireEvent.click(screen.getByRole('button', { name: 'Guardar lista' }));

        // Assert
        await waitFor(() => expect(mockPut).toHaveBeenCalled());
        expect(mockPut).toHaveBeenCalledWith({
            path: `/api/v1/protected/venues/${LISTING}/events/${EVENT_ID}/guest-list`,
            body: { capacity: 40, closesBeforeStartMinutes: 0, maxCompanions: 3, isOpen: true }
        });
    });

    it('shows the plan limit message when the capacity exceeds the plan', async () => {
        // Arrange
        routeGets({ view: NOT_FOUND });
        mockPut.mockResolvedValue({
            ok: false,
            error: {
                status: 403,
                message: 'limit',
                code: 'LIMIT_REACHED',
                details: { limitKey: 'max_venue_guest_list_size' }
            }
        });
        renderPanel();
        fireEvent.click(await findEnabledToggle());
        fireEvent.change(screen.getByLabelText(/Cupo \(personas\)/), { target: { value: '9999' } });

        // Act
        fireEvent.click(screen.getByRole('button', { name: 'Guardar lista' }));

        // Assert
        expect(await screen.findByTestId('limit-offer')).toHaveTextContent(
            'Llegaste al tope de tu plan. max_venue_guest_list_size venue'
        );
    });

    it('shows the rows, the no-show counter and the configured values for a ready list', async () => {
        // Arrange
        routeGets({ view: { ok: true, data: VIEW } });

        // Act
        renderPanel();

        // Assert
        const rows = await screen.findAllByTestId('guest-list-row');
        expect(rows).toHaveLength(2);
        expect(within(rows[0] as HTMLElement).getByText(/Ana Pérez/)).toBeInTheDocument();
        expect(screen.getByText(/Ausencias registradas en tu local: 2/)).toBeInTheDocument();
        expect(screen.getByLabelText(/Cupo \(personas\)/)).toHaveValue('40');
        expect(
            screen.getByRole('switch', { name: 'Lista de invitados para este evento' })
        ).toHaveAttribute('aria-checked', 'true');
    });

    it('keeps one table whose cells still say what they are in the card layout (P-002)', async () => {
        routeGets({ view: { ok: true, data: VIEW } });
        renderPanel();
        const rows = await screen.findAllByTestId('guest-list-row');

        // One DOM: a single table with explicit semantics, never a second list for mobile.
        expect(screen.getAllByRole('table')).toHaveLength(1);
        expect(screen.getAllByRole('columnheader')).toHaveLength(5);
        expect(within(rows[0] as HTMLElement).getAllByRole('cell')).toHaveLength(5);
        expect(rows[0]).toHaveTextContent('Personas: 3');
        expect(rows[0]).toHaveTextContent(/Anotado: /);
    });

    it('turns rows into cards with 44px actions on a narrow container (P-002)', () => {
        // Static check of the stylesheet only: it does NOT prove the visual result.
        const css = readFileSync(
            resolve(__dirname, '../../../src/components/venue/VenueGuestListManager.module.css'),
            'utf8'
        );
        const narrow = css.slice(css.indexOf('@container (width < 40rem)'));

        expect(css).toMatch(/\.tableWrap \{[^}]*container-type: inline-size;/);
        expect(css).toContain('@container (width < 40rem)');
        expect(narrow).toMatch(/\.table td \{\s+display: block;/);
        expect(narrow).toMatch(/\.rowActions > \* \{[^}]*min-height: 44px;/);
    });

    it('offers only the actions the transition table allows per status', async () => {
        // Arrange
        routeGets({ view: { ok: true, data: VIEW } });

        // Act
        renderPanel();
        const rows = await screen.findAllByTestId('guest-list-row');

        // Assert
        const confirmed = within(rows[0] as HTMLElement).getAllByRole('button');
        const checkedIn = within(rows[1] as HTMLElement).getAllByRole('button');
        expect(confirmed.map((button) => button.getAttribute('data-action'))).toEqual([
            'check_in',
            'no_show',
            'cancel'
        ]);
        expect(checkedIn.map((button) => button.getAttribute('data-action'))).toEqual(['no_show']);
    });

    it('disables check-in before the event day and says why (HOS-3194)', async () => {
        // Arrange: DATE is far in the future, so today is before the event day.
        routeGets({ view: { ok: true, data: VIEW } });

        // Act
        renderPanel();
        const rows = await screen.findAllByTestId('guest-list-row');

        // Assert
        const checkIn = within(rows[0] as HTMLElement).getByRole('button', {
            name: 'Marcar entrada'
        });
        expect(checkIn).toBeDisabled();
        expect(
            within(rows[0] as HTMLElement).getByText('La entrada se marca desde el día del evento.')
        ).toBeInTheDocument();
        const noShow = within(rows[0] as HTMLElement).getByRole('button', { name: 'No vino' });
        expect(noShow).toBeEnabled();
    });

    it('marks an entry through PATCH and reloads the list', async () => {
        // Arrange: the event day has come (Argentina time), so check-in is open.
        vi.useFakeTimers({ toFake: ['Date'] });
        vi.setSystemTime(new Date('2099-12-31T15:00:00Z'));
        routeGets({ view: { ok: true, data: VIEW } });
        mockPatch.mockResolvedValue({ ok: true, data: {} });
        renderPanel();
        const rows = await screen.findAllByTestId('guest-list-row');

        // Act
        fireEvent.click(
            within(rows[0] as HTMLElement).getByRole('button', { name: 'Marcar entrada' })
        );

        // Assert
        await waitFor(() => expect(mockPatch).toHaveBeenCalled());
        expect(mockPatch).toHaveBeenCalledWith({
            path: `/api/v1/protected/venues/${LISTING}/guest-list-entries/${ENTRY_ID}`,
            body: { action: 'check_in' }
        });
        vi.useRealTimers();
    });

    it('exports the CSV of the selected date', async () => {
        // Arrange
        routeGets({ view: { ok: true, data: VIEW } });
        downloadCsv.mockResolvedValue(true);
        renderPanel();

        // Act
        fireEvent.click(await screen.findByRole('button', { name: 'Exportar CSV' }));

        // Assert
        await waitFor(() => expect(downloadCsv).toHaveBeenCalled());
        expect(downloadCsv).toHaveBeenCalledWith({
            listingId: LISTING,
            eventId: EVENT_ID,
            date: DATE
        });
    });

    it('turning the switch off asks first and then closes the list', async () => {
        // Arrange
        routeGets({ view: { ok: true, data: VIEW } });
        mockDelete.mockResolvedValue({ ok: true, data: {} });
        renderPanel();
        fireEvent.click(await findEnabledToggle());

        // Act
        fireEvent.click(await screen.findByRole('button', { name: 'Desactivar y avisar' }));

        // Assert
        await waitFor(() => expect(mockDelete).toHaveBeenCalled());
        expect(mockDelete).toHaveBeenCalledWith({
            path: `/api/v1/protected/venues/${LISTING}/events/${EVENT_ID}/guest-list`
        });
        await waitFor(() => expect(screen.queryAllByTestId('guest-list-row')).toHaveLength(0));
    });
});

describe('VenueGuestListManager — locked (the plan lacks venue_guest_list)', () => {
    it('shows the catalog upsell and no way to open a list', async () => {
        // Arrange
        routeGets({ view: NOT_FOUND });

        // Act
        renderPanel({ sectionState: 'locked' });

        // Assert
        expect(await screen.findByTestId('venue-guest-list-locked')).toBeInTheDocument();
        expect(screen.getAllByText(/Plan X/).length).toBeGreaterThan(0);
        expect(screen.queryByRole('switch')).not.toBeInTheDocument();
        expect(screen.queryByTestId('guest-list-event-card')).not.toBeInTheDocument();
    });

    it('keeps an existing list readable and exportable but not editable', async () => {
        // Arrange
        routeGets({ view: { ok: true, data: VIEW } });

        // Act
        renderPanel({ sectionState: 'locked' });

        // Assert
        expect(await screen.findAllByTestId('guest-list-row')).toHaveLength(2);
        expect(screen.getByRole('button', { name: 'Exportar CSV' })).toBeInTheDocument();
        expect(screen.queryByRole('switch')).not.toBeInTheDocument();
        expect(screen.queryByRole('button', { name: 'Guardar lista' })).not.toBeInTheDocument();
        expect(screen.queryByLabelText(/Cupo \(personas\)/)).not.toBeInTheDocument();
    });
});
