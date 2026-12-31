/**
 * @file UnitCalendarSection.test.tsx
 * @description The calendar of a complex or hotel, for its owner (HOS-55, U8.1), over the real
 * requests: only `fetch` is replaced.
 */

import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import {
    LimitKeyEnum,
    listOccupancyNights,
    OccupancySourceEnum,
    type OwnerUnits,
    OwnerUnitsSchema
} from '@repo/schemas';
import { fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { shortenUnitName } from '@/components/host/editor/unit-calendar/UnitCalendarGrid';
import {
    UnitCalendarSection,
    type UnitCalendarSectionProps
} from '@/components/host/editor/unit-calendar/UnitCalendarSection.client';

const id = (n: number): string => `00000000-0000-4000-8000-${String(n).padStart(12, '0')}`;
const LISTING = id(900);
const PATH = `/api/v1/protected/accommodations/${LISTING}`;
const { MANUAL, AIRBNB } = OccupancySourceEnum;

/** A group whose units are `<name> 1`, `<name> 2`…, all published. */
const group = (n: number, name: string, unitCount: number): OwnerUnits['groups'][number] => ({
    id: id(n),
    name,
    description: null,
    saleMode: 'UNIT',
    bathroomKind: 'PRIVATE',
    price: 70_000,
    currency: 'ARS' as OwnerUnits['groups'][number]['currency'],
    capacity: 4,
    bedrooms: 1,
    bathrooms: 1,
    beds: [],
    areaM2: null,
    sortOrder: n,
    version: 1,
    amenityIds: [],
    units: Array.from({ length: unitCount }, (_, index) => ({
        id: id(n * 100 + index + 1),
        unitGroupId: id(n),
        name: unitCount === 1 ? name : `${name} ${index + 1}`,
        status: 'PUBLISHED',
        outOfService: false,
        sortOrder: index
    })),
    coverUrl: null,
    missing: []
});

/** `Coral 1` to `Coral 11`, and `Loft`. */
const TWELVE = [group(1, 'Coral', 11), group(2, 'Loft', 1)];
const coral = (n: number): string => id(100 + n);
const LOFT = id(201);

interface Stay {
    readonly unitId: string;
    readonly from: string;
    readonly to: string;
    readonly source?: OccupancySourceEnum;
}

/** The nights of some stays, as the API lists them. */
const nightsOf = (stays: readonly Stay[]) =>
    stays.flatMap(({ unitId, from, to, source = MANUAL }) =>
        listOccupancyNights({ from, to }).map((date) => ({
            id: id(1),
            accommodationId: LISTING,
            unitId,
            date,
            isBlocked: true,
            source,
            externalEventId: source === MANUAL ? null : `event-${from}`,
            eventTitle: null,
            note: null,
            createdById: id(1),
            createdAt: '2026-01-01T00:00:00.000Z',
            updatedAt: '2026-01-01T00:00:00.000Z'
        }))
    );

/** One night of the first `count` Corals on 10 January. */
const tenth = (count: number): Stay[] =>
    Array.from({ length: count }, (_, index) => ({
        unitId: coral(index + 1),
        from: '2026-01-10',
        to: '2026-01-11'
    }));

const fetchMock = vi.fn();
let groups: OwnerUnits['groups'];
let stays: readonly Stay[];
let failing: 'units' | 'occupancy' | null;

/** The `from` and `to` of each read of the calendar. */
const ranges = (): (readonly [string, string])[] =>
    fetchMock.mock.calls
        .map(([url]) => new URL(String(url), 'http://localhost'))
        .filter(({ pathname }) => pathname.endsWith('/occupancy'))
        .map(({ searchParams }) => [
            String(searchParams.get('from')),
            String(searchParams.get('to'))
        ]);

beforeEach(() => {
    groups = TWELVE;
    stays = [];
    failing = null;
    window.sessionStorage.clear();
    // Only the clock: the requests and the clicks still take real time.
    vi.useFakeTimers({ toFake: ['Date'], now: new Date(2026, 0, 5, 23, 30) });
    fetchMock.mockImplementation(async (input: string) => {
        const { pathname, searchParams } = new URL(String(input), 'http://localhost');
        const kind = pathname === `${PATH}/units` ? 'units' : 'occupancy';
        if (failing === kind) {
            return Response.json(
                { success: false, error: { code: 'INTERNAL_ERROR', message: 'x' } },
                { status: 500 }
            );
        }
        if (kind === 'units') {
            const data = OwnerUnitsSchema.parse({
                unitNoun: 'CABIN',
                plannedUnitCount: null,
                groups,
                usage: { limitKey: LimitKeyEnum.MAX_COMPLEX_UNITS, published: 12, max: null }
            });
            return Response.json({ success: true, data });
        }
        const from = String(searchParams.get('from'));
        const to = String(searchParams.get('to'));
        const occupancy = nightsOf(stays).filter(({ date }) => from <= date && date < to);
        return Response.json({ success: true, data: { occupancy } });
    });
    vi.stubGlobal('fetch', fetchMock);
});

afterEach(() => {
    vi.useRealTimers();
    vi.unstubAllGlobals();
    vi.clearAllMocks();
});

async function renderCalendar(props: Partial<UnitCalendarSectionProps> = {}) {
    const view = render(
        <UnitCalendarSection
            locale="es"
            accommodationId={LISTING}
            family="COMPLEX"
            unitNoun="CABIN"
            publicationStatus="PUBLISHED"
            {...props}
        />
    );
    await screen.findByRole('grid');
    return view;
}

const day = (name: string) => screen.getByRole('button', { name });
/** The bars on screen, by what they say. */
const bars = () => screen.queryAllByRole('button', { name: /Entran el/ });

describe('UnitCalendarSection', () => {
    it('shows the whole month, with a bar per occupancy that names the unit', async () => {
        stays = [
            { unitId: coral(3), from: '2026-01-13', to: '2026-01-16' },
            { unitId: LOFT, from: '2026-01-13', to: '2026-01-15', source: AIRBNB }
        ];
        await renderCalendar();
        const grid = screen.getByRole('grid', {
            name: 'Calendario de tus cabañas, Enero de 2026'
        });
        expect(within(grid).getAllByRole('columnheader')).toHaveLength(7);
        expect(day('1 de enero, 0 ocupadas, 12 libres')).toBeInTheDocument();
        expect(day('31 de enero, 0 ocupadas, 12 libres')).toBeInTheDocument();
        expect(bars().map((bar) => bar.getAttribute('aria-label'))).toEqual([
            'Coral 3, Cargada por vos. Entran el 13 de enero, se van el 16 de enero.',
            'Loft, Airbnb. Entran el 13 de enero, se van el 15 de enero.'
        ]);
        expect(screen.getByText('Coral 3', { selector: 'span' })).toBeInTheDocument();
        expect(screen.getByText('Loft · Airbnb')).toBeInTheDocument();
    });

    it('takes the nights of the 10th and the 11th, and leaves the 12th free', async () => {
        stays = [{ unitId: LOFT, from: '2026-01-10', to: '2026-01-12' }];
        await renderCalendar();
        expect(day('10 de enero, 1 ocupada, 11 libres')).toBeInTheDocument();
        expect(day('11 de enero, 1 ocupada, 11 libres')).toBeInTheDocument();
        expect(day('12 de enero, 0 ocupadas, 12 libres')).toBeInTheDocument();
    });

    it('draws 3 of 6 occupancies and opens the day, with all of them, from "+3 más"', async () => {
        stays = tenth(6);
        const onDayOpen = vi.fn();
        const user = userEvent.setup({ delay: null });
        await renderCalendar({ onDayOpen, onBarOpen: vi.fn() });
        expect(bars()).toHaveLength(3);
        const more = day('Ver todas las ocupaciones del 10 de enero: 6');
        expect(more).toHaveTextContent('+3 más');
        await user.click(more);
        expect(onDayOpen).toHaveBeenCalledExactlyOnceWith(
            expect.objectContaining({
                dateKey: '2026-01-10',
                busyCount: 6,
                freeCount: 6,
                isFull: false
            })
        );
        expect(onDayOpen.mock.calls[0]?.[0].occupancies).toHaveLength(6);
    });

    it('paints a day only when the last unit is taken, and then says so', async () => {
        stays = [
            ...tenth(11),
            { unitId: LOFT, from: '2026-01-11', to: '2026-01-12' },
            ...tenth(11).map((stay) => ({ ...stay, from: '2026-01-11', to: '2026-01-12' }))
        ];
        await renderCalendar();
        const almost = day('10 de enero, 11 ocupadas, 1 libre');
        expect(almost).not.toHaveAttribute('data-full');
        expect(almost).not.toHaveTextContent('Completo');
        const full = day('11 de enero, 12 ocupadas, 0 libres, Completo');
        expect(full).toHaveAttribute('data-full', 'true');
        expect(full).toHaveTextContent('Completo');
        expect(screen.getByText('Día completo')).toBeInTheDocument();
    });

    it('does not wait for a unit in repair or not published', async () => {
        const [corals, loft] = TWELVE;
        if (!corals || !loft) throw new Error('fixture');
        groups = [
            {
                ...corals,
                units: corals.units.map((unit, index) =>
                    index === 9
                        ? { ...unit, outOfService: true }
                        : index === 10
                          ? { ...unit, status: 'DRAFT' }
                          : unit
                )
            },
            loft
        ];
        stays = [...tenth(9), { unitId: LOFT, from: '2026-01-10', to: '2026-01-11' }];
        await renderCalendar();
        expect(day('10 de enero, 10 ocupadas, 0 libres, Completo')).toBeInTheDocument();
    });

    it('filters by group and by unit, decides the full days over them, and remembers it', async () => {
        stays = tenth(11);
        const user = userEvent.setup({ delay: null });
        const { unmount } = await renderCalendar();
        const filter = screen.getByRole('combobox', { name: 'Qué querés ver' });
        expect(filter).toHaveDisplayValue('Todas las cabañas');
        await user.selectOptions(filter, 'Todas las de Coral');
        expect(day('10 de enero, 11 ocupadas, 0 libres, Completo')).toBeInTheDocument();
        await user.selectOptions(filter, 'Loft');
        expect(day('10 de enero, 0 ocupadas, 1 libre')).toBeInTheDocument();
        expect(bars()).toHaveLength(0);
        unmount();
        await renderCalendar();
        expect(screen.getByRole('combobox')).toHaveDisplayValue('Loft');
    });

    it('shows every unit when the one remembered is not there any more', async () => {
        window.sessionStorage.setItem(`hospeda:unitCalendar:filter:${LISTING}`, `unit:${id(777)}`);
        await renderCalendar();
        expect(screen.getByRole('combobox')).toHaveDisplayValue('Todas las cabañas');
    });

    it('is one stop of the Tab key, moves with the arrows and opens with Enter', async () => {
        stays = tenth(6);
        const onDayOpen = vi.fn();
        const user = userEvent.setup({ delay: null });
        await renderCalendar({ onDayOpen, onBarOpen: vi.fn() });
        const grid = screen.getByRole('grid');
        expect(grid.querySelectorAll('[tabindex="0"]')).toHaveLength(1);
        const today = day('5 de enero, 0 ocupadas, 12 libres');
        expect(today).toHaveAttribute('aria-current', 'date');
        expect(today).toHaveAttribute('tabindex', '0');
        today.focus();
        await user.keyboard('{ArrowDown}{ArrowLeft}');
        expect(day('11 de enero, 0 ocupadas, 12 libres')).toHaveFocus();
        await user.keyboard('{ArrowRight}{ArrowUp}{ArrowUp}');
        // The 5th is a Monday of the first full week: above it there is no day of the month.
        expect(today).toHaveFocus();
        await user.keyboard('{ArrowRight>5/}{Enter}');
        expect(day('10 de enero, 6 ocupadas, 6 libres')).toHaveFocus();
        expect(grid.querySelectorAll('[tabindex="0"]')).toHaveLength(1);
        expect(onDayOpen).toHaveBeenCalledOnce();
    });

    it('leaves the arrows with a modifier to the browser', async () => {
        await renderCalendar();
        const today = day('5 de enero, 0 ocupadas, 12 libres');
        today.focus();
        for (const modifier of ['altKey', 'ctrlKey', 'metaKey', 'shiftKey']) {
            // `true`: nobody called preventDefault.
            expect(fireEvent.keyDown(today, { key: 'ArrowRight', [modifier]: true })).toBe(true);
            expect(today).toHaveFocus();
        }
        expect(fireEvent.keyDown(today, { key: 'ArrowRight' })).toBe(false);
        expect(day('6 de enero, 0 ocupadas, 12 libres')).toHaveFocus();
    });

    it('tells every origin apart without color, in the bars and in the legend', async () => {
        const { GOOGLE_CALENDAR, BOOKING, OTHER } = OccupancySourceEnum;
        stays = [MANUAL, GOOGLE_CALENDAR, AIRBNB, BOOKING, OTHER].map((source, index) => ({
            unitId: LOFT,
            from: `2026-01-1${index}`,
            to: `2026-01-1${index + 1}`,
            source
        }));
        await renderCalendar();
        const marks = bars().map((bar) => bar.firstElementChild);
        // What a phone shows: the mark and "L". The first two are drawings, the rest letters.
        expect(marks.slice(2).map((mark) => mark?.textContent)).toEqual(['A', 'B', 'O']);
        expect(new Set(marks.map((mark) => mark?.innerHTML)).size).toBe(5);
        const legend = [/Airbnb/, /Booking/, /Otro calendario/].map(
            (name) => screen.getByText(name, { selector: '[class*="legendItem"]' }).textContent
        );
        expect(legend).toEqual([
            'ASincronizado — Airbnb',
            'BSincronizado — Booking.com',
            'OSincronizado — Otro calendario'
        ]);
    });

    it('draws the focus over the bars without raising the day, which would hide them', () => {
        // jsdom paints nothing, so this reads the rules.
        const css = readFileSync(
            resolve(
                import.meta.dirname,
                '../../../../../src/components/host/editor/unit-calendar/UnitCalendarSection.module.css'
            ),
            'utf8'
        );
        const rulesOf = (selector: string): string =>
            [...css.matchAll(/^([^{}@/]+) \{([^}]*)\}/gm)]
                .filter(([, selectors]) =>
                    selectors?.split(',').some((one) => one.trim() === selector)
                )
                .map(([, , body]) => body)
                .join('');
        for (const state of ['.day', '.day:focus-visible', '.dayPast', '.dayFull']) {
            expect(rulesOf(state)).not.toBe('');
            expect(rulesOf(state)).not.toContain('z-index');
        }
        const ring = rulesOf('.day:focus-visible::after');
        expect(ring).toContain('z-index: 3');
        expect(ring).toContain('pointer-events: none');
        expect(ring).toContain('outline: 2px solid var(--focus-ring)');
        expect(ring).not.toContain('background');
        expect(rulesOf('.bar')).toContain('z-index: 2');
    });

    it('hands the whole stay to who opens a bar, also when it leaves the month', async () => {
        stays = [{ unitId: LOFT, from: '2026-01-30', to: '2026-04-20', source: AIRBNB }];
        const onBarOpen = vi.fn();
        const user = userEvent.setup({ delay: null });
        await renderCalendar({ onDayOpen: vi.fn(), onBarOpen });
        await user.click(day('Loft, Airbnb. Entran el 30 de enero, se van el 20 de abril.'));
        expect(onBarOpen).toHaveBeenCalledExactlyOnceWith(
            expect.objectContaining({
                unitId: LOFT,
                startKey: '2026-01-30',
                endKey: '2026-04-19',
                checkOutKey: '2026-04-20'
            })
        );
        expect(screen.queryByText(/solo para mirar/)).not.toBeInTheDocument();
    });

    it('reads at most 62 days at a time, and goes on only for a stay of the month', async () => {
        stays = [{ unitId: LOFT, from: '2026-02-20', to: '2026-12-01' }];
        await renderCalendar();
        expect(ranges()).toEqual([['2026-01-01', '2026-02-02']]);
        stays = [
            { unitId: LOFT, from: '2026-01-20', to: '2026-02-10' },
            { unitId: coral(1), from: '2026-02-20', to: '2026-12-01' }
        ];
        fetchMock.mockClear();
        await renderCalendar();
        expect(ranges()).toEqual([
            ['2026-01-01', '2026-02-02'],
            ['2026-02-02', '2026-04-05']
        ]);
    });

    it('says why a day or a bar opens nothing while there are no dialogs', async () => {
        stays = tenth(1);
        await renderCalendar();
        const why =
            'Por ahora este calendario es solo para mirar: tocar un día o una barra no abre nada.';
        expect(screen.getByText(why)).toBeVisible();
        for (const button of [day('10 de enero, 1 ocupada, 11 libres'), ...bars()]) {
            expect(button).toHaveAttribute('aria-disabled', 'true');
            expect(button).toHaveAccessibleDescription(why);
        }
    });

    it('changes the month without asking for the units again, and announces it', async () => {
        const user = userEvent.setup({ delay: null });
        await renderCalendar();
        expect(day('Mes anterior')).toBeDisabled();
        await user.click(day('Mes siguiente'));
        await screen.findByRole('grid', { name: /Febrero de 2026/ });
        expect(day('28 de febrero, 0 ocupadas, 12 libres')).toBeInTheDocument();
        expect(
            screen.getByText('Febrero de 2026', { selector: '[aria-live]' })
        ).toBeInTheDocument();
        const unitReads = fetchMock.mock.calls.filter(([url]) => String(url).endsWith('/units'));
        expect(unitReads).toHaveLength(1);
    });

    it.each([
        'units',
        'occupancy'
    ] as const)('never draws a free month when the %s cannot be read, and tries again', async (kind) => {
        failing = kind;
        stays = tenth(1);
        const user = userEvent.setup({ delay: null });
        render(
            <UnitCalendarSection
                locale="es"
                accommodationId={LISTING}
                family="COMPLEX"
                unitNoun="CABIN"
                publicationStatus="PUBLISHED"
            />
        );
        const alert = await screen.findByRole('alert');
        expect(alert).toHaveTextContent('No pudimos cargar el calendario. Probá de nuevo.');
        expect(screen.queryByRole('grid')).not.toBeInTheDocument();
        failing = null;
        await user.click(within(alert).getByRole('button'));
        await screen.findByRole('grid');
        expect(screen.queryByRole('alert')).not.toBeInTheDocument();
        expect(bars()).toHaveLength(1);
    });

    it('offers to add the first unit instead of an empty month', async () => {
        groups = [];
        render(
            <UnitCalendarSection
                locale="es"
                accommodationId={LISTING}
                family="COMPLEX"
                unitNoun="CABIN"
                publicationStatus="DRAFT"
            />
        );
        expect(await screen.findByRole('link', { name: 'Agregar cabaña' })).toHaveAttribute(
            'href',
            expect.stringContaining(`/propiedades/${LISTING}/editar/unidades/nueva`)
        );
        await waitFor(() => expect(screen.queryByRole('grid')).not.toBeInTheDocument());
    });

    it.each([
        [
            'COMPLEX',
            'APARTMENT',
            'es',
            'Todos los departamentos',
            '10 de enero, 1 ocupado, 11 libres'
        ],
        ['HOTEL', 'CABIN', 'es', 'Todas las habitaciones', '10 de enero, 1 ocupada, 11 libres'],
        ['HOTEL', 'ROOM', 'pt', 'Todos os quartos', '10 de janeiro, 1 ocupado, 11 livres'],
        ['COMPLEX', 'HOUSE', 'en', 'All the houses', 'January 10, 1 taken, 11 free']
    ] as const)('names the units of a %s of %s in %s', async (family, unitNoun, locale, all, name) => {
        stays = tenth(1);
        await renderCalendar({ family, unitNoun, locale });
        expect(screen.getByRole('option', { name: all })).toBeInTheDocument();
        expect(day(name)).toBeInTheDocument();
    });
});

describe('shortenUnitName', () => {
    it.each([
        ['Coral', 'C'],
        ['cabaña 12', 'C12'],
        ['101', '101'],
        ['Árbol', 'Á']
    ])('shortens %s to %s', (name, short) => {
        expect(shortenUnitName({ name })).toBe(short);
    });
});
