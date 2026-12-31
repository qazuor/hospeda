/**
 * @file CalendarSyncPanel.picker.test.tsx
 * @description HOS-3112 + HOS-3113 behaviour of the external calendar panel:
 * - after the Google consent returns, the calendar picker opens with primary
 *   preselected, and saving it calls the select endpoint;
 * - a connected Google row shows which calendar is read and can change it;
 * - a sync that found nothing shows "No encontramos reservas..." with a way to change it;
 * - every finished sync (connect iCal, "Sync now", calendar change, Google return)
 *   notifies `onSynced` so the occupancy grid refreshes without a page reload;
 * - a failed sync is visible.
 */

import { render, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { CalendarSyncPanel } from '@/components/host/editor/CalendarSyncPanel.client';

const { mockConnectIcal, mockStatus, mockSync, mockCalendars, mockSelect } = vi.hoisted(() => ({
    mockConnectIcal: vi.fn(),
    mockStatus: vi.fn(),
    mockSync: vi.fn(),
    mockCalendars: vi.fn(),
    mockSelect: vi.fn()
}));

vi.mock('@/lib/i18n', () => ({
    createTranslations: () => ({ t: (key: string, fallback?: string) => fallback ?? key })
}));
vi.mock('@/components/host/editor/CalendarSyncPanel.module.css', () => ({
    default: new Proxy({} as Record<string, string>, { get: (_t, prop) => String(prop) })
}));
vi.mock('@/lib/logger', () => ({
    webLogger: { warn: vi.fn(), error: vi.fn(), info: vi.fn() }
}));
vi.mock('@/lib/format-utils', () => ({ formatDate: () => '16 dic 2026, 10:00' }));
vi.mock('@/lib/api/endpoints-protected', () => ({
    accommodationCalendarSyncApi: {
        connectGoogle: vi.fn(),
        connectIcal: mockConnectIcal,
        status: mockStatus,
        sync: mockSync,
        disconnect: vi.fn(),
        googleCalendars: mockCalendars,
        selectGoogleCalendar: mockSelect
    }
}));

const ACC_ID = 'acc-uuid-123';
const CALENDARS = [
    { id: 'host@gmail.com', name: 'Host', color: '#9fe1e7', primary: true },
    { id: 'reservas@group.calendar.google.com', name: 'Reservas', color: '#f83a22', primary: false }
];

const googleConnection = (overrides: Record<string, unknown> = {}) => ({
    provider: 'GOOGLE_CALENDAR',
    connected: true,
    lastSyncAt: '2026-12-16T13:00:00.000Z',
    lastSyncStatus: 'OK',
    lastErrorMessage: null,
    externalCalendarId: 'primary',
    externalCalendarName: 'Host',
    noOccupancyFound: false,
    ...overrides
});

const statusWith = (...connections: Record<string, unknown>[]) => ({
    ok: true as const,
    data: { connections }
});

beforeEach(() => {
    vi.clearAllMocks();
    window.history.replaceState(null, '', '/es/mi-cuenta/propiedades/acc-uuid-123/editar/');
    mockCalendars.mockResolvedValue({
        ok: true,
        data: { calendars: CALENDARS, selectedCalendarId: 'host@gmail.com' }
    });
    mockSelect.mockResolvedValue({
        ok: true,
        data: {
            calendarId: 'reservas@group.calendar.google.com',
            calendarName: 'Reservas',
            sync: { status: 'ok' }
        }
    });
});

describe('Google calendar picker (HOS-3112)', () => {
    it('opens after the Google consent returns, with primary preselected, and refreshes the grid', async () => {
        window.history.replaceState(null, '', '/p/?calendarSync=connected&accommodationId=x');
        mockStatus.mockResolvedValue(statusWith(googleConnection()));
        const onSynced = vi.fn();

        render(
            <CalendarSyncPanel
                locale="es"
                accommodationId={ACC_ID}
                onSynced={onSynced}
            />
        );

        expect(await screen.findByText('Elegí qué calendario sincronizar')).toBeInTheDocument();
        expect(screen.getByLabelText(/Host/)).toBeChecked();
        expect(screen.getByLabelText(/Reservas/)).not.toBeChecked();
        expect(onSynced).toHaveBeenCalled();
    });

    it('saves the picked calendar through the select endpoint and refreshes the grid', async () => {
        window.history.replaceState(null, '', '/p/?calendarSync=connected');
        mockStatus.mockResolvedValue(statusWith(googleConnection()));
        const onSynced = vi.fn();
        render(
            <CalendarSyncPanel
                locale="es"
                accommodationId={ACC_ID}
                onSynced={onSynced}
            />
        );
        await screen.findByText('Elegí qué calendario sincronizar');
        onSynced.mockClear();

        await userEvent.click(screen.getByLabelText(/Reservas/));
        await userEvent.click(screen.getByRole('button', { name: 'Guardar y sincronizar' }));

        await waitFor(() =>
            expect(mockSelect).toHaveBeenCalledWith({
                id: ACC_ID,
                calendarId: 'reservas@group.calendar.google.com'
            })
        );
        await waitFor(() => expect(onSynced).toHaveBeenCalled());
        await waitFor(() =>
            expect(screen.queryByText('Elegí qué calendario sincronizar')).not.toBeInTheDocument()
        );
    });

    it('shows which calendar is read on an existing connection and lets the host change it', async () => {
        mockStatus.mockResolvedValue(
            statusWith(
                googleConnection({
                    externalCalendarId: 'reservas@group.calendar.google.com',
                    externalCalendarName: 'Reservas'
                })
            )
        );
        render(
            <CalendarSyncPanel
                locale="es"
                accommodationId={ACC_ID}
            />
        );

        expect(await screen.findByText('Reservas')).toBeInTheDocument();
        await userEvent.click(screen.getByRole('button', { name: 'Cambiar calendario o eventos' }));
        expect(await screen.findByText('Elegí qué calendario sincronizar')).toBeInTheDocument();
        expect(mockCalendars).toHaveBeenCalledWith({ id: ACC_ID });
    });

    it('warns "No encontramos reservas" when the sync found none, with the change action', async () => {
        mockStatus.mockResolvedValue(statusWith(googleConnection({ noOccupancyFound: true })));
        render(
            <CalendarSyncPanel
                locale="es"
                accommodationId={ACC_ID}
            />
        );

        expect(
            await screen.findByText('No encontramos reservas en este calendario. ¿Es el correcto?')
        ).toBeInTheDocument();
        expect(
            screen.getByRole('button', { name: 'Cambiar calendario o eventos' })
        ).toBeInTheDocument();
    });

    it('does not warn when reservations were found', async () => {
        mockStatus.mockResolvedValue(statusWith(googleConnection()));
        render(
            <CalendarSyncPanel
                locale="es"
                accommodationId={ACC_ID}
            />
        );
        await screen.findByText('Host');
        expect(screen.queryByText(/No encontramos reservas/)).not.toBeInTheDocument();
    });

    it('shows an error and keeps the picker open when saving fails', async () => {
        window.history.replaceState(null, '', '/p/?calendarSync=connected');
        mockStatus.mockResolvedValue(statusWith(googleConnection()));
        mockSelect.mockResolvedValue({ ok: false, error: { code: 'SERVICE_UNAVAILABLE' } });
        render(
            <CalendarSyncPanel
                locale="es"
                accommodationId={ACC_ID}
            />
        );
        await screen.findByText('Elegí qué calendario sincronizar');
        await userEvent.click(screen.getByRole('button', { name: 'Guardar y sincronizar' }));

        expect(
            await screen.findByText('No pudimos guardar el calendario elegido. Probá de nuevo.')
        ).toBeInTheDocument();
        expect(screen.getByText('Elegí qué calendario sincronizar')).toBeInTheDocument();
    });
});

describe('picker save with a failed sync (HOS-3112)', () => {
    it('keeps the picker open with the reason when the calendar saved but its sync failed', async () => {
        window.history.replaceState(null, '', '/p/?calendarSync=connected');
        mockStatus.mockResolvedValue(statusWith(googleConnection()));
        mockSelect.mockResolvedValue({
            ok: true,
            data: {
                calendarId: 'host@gmail.com',
                calendarName: 'Host',
                sync: { status: 'error', kind: 'api', message: 'boom' }
            }
        });
        const onSynced = vi.fn();
        render(
            <CalendarSyncPanel
                locale="es"
                accommodationId={ACC_ID}
                onSynced={onSynced}
            />
        );
        await screen.findByText('Elegí qué calendario sincronizar');
        onSynced.mockClear();
        await userEvent.click(screen.getByRole('button', { name: 'Guardar y sincronizar' }));

        expect(
            await screen.findByText(
                'Guardamos el calendario, pero no pudimos sincronizarlo. Probá de nuevo en un rato.'
            )
        ).toBeInTheDocument();
        expect(screen.getByText('Elegí qué calendario sincronizar')).toBeInTheDocument();
        expect(onSynced).toHaveBeenCalled();
    });
});

describe('auto-sync and live refresh (HOS-3113)', () => {
    it('refreshes the grid after connecting an iCal feed (the API synced on connect)', async () => {
        mockStatus.mockResolvedValue({ ok: true, data: { connections: [] } });
        mockConnectIcal.mockResolvedValue({ ok: true, data: { connected: true, status: null } });
        const onSynced = vi.fn();
        render(
            <CalendarSyncPanel
                locale="es"
                accommodationId={ACC_ID}
                onSynced={onSynced}
            />
        );
        const inputs = await screen.findAllByPlaceholderText('https://ejemplo.com/calendario.ics');
        await userEvent.type(inputs[2] as HTMLElement, 'https://example.com/a.ics');
        const connectButtons = screen.getAllByRole('button', { name: 'Conectar' });
        await userEvent.click(connectButtons[2] as HTMLElement);

        await waitFor(() => expect(mockConnectIcal).toHaveBeenCalled());
        await waitFor(() => expect(onSynced).toHaveBeenCalledTimes(1));
    });

    it('shows a syncing state while connecting an iCal feed', async () => {
        mockStatus.mockResolvedValue({ ok: true, data: { connections: [] } });
        let resolveConnect: (value: unknown) => void = () => {};
        mockConnectIcal.mockReturnValue(
            new Promise((resolve) => {
                resolveConnect = resolve;
            })
        );
        render(
            <CalendarSyncPanel
                locale="es"
                accommodationId={ACC_ID}
            />
        );
        const inputs = await screen.findAllByPlaceholderText('https://ejemplo.com/calendario.ics');
        await userEvent.type(inputs[0] as HTMLElement, 'https://example.com/a.ics');
        await userEvent.click(
            screen.getAllByRole('button', { name: 'Conectar' })[0] as HTMLElement
        );

        expect(await screen.findByText('Conectando y sincronizando...')).toBeInTheDocument();
        resolveConnect({ ok: true, data: { connected: true, status: null } });
    });

    it('refreshes the grid after "Sync now", even when the sync failed, and shows the failure', async () => {
        mockStatus.mockResolvedValue(statusWith(googleConnection()));
        mockSync.mockResolvedValue({
            ok: true,
            data: { status: 'error', kind: 'api', message: 'boom' }
        });
        const onSynced = vi.fn();
        render(
            <CalendarSyncPanel
                locale="es"
                accommodationId={ACC_ID}
                onSynced={onSynced}
            />
        );
        await userEvent.click(await screen.findByRole('button', { name: 'Sincronizar ahora' }));

        expect(
            await screen.findByText('No pudimos sincronizar. Probá de nuevo en un rato.')
        ).toBeInTheDocument();
        expect(onSynced).toHaveBeenCalledTimes(1);
    });
});

describe('event scope, unknown name and lost access (HOS-4604)', () => {
    const renderPanel = () =>
        render(
            <CalendarSyncPanel
                locale="es"
                accommodationId={ACC_ID}
            />
        );
    const openPicker = async () =>
        userEvent.click(
            await screen.findByRole('button', { name: 'Cambiar calendario o eventos' })
        );

    it('shows «all events» by default and saves a change to busy only', async () => {
        mockStatus.mockResolvedValue(statusWith(googleConnection()));
        renderPanel();

        expect(await screen.findByText('Todos los eventos')).toBeInTheDocument();
        await openPicker();
        expect(await screen.findByLabelText('Todos los eventos')).toBeChecked();
        expect(screen.getByText(/nunca bloquea/)).toBeInTheDocument();
        await userEvent.click(screen.getByLabelText('Sólo los marcados como Ocupado'));
        await userEvent.click(screen.getByRole('button', { name: 'Guardar y sincronizar' }));

        await waitFor(() =>
            expect(mockSelect).toHaveBeenCalledWith({
                id: ACC_ID,
                calendarId: 'host@gmail.com',
                eventScope: 'BUSY_ONLY'
            })
        );
    });

    it('preselects the stored scope and omits it when untouched', async () => {
        mockStatus.mockResolvedValue(statusWith(googleConnection({ eventScope: 'BUSY_ONLY' })));
        renderPanel();
        await openPicker();

        expect(await screen.findByLabelText('Sólo los marcados como Ocupado')).toBeChecked();
        await userEvent.click(screen.getByRole('button', { name: 'Guardar y sincronizar' }));
        await waitFor(() =>
            expect(mockSelect).toHaveBeenCalledWith({ id: ACC_ID, calendarId: 'host@gmail.com' })
        );
    });

    it('says free events are not loaded in the no-reservations notice under busy only', async () => {
        mockStatus.mockResolvedValue(
            statusWith(googleConnection({ eventScope: 'BUSY_ONLY', noOccupancyFound: true }))
        );
        renderPanel();

        expect(
            await screen.findByText(/marcados como «Disponible» no se cargan/)
        ).toBeInTheDocument();
    });

    it('never shows the internal calendar id when there is no name', async () => {
        mockStatus.mockResolvedValue(
            statusWith(
                googleConnection({
                    externalCalendarId: 'abc@group.calendar.google.com',
                    externalCalendarName: null
                })
            )
        );
        renderPanel();

        expect(await screen.findByText('Calendario de Google')).toBeInTheDocument();
        expect(screen.queryByText(/group\.calendar\.google\.com/)).not.toBeInTheDocument();
    });

    it('says access was lost and offers to reconnect', async () => {
        mockStatus.mockResolvedValue(
            statusWith(googleConnection({ lastSyncStatus: 'ERROR', requiresReconnect: true }))
        );
        renderPanel();

        expect(await screen.findByText(/Se perdió el acceso/)).toBeInTheDocument();
        expect(screen.getByText('Hay que reconectar')).toBeInTheDocument();
        expect(screen.getByRole('button', { name: 'Reconectar' })).toBeInTheDocument();
    });

    it('does not ask to reconnect after a passing failure', async () => {
        mockStatus.mockResolvedValue(
            statusWith(googleConnection({ lastSyncStatus: 'ERROR', requiresReconnect: false }))
        );
        renderPanel();

        expect(await screen.findByText('La última sincronización falló')).toBeInTheDocument();
        expect(screen.queryByText(/Se perdió el acceso/)).not.toBeInTheDocument();
    });
});

describe('stored calendar gone, copy and radio groups (HOS-4604)', () => {
    const openPicker = async () => {
        mockStatus.mockResolvedValue(statusWith(googleConnection()));
        render(
            <CalendarSyncPanel
                locale="es"
                accommodationId={ACC_ID}
            />
        );
        await userEvent.click(
            await screen.findByRole('button', { name: 'Cambiar calendario o eventos' })
        );
    };
    const save = () => screen.getByRole('button', { name: 'Guardar y sincronizar' });

    it('preselects nothing and waits for a choice when the stored calendar is gone', async () => {
        mockCalendars.mockResolvedValue({
            ok: true,
            data: { calendars: CALENDARS, selectedCalendarId: null, storedCalendarMissing: true }
        });
        await openPicker();

        expect(await screen.findByText(/ya no aparece en tu cuenta/)).toBeInTheDocument();
        expect(screen.getByLabelText(/Host/)).not.toBeChecked();
        expect(screen.getByLabelText(/Reservas/)).not.toBeChecked();
        await userEvent.click(screen.getByLabelText('Sólo los marcados como Ocupado'));
        expect(save()).toBeDisabled();
        await userEvent.click(screen.getByLabelText(/Reservas/));
        expect(save()).toBeEnabled();
    });

    it('preselects the primary when no calendar was ever stored', async () => {
        mockCalendars.mockResolvedValue({
            ok: true,
            data: { calendars: CALENDARS, selectedCalendarId: null, storedCalendarMissing: false }
        });
        await openPicker();

        expect(await screen.findByLabelText(/Host/)).toBeChecked();
        expect(screen.queryByText(/ya no aparece en tu cuenta/)).not.toBeInTheDocument();
    });

    it('keeps the two radio groups as siblings, both disabled while saving', async () => {
        mockSelect.mockReturnValue(new Promise(() => {}));
        await openPicker();
        const calendars = await screen.findByRole('group', {
            name: 'Elegí qué calendario sincronizar'
        });
        const scope = screen.getByRole('group', { name: 'Qué eventos bloquean días' });
        expect(calendars).not.toContainElement(scope);
        await userEvent.click(save());

        expect(calendars).toBeDisabled();
        expect(scope).toBeDisabled();
    });

    it('says that only all-day or overnight events block', async () => {
        await openPicker();

        expect(await screen.findByText(/día completo o que terminan otro día/)).toBeInTheDocument();
    });
});
