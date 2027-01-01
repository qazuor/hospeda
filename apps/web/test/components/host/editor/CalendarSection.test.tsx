/**
 * @file CalendarSection.test.tsx
 * @description Tests for the occupancy calendar section (HOS-43 Phase 1).
 *
 * Covers:
 * - Renders free vs occupied (MANUAL and sync-sourced) days from fetched data
 * - Clicking a free day twice (click-start, click-end on itself) selects it
 *   and applying "Bloquear" issues a batch block call
 * - Clicking an occupied MANUAL day twice and applying "Liberar" issues a
 *   batch unblock call
 * - A sync-sourced day (Google Calendar) is disabled and never togglable
 * - i18n keys resolve to human text, never leaking a raw dotted key
 *
 * HOS-162 bar prototype: occupancy is drawn as source-colored spanning event
 * bars overlaid on each week (see occupancy-bar-layout.ts), so the day cells
 * themselves no longer carry the `dayOccupied`/`daySync` background — the
 * occupancy assertions target the `.barManual`/`.barGoogle`/`.barBooking`
 * bars instead, while interaction (togglable MANUAL / disabled sync) is
 * unchanged.
 */

import { OccupancySourceEnum } from '@repo/schemas';
import { fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { CalendarSectionProps } from '@/components/host/editor/CalendarSection.client';
import { CalendarSection } from '@/components/host/editor/CalendarSection.client';

// ---------------------------------------------------------------------------
// Hoisted mocks
// ---------------------------------------------------------------------------

const { mockList, mockBatchToggle, mockUpdateEvent } = vi.hoisted(() => ({
    mockList: vi.fn(),
    mockBatchToggle: vi.fn(),
    mockUpdateEvent: vi.fn()
}));

// ---------------------------------------------------------------------------
// Module mocks
// ---------------------------------------------------------------------------

vi.mock('@/lib/i18n', async (importOriginal) => ({
    ...(await importOriginal<typeof import('@/lib/i18n')>()),
    createTranslations: (_locale: string) => ({
        t: (key: string, fallback?: string, params?: Record<string, unknown>) => {
            const raw = fallback ?? key;
            if (!params) return raw;
            return Object.keys(params).reduce(
                (acc, k) => acc.replace(new RegExp(`\\{\\{${k}\\}\\}`, 'g'), String(params[k])),
                raw
            );
        },
        // Minimal es-only stand-in, just good enough to assert on in tests.
        tPlural: (_key: string, count: number) =>
            count === 1 ? `${count} día seleccionado` : `${count} días seleccionados`
    })
}));

vi.mock('@/components/host/editor/CalendarSection.module.css', () => ({
    default: new Proxy({} as Record<string, string>, {
        get: (_t, prop) => String(prop)
    })
}));

vi.mock('@/lib/logger', () => ({
    webLogger: { warn: vi.fn(), error: vi.fn(), info: vi.fn() }
}));

vi.mock('@/lib/api/endpoints-protected', () => ({
    accommodationOccupancyApi: {
        list: mockList,
        batchToggle: mockBatchToggle,
        updateEvent: mockUpdateEvent
    }
}));

// The edit dialog renders the real shared Dialog (portal) — stub its CSS module.
vi.mock('@/components/shared/ui/Dialog.module.css', () => ({
    default: new Proxy({} as Record<string, string>, { get: (_t, prop) => String(prop) })
}));

// The Google-sync panel (HOS-157) is gated + covered by its own test; render
// nothing here so this suite stays focused on the manual occupancy grid and
// never touches the entitlements hook / calendar-sync API.
vi.mock('@/components/host/editor/PlanEntitlementGate.client', () => ({
    PlanEntitlementGate: () => null
}));

// ---------------------------------------------------------------------------
// Fixtures
// ---------------------------------------------------------------------------

const ACC_ID = 'acc-uuid-123';
// Fixed "today" so month navigation / past-day disabling is deterministic.
// 2026-07-15 is a Wednesday.
const TODAY = new Date(2026, 6, 15);

const MANUAL_ROW = {
    id: 'occ-manual-1',
    accommodationId: ACC_ID,
    date: '2026-07-20',
    isBlocked: true,
    source: OccupancySourceEnum.MANUAL,
    externalEventId: null,
    note: null,
    createdById: 'user-1',
    createdAt: new Date('2026-07-01T00:00:00Z'),
    updatedAt: new Date('2026-07-01T00:00:00Z')
};

const GOOGLE_ROW = {
    id: 'occ-google-1',
    accommodationId: ACC_ID,
    date: '2026-07-22',
    isBlocked: true,
    source: OccupancySourceEnum.GOOGLE_CALENDAR,
    externalEventId: 'gcal-evt-1',
    note: null,
    createdById: 'system',
    createdAt: new Date('2026-07-01T00:00:00Z'),
    updatedAt: new Date('2026-07-01T00:00:00Z')
};

/**
 * A Google contact birthday imported as occupancy, exactly as production held
 * it: `eventTitle` populated, `note` NULL (sync rows never write `note`).
 * This is the shape H-131 filled hosts' calendars with.
 */
const GOOGLE_BIRTHDAY_ROW = {
    id: 'occ-google-bday',
    accommodationId: ACC_ID,
    date: '2026-07-23',
    isBlocked: true,
    source: OccupancySourceEnum.GOOGLE_CALENDAR,
    externalEventId: 'gcal-bday-1',
    eventTitle: 'Delfina Asrilevich - Cumpleaños',
    note: null,
    createdById: 'system',
    createdAt: new Date('2026-07-01T00:00:00Z'),
    updatedAt: new Date('2026-07-01T00:00:00Z')
};

// Same `date` as MANUAL_ROW, different `source` — a valid state under the
// HOS-162 source-scoped unique index `(accommodationId, date, source)`.
const AIRBNB_ROW_SAME_DATE_AS_MANUAL = {
    id: 'occ-airbnb-1',
    accommodationId: ACC_ID,
    date: '2026-07-20',
    isBlocked: true,
    source: OccupancySourceEnum.AIRBNB,
    externalEventId: 'airbnb-evt-1',
    note: null,
    createdById: 'system',
    createdAt: new Date('2026-07-01T00:00:00Z'),
    updatedAt: new Date('2026-07-01T00:00:00Z')
};

const BOOKING_ROW = {
    id: 'occ-booking-1',
    accommodationId: ACC_ID,
    date: '2026-07-24',
    isBlocked: true,
    source: OccupancySourceEnum.BOOKING,
    externalEventId: 'booking-evt-1',
    note: null,
    createdById: 'system',
    createdAt: new Date('2026-07-01T00:00:00Z'),
    updatedAt: new Date('2026-07-01T00:00:00Z')
};

const defaultProps: CalendarSectionProps = {
    locale: 'es',
    accommodationId: ACC_ID
};

function makeListOk(occupancy: unknown[] = []) {
    return Promise.resolve({ ok: true as const, data: { occupancy } });
}

function makeBatchOk(occupancy: unknown[] = []) {
    return Promise.resolve({ ok: true as const, data: { occupancy } });
}

// ---------------------------------------------------------------------------
// Tests
// ---------------------------------------------------------------------------

describe('CalendarSection', () => {
    beforeEach(() => {
        vi.clearAllMocks();
        // Only fake `Date` (not timers) so Testing Library's async polling
        // (`waitFor`/`findBy*`, which rely on real setTimeout) keeps working.
        vi.useFakeTimers({ toFake: ['Date'] });
        vi.setSystemTime(TODAY);
        mockList.mockReturnValue(makeListOk([]));
    });

    afterEach(() => {
        vi.useRealTimers();
    });

    it('renders the section title and description', async () => {
        render(<CalendarSection {...defaultProps} />);
        expect(screen.getByText('Calendario de ocupación')).toBeInTheDocument();
        expect(
            screen.getByText(
                'Marcá los días en los que tu alojamiento está ocupado. Esas fechas no aparecerán disponibles en las búsquedas.'
            )
        ).toBeInTheDocument();
        await waitFor(() => expect(mockList).toHaveBeenCalled());
    });

    it.each([
        ['es', 'Julio de 2026'],
        ['en', 'July 2026'],
        ['pt', 'Julho de 2026']
    ] as const)('renders the month heading with only its first letter capitalized in %s (HOS-869)', async (locale, expected) => {
        render(
            <CalendarSection
                {...defaultProps}
                locale={locale}
            />
        );
        expect(screen.getByText(expected)).toBeInTheDocument();
        await waitFor(() => expect(mockList).toHaveBeenCalled());
    });

    it('renders a free day as an enabled button labeled "Libre"', async () => {
        mockList.mockReturnValue(makeListOk([]));
        render(<CalendarSection {...defaultProps} />);

        const freeDay = await screen.findByRole('button', {
            name: /25 de julio de 2026 — Libre/i
        });
        expect(freeDay).not.toBeDisabled();
    });

    it('renders a MANUAL-occupied day as disabled (edited via its bar, not the cell) with a manual bar', async () => {
        mockList.mockReturnValue(makeListOk([MANUAL_ROW]));
        render(<CalendarSection {...defaultProps} />);

        const occupiedDay = await screen.findByRole('button', {
            name: /20 de julio de 2026 — Ocupado — Manual/i
        });
        // HOS-175 interaction model: occupied days are inert at the cell — the
        // manual event is edited/removed by clicking its bar, not the cell.
        expect(occupiedDay).toBeDisabled();
        expect(occupiedDay).not.toHaveAttribute('aria-pressed');
        // Bar mode (HOS-162): occupancy renders as a source-colored span bar,
        // not a per-cell background/dot — the cell itself stays neutral.
        expect(document.querySelector('.barManual')).toBeInTheDocument();
    });

    it('renders a sync-sourced (Google Calendar) day as disabled and non-togglable', async () => {
        mockList.mockReturnValue(makeListOk([GOOGLE_ROW]));
        render(<CalendarSection {...defaultProps} />);

        const syncDay = await screen.findByRole('button', {
            name: /22 de julio de 2026 — Ocupado — Google Calendar/i
        });
        expect(syncDay).toBeDisabled();
        // Bar mode (HOS-162): the sync day is read-only (disabled) and its
        // occupancy shows as a Google-colored span bar.
        expect(document.querySelector('.barGoogle')).toBeInTheDocument();

        const user = userEvent.setup({ delay: null });
        await user.click(syncDay);

        // Disabled native buttons never fire onClick — no selection UI appears.
        expect(screen.queryByText(/1 día seleccionado/)).not.toBeInTheDocument();
    });

    it('selecting a free day and clicking "Bloquear" issues a batch block call', async () => {
        mockList.mockReturnValue(makeListOk([]));
        mockBatchToggle.mockReturnValue(makeBatchOk([{ ...MANUAL_ROW, date: '2026-07-25' }]));

        const user = userEvent.setup({ delay: null });
        render(<CalendarSection {...defaultProps} />);

        const freeDay = await screen.findByRole('button', {
            name: /25 de julio de 2026 — Libre/i
        });

        // Click start, then click the same day again -> single-day selection.
        await user.click(freeDay);
        await user.click(freeDay);

        expect(await screen.findByText('1 día seleccionado')).toBeInTheDocument();

        const blockButton = screen.getByRole('button', { name: 'Bloquear' });
        await user.click(blockButton);

        await waitFor(() => {
            expect(mockBatchToggle).toHaveBeenCalledWith({
                id: ACC_ID,
                dates: ['2026-07-25'],
                isBlocked: true,
                note: undefined
            });
        });
    });

    it('does not start a selection when an occupied day is clicked (occupied days are inert)', async () => {
        mockList.mockReturnValue(makeListOk([MANUAL_ROW]));

        const user = userEvent.setup({ delay: null });
        render(<CalendarSection {...defaultProps} />);

        const occupiedDay = await screen.findByRole('button', {
            name: /20 de julio de 2026 — Ocupado — Manual/i
        });

        // HOS-175: the cell is disabled — clicking it never starts a selection,
        // so the block/unblock action bar never appears. Removing/editing the
        // manual event happens via its bar's edit dialog instead.
        await user.click(occupiedDay);
        expect(screen.queryByText(/1 día seleccionado/)).not.toBeInTheDocument();
        expect(mockBatchToggle).not.toHaveBeenCalled();
    });

    it('a date with MANUAL + AIRBNB rows renders occupied+disabled and shows the MANUAL source by priority (HOS-162)', async () => {
        mockList.mockReturnValue(makeListOk([MANUAL_ROW, AIRBNB_ROW_SAME_DATE_AS_MANUAL]));
        render(<CalendarSection {...defaultProps} />);

        const occupiedDay = await screen.findByRole('button', {
            name: /20 de julio de 2026 — Ocupado — Manual/i
        });
        // HOS-175: occupied days are inert at the cell regardless of source mix.
        expect(occupiedDay).toBeDisabled();
        // Bar mode (HOS-162): occupancy renders as a source-colored span bar,
        // not a per-cell background/dot — the cell itself stays neutral.
        expect(document.querySelector('.barManual')).toBeInTheDocument();

        // Never shows the lower-priority Airbnb source once MANUAL wins.
        expect(
            screen.queryByRole('button', { name: /20 de julio de 2026 — Ocupado — Airbnb/i })
        ).not.toBeInTheDocument();
    });

    it('a date with only a BOOKING row renders occupied and disabled (read-only, no MANUAL row)', async () => {
        mockList.mockReturnValue(makeListOk([BOOKING_ROW]));
        render(<CalendarSection {...defaultProps} />);

        const syncDay = await screen.findByRole('button', {
            name: /24 de julio de 2026 — Ocupado — Booking\.com/i
        });
        expect(syncDay).toBeDisabled();
        // Bar mode (HOS-162): read-only sync day, occupancy shown as a
        // Booking-colored span bar.
        expect(document.querySelector('.barBooking')).toBeInTheDocument();
    });

    it('opens the edit dialog when a MANUAL event bar is clicked', async () => {
        mockList.mockReturnValue(makeListOk([MANUAL_ROW]));
        const user = userEvent.setup({ delay: null });
        render(<CalendarSection {...defaultProps} />);

        const bar = await screen.findByRole('button', { name: /Editar bloqueo/i });
        await user.click(bar);

        expect(await screen.findByRole('dialog')).toBeInTheDocument();
        expect(screen.getByRole('button', { name: 'Guardar cambios' })).toBeInTheDocument();
        expect(screen.getByRole('button', { name: 'Eliminar bloqueo' })).toBeInTheDocument();
    });

    it('saving an edit calls updateEvent with the old + new range and note', async () => {
        mockList.mockReturnValue(makeListOk([MANUAL_ROW]));
        mockUpdateEvent.mockReturnValue(makeBatchOk([]));
        const user = userEvent.setup({ delay: null });
        render(<CalendarSection {...defaultProps} />);

        await user.click(await screen.findByRole('button', { name: /Editar bloqueo/i }));
        expect(await screen.findByRole('dialog')).toBeInTheDocument();

        // Change only the text (dates untouched) for a deterministic assertion.
        const textInput = screen.getByPlaceholderText('Ej: reservado fuera de la plataforma');
        fireEvent.change(textInput, { target: { value: 'Reserva directa' } });
        await user.click(screen.getByRole('button', { name: 'Guardar cambios' }));

        await waitFor(() => {
            expect(mockUpdateEvent).toHaveBeenCalledWith({
                id: ACC_ID,
                oldStartDate: '2026-07-20',
                oldEndDate: '2026-07-20',
                newStartDate: '2026-07-20',
                newEndDate: '2026-07-20',
                note: 'Reserva directa'
            });
        });
    });

    it('deleting from the edit dialog unblocks the event range', async () => {
        mockList.mockReturnValue(makeListOk([MANUAL_ROW]));
        mockBatchToggle.mockReturnValue(makeBatchOk([]));
        const user = userEvent.setup({ delay: null });
        render(<CalendarSection {...defaultProps} />);

        await user.click(await screen.findByRole('button', { name: /Editar bloqueo/i }));
        expect(await screen.findByRole('dialog')).toBeInTheDocument();

        await user.click(screen.getByRole('button', { name: 'Eliminar bloqueo' }));

        await waitFor(() => {
            expect(mockBatchToggle).toHaveBeenCalledWith({
                id: ACC_ID,
                dates: ['2026-07-20'],
                isBlocked: false
            });
        });
    });

    // H-131 follow-up: a host who sees a day blocked by an imported event must
    // be able to find out WHAT it is. The bar used to be an `aria-hidden` div
    // whose only affordance was a hover tooltip, so on a phone — and for anyone
    // using a screen reader — the answer was unreachable.
    it('exposes a sync bar as a real, reachable button', async () => {
        mockList.mockReturnValue(makeListOk([GOOGLE_BIRTHDAY_ROW]));
        render(<CalendarSection {...defaultProps} />);

        const bar = await screen.findByRole('button', {
            name: /Día bloqueado: Delfina Asrilevich - Cumpleaños/i
        });

        // Reachable by role means: focusable, clickable, and announced. The
        // previous div was none of those.
        expect(bar).toBeInTheDocument();
        expect(bar).not.toHaveAttribute('aria-hidden');
    });

    it('opens the detail dialog naming the event and its source when a sync bar is clicked', async () => {
        mockList.mockReturnValue(makeListOk([GOOGLE_BIRTHDAY_ROW]));
        const user = userEvent.setup({ delay: null });
        render(<CalendarSection {...defaultProps} />);

        const bar = await screen.findByRole('button', {
            name: /Día bloqueado: Delfina Asrilevich - Cumpleaños/i
        });
        await user.click(bar);

        const dialog = await screen.findByRole('dialog');
        // The two answers the host came for, in full and untruncated.
        expect(within(dialog).getByText('Delfina Asrilevich - Cumpleaños')).toBeInTheDocument();
        expect(within(dialog).getByText('Google Calendar')).toBeInTheDocument();
    });

    it('offers no edit or delete for an imported block', async () => {
        mockList.mockReturnValue(makeListOk([GOOGLE_BIRTHDAY_ROW]));
        const user = userEvent.setup({ delay: null });
        render(<CalendarSection {...defaultProps} />);

        await user.click(
            await screen.findByRole('button', {
                name: /Día bloqueado: Delfina Asrilevich - Cumpleaños/i
            })
        );

        // Deleting a sync row here would be undone by the next reconcile, so
        // the dialog must not offer it. A MANUAL bar still gets both actions —
        // see 'opens the edit dialog when a MANUAL event bar is clicked'.
        const dialog = await screen.findByRole('dialog');
        expect(
            within(dialog).queryByRole('button', { name: 'Eliminar bloqueo' })
        ).not.toBeInTheDocument();
        expect(
            within(dialog).queryByRole('button', { name: 'Guardar cambios' })
        ).not.toBeInTheDocument();
    });

    it('never leaks a raw i18n key into the rendered output', async () => {
        mockList.mockReturnValue(makeListOk([MANUAL_ROW]));
        render(<CalendarSection {...defaultProps} />);

        await waitFor(() => expect(mockList).toHaveBeenCalled());
        expect(document.body.textContent).not.toMatch(/host\.properties\.editor\.calendar/);
    });

    it('keeps the empty-month hint when the only block sits in a trailing next-month cell (HOS-3023)', async () => {
        // July 2026 ends on Friday 31: Sat 1 and Sun 2 August are trailing cells.
        mockList.mockReturnValue(
            makeListOk([{ ...MANUAL_ROW, id: 'occ-aug', date: '2026-08-01' }])
        );
        render(<CalendarSection {...defaultProps} />);
        await waitFor(() => expect(mockList).toHaveBeenCalled());
        expect(await screen.findByText('Ningún día bloqueado este mes')).toBeInTheDocument();
    });

    it('hides the empty-month hint when a day of the viewed month is blocked', async () => {
        mockList.mockReturnValue(makeListOk([MANUAL_ROW]));
        render(<CalendarSection {...defaultProps} />);
        await waitFor(() => expect(mockList).toHaveBeenCalled());
        await screen.findAllByRole('button', { name: /20 de julio/ });
        expect(screen.queryByText('Ningún día bloqueado este mes')).not.toBeInTheDocument();
    });

    it('fetches the whole grid window: to is the day after the last trailing cell (HOS-3023)', async () => {
        render(<CalendarSection {...defaultProps} />);
        await waitFor(() => expect(mockList).toHaveBeenCalled());
        // July 2026 grid: Wed 1 July .. Sun 2 August, `to` exclusive.
        expect(mockList).toHaveBeenCalledWith({
            id: ACC_ID,
            from: '2026-07-01',
            to: '2026-08-03'
        });
    });

    describe('checkout day of a synced booking (HOS-3038)', () => {
        it('shows the day after the last synced night as Salida, still free to select', async () => {
            mockList.mockReturnValue(makeListOk([GOOGLE_ROW]));
            render(<CalendarSection {...defaultProps} />);

            const checkout = await screen.findByRole('button', {
                name: /23 de julio de 2026 — Salida/i
            });
            expect(checkout).toBeEnabled();
            expect(checkout).toHaveAttribute('data-day-state', 'checkout');
            // The booking's strip is the only thing drawn: no row was added.
            expect(document.querySelectorAll('.barGoogle')).toHaveLength(1);
            // The night itself is still occupied, and the days around stay free.
            expect(
                screen.getByRole('button', { name: /22 de julio de 2026 — Ocupado/i })
            ).toBeDisabled();
            expect(
                screen.getByRole('button', { name: /24 de julio de 2026 — Libre/i })
            ).toBeEnabled();
        });

        it('reads as occupied when another booking arrives the day the first one leaves', async () => {
            mockList.mockReturnValue(
                makeListOk([GOOGLE_ROW, { ...BOOKING_ROW, date: '2026-07-23' }])
            );
            render(<CalendarSection {...defaultProps} />);

            const turnover = await screen.findByRole('button', {
                name: /23 de julio de 2026 — Ocupado — Booking\.com/i
            });
            expect(turnover).toBeDisabled();
            expect(
                screen.queryByRole('button', { name: /23 de julio de 2026 — Salida/i })
            ).not.toBeInTheDocument();
            // The arriving booking leaves on the 24th, which is its own Salida day.
            expect(
                screen.getByRole('button', { name: /24 de julio de 2026 — Salida/i })
            ).toBeEnabled();
            // Both strips are drawn: the departing one still reaches that day.
            expect(document.querySelectorAll('.barGoogle')).toHaveLength(1);
            expect(document.querySelectorAll('.barBooking')).toHaveLength(1);
        });

        it('never turns a MANUAL block into a Salida day', async () => {
            mockList.mockReturnValue(makeListOk([MANUAL_ROW]));
            render(<CalendarSection {...defaultProps} />);

            await screen.findByRole('button', { name: /20 de julio de 2026 — Ocupado/i });
            expect(screen.queryByRole('button', { name: /— Salida/i })).not.toBeInTheDocument();
        });
    });
});

describe('CalendarSection, days of a disconnected calendar (HOS-4609)', () => {
    const releasable = { ...GOOGLE_ROW, isReleasable: true };

    beforeEach(() => {
        vi.useFakeTimers({ toFake: ['Date'] });
        vi.setSystemTime(TODAY);
        mockList.mockReset().mockResolvedValue({ ok: true, data: { occupancy: [releasable] } });
        mockBatchToggle.mockReset().mockResolvedValue({ ok: true, data: { occupancy: [] } });
    });

    afterEach(() => {
        vi.useRealTimers();
    });

    const dayButton = () => screen.findByRole('button', { name: /^22 de julio de 2026/ });

    it('keeps a connected calendar day disabled', async () => {
        mockList.mockResolvedValue({ ok: true, data: { occupancy: [GOOGLE_ROW] } });
        render(
            <CalendarSection
                locale="es"
                accommodationId={ACC_ID}
            />
        );

        expect(await dayButton()).toBeDisabled();
    });

    it('frees the day from its button', async () => {
        render(
            <CalendarSection
                locale="es"
                accommodationId={ACC_ID}
            />
        );

        const day = await dayButton();
        expect(day).toBeEnabled();
        await userEvent.click(day);
        await userEvent.click(day);
        await userEvent.click(await screen.findByRole('button', { name: 'Liberar' }));

        expect(mockBatchToggle).toHaveBeenCalledWith({
            id: ACC_ID,
            dates: ['2026-07-22'],
            isBlocked: false,
            sources: [OccupancySourceEnum.GOOGLE_CALENDAR]
        });
    });

    it('frees the whole event from its dialog, naming its source', async () => {
        render(
            <CalendarSection
                locale="es"
                accommodationId={ACC_ID}
            />
        );
        await dayButton();

        await userEvent.click(screen.getByRole('button', { name: /^Día bloqueado/ }));
        await userEvent.click(
            within(screen.getByRole('dialog')).getByRole('button', { name: 'Liberar' })
        );

        expect(mockBatchToggle).toHaveBeenCalledWith({
            id: ACC_ID,
            dates: ['2026-07-22'],
            isBlocked: false,
            sources: [OccupancySourceEnum.GOOGLE_CALENDAR]
        });
    });

    it('never names MANUAL, so a manual block inside the range survives', async () => {
        const rows = [
            { ...releasable, id: 'd20', date: '2026-07-20' },
            { ...MANUAL_ROW, id: 'm22', date: '2026-07-22', note: 'Reservado' },
            { ...releasable, id: 'd25', date: '2026-07-25' }
        ];
        mockList.mockResolvedValue({ ok: true, data: { occupancy: rows } });
        mockBatchToggle.mockResolvedValue({ ok: true, data: { occupancy: [rows[1]] } });
        render(
            <CalendarSection
                locale="es"
                accommodationId={ACC_ID}
            />
        );

        await userEvent.click(await screen.findByRole('button', { name: /^20 de julio de 2026/ }));
        await userEvent.click(screen.getByRole('button', { name: /^25 de julio de 2026/ }));
        await userEvent.click(await screen.findByRole('button', { name: 'Liberar' }));

        expect(mockBatchToggle).toHaveBeenCalledWith(
            expect.objectContaining({ sources: [OccupancySourceEnum.GOOGLE_CALENDAR] })
        );
        // The manual block survived, and that is not reported as a reconnection.
        expect(screen.queryByText(/conectado de nuevo/)).not.toBeInTheDocument();
        expect(screen.queryByRole('button', { name: 'Liberar' })).not.toBeInTheDocument();
    });

    it('offers to free a range whose releasable days are in a month no longer on screen', async () => {
        mockList.mockImplementation(async ({ from, to }: { from: string; to: string }) => ({
            ok: true,
            data: {
                occupancy: [releasable].filter((row) => row.date >= from && row.date < to)
            }
        }));
        render(
            <CalendarSection
                locale="es"
                accommodationId={ACC_ID}
            />
        );

        await userEvent.click(await screen.findByRole('button', { name: /^21 de julio de 2026/ }));
        await userEvent.click(screen.getByRole('button', { name: /Mes siguiente/ }));
        await userEvent.click(await screen.findByRole('button', { name: /^10 de agosto de 2026/ }));

        expect(await screen.findByRole('button', { name: 'Liberar' })).toBeInTheDocument();
    });

    it.each([
        'range',
        'dialog'
    ])('says the calendar is connected again when the %s release deletes nothing', async (path) => {
        mockBatchToggle.mockResolvedValue({ ok: true, data: { occupancy: [GOOGLE_ROW] } });
        render(
            <CalendarSection
                locale="es"
                accommodationId={ACC_ID}
            />
        );
        const day = await dayButton();
        if (path === 'range') {
            await userEvent.click(day);
            await userEvent.click(day);
        } else {
            await userEvent.click(screen.getByRole('button', { name: /^Día bloqueado/ }));
        }
        const readsBefore = mockList.mock.calls.length;

        await userEvent.click(await screen.findByRole('button', { name: 'Liberar' }));

        expect(await screen.findByText(/conectado de nuevo/)).toBeInTheDocument();
        expect(mockList.mock.calls.length).toBeGreaterThan(readsBefore);
    });
});
