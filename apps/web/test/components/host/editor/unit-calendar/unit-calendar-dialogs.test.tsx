/**
 * @file unit-calendar-dialogs.test.tsx
 * @description The dialogs of the calendar of a complex or hotel (HOS-55, U8.2), opened from the
 * calendar itself and over the real requests: only `fetch` is replaced, by a calendar that takes
 * and frees nights with the rules and the body schema of the API.
 */

import {
    OccupancySourceEnum,
    type OwnerUnits,
    type UnitOccupancyBatchHttpBody,
    UnitOccupancyBatchHttpBodySchema
} from '@repo/schemas';
import { fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { AccountToastRegion } from '@/components/account/ui/AccountToastRegion';
import {
    UnitCalendarSection,
    type UnitCalendarSectionProps
} from '@/components/host/editor/unit-calendar/UnitCalendarSection.client';
import { clearToasts } from '@/store/toast-store';
import {
    coral,
    group,
    LISTING,
    LOFT,
    nightsOf,
    PATH,
    type Stay,
    TWELVE,
    tenth,
    unitsOf
} from './unit-calendar-fixtures';

const { MANUAL, AIRBNB, OTHER } = OccupancySourceEnum;
const DORMS = [{ ...group(3, 'Dormi', 2), saleMode: 'BED' as const }];
const DORM = '00000000-0000-4000-8000-000000000301';

let groups: OwnerUnits['groups'];
let nights: ReturnType<typeof nightsOf>;
/** The bodies of every change asked for. */
let changes: UnitOccupancyBatchHttpBody[];
/** Runs instead of the change, when a test needs another answer. */
let onChange: (() => Promise<Response>) | null;
let monthReads: number;
/** Holds the next readings of the month, when a test has to act before they end. */
let holdMonth: Promise<void> | null;

const refuse = (status: number, error: Record<string, unknown>) =>
    Response.json({ success: false, error: { message: 'x', ...error } }, { status });

/** `POST /units/occupancy/batch`, as the API does it. */
function applyChange(body: UnitOccupancyBatchHttpBody): Response {
    const { unitIds, from, to, action, note } = body;
    const inRange = (night: (typeof nights)[number]) =>
        unitIds.includes(night.unitId) && from <= night.date && night.date < to;
    if (action === 'block') {
        const names = new Map(groups.flatMap(({ units }) => units.map((u) => [u.id, u.name])));
        const units = unitIds
            .map((unitId) => ({
                unitId,
                name: names.get(unitId),
                dates: nights
                    .filter((night) => night.unitId === unitId && inRange(night))
                    .map(({ date }) => date)
            }))
            .filter(({ dates }) => dates.length > 0);
        if (units.length > 0) {
            return refuse(409, { code: 'UNIT_DATES_TAKEN', details: { units } });
        }
        nights = [
            ...nights,
            ...nightsOf(unitIds.map((unitId) => ({ unitId, from, to, note: note ?? undefined })))
        ];
    } else {
        nights = nights.filter((night) => night.source !== MANUAL || !inRange(night));
    }
    return Response.json({ success: true, data: { occupancy: nights.filter(inRange) } });
}

beforeEach(() => {
    groups = TWELVE;
    nights = [];
    changes = [];
    onChange = null;
    monthReads = 0;
    holdMonth = null;
    window.sessionStorage.clear();
    clearToasts();
    vi.useFakeTimers({ toFake: ['Date'], now: new Date(2026, 0, 5, 23, 30) });
    vi.stubGlobal(
        'fetch',
        vi.fn(async (input: string, init?: RequestInit) => {
            const { pathname, searchParams } = new URL(String(input), 'http://localhost');
            if (pathname === `${PATH}/units/occupancy/batch` && init?.method === 'POST') {
                const body = UnitOccupancyBatchHttpBodySchema.parse(JSON.parse(String(init.body)));
                changes.push(body);
                return onChange ? onChange() : applyChange(body);
            }
            if (pathname === `${PATH}/units`) {
                return Response.json({ success: true, data: unitsOf(groups) });
            }
            monthReads += 1;
            await holdMonth;
            const from = String(searchParams.get('from'));
            const to = String(searchParams.get('to'));
            const occupancy = nights.filter(({ date }) => from <= date && date < to);
            return Response.json({ success: true, data: { occupancy } });
        })
    );
});

afterEach(() => {
    vi.useRealTimers();
    vi.unstubAllGlobals();
});

async function renderCalendar({
    stays = [],
    ...props
}: Partial<UnitCalendarSectionProps> & { readonly stays?: readonly Stay[] } = {}) {
    nights = nightsOf(stays);
    render(
        <>
            <UnitCalendarSection
                locale="es"
                accommodationId={LISTING}
                family="COMPLEX"
                unitNoun="CABIN"
                publicationStatus="PUBLISHED"
                {...props}
            />
            <AccountToastRegion locale={props.locale ?? 'es'} />
        </>
    );
    await screen.findByRole('grid');
    return userEvent.setup({ delay: null });
}

type User = ReturnType<typeof userEvent.setup>;

const button = (name: string | RegExp) => screen.getByRole('button', { name });
const dialog = (name: string) => screen.getByRole('dialog', { name });
const checkbox = (name: string | RegExp) => screen.getByRole('checkbox', { name });
const setDate = (name: RegExp, value: string) =>
    fireEvent.change(screen.getByLabelText(name), { target: { value } });

/** Opens a day and, from it, the form. */
async function openForm({ user, day = /^10 de enero/ }: { user: User; day?: RegExp }) {
    await user.click(button(day));
    await user.click(button(/^Marcar /));
}

describe('the day', () => {
    it('lists the six occupancies behind "+3 más", also from the day, and how many are free', async () => {
        const user = await renderCalendar({
            stays: [
                ...tenth(5),
                { unitId: LOFT, from: '2026-01-09', to: '2026-01-12', source: AIRBNB }
            ]
        });
        const more = button('Ver todas las ocupaciones del 10 de enero: 6');
        expect(more).toHaveTextContent('+3 más');
        await user.click(more);
        const day = dialog('10 de enero');
        expect(day).toHaveTextContent('6 ocupadas, 6 libres');
        const list = within(day).getByRole('list', { name: 'Ocupaciones del 10 de enero' });
        expect(
            within(list)
                .getAllByRole('button')
                .map((stay) => stay.textContent?.replace(/\s+/g, ' '))
        ).toEqual([
            'Loft A Airbnb, del 9 de enero al 12 de enero',
            ...[1, 2, 3, 4, 5].map(
                (n) => `Coral ${n} Cargada por vos, del 10 de enero al 11 de enero`
            )
        ]);
    });

    it('shows the note and opens each occupancy', async () => {
        const user = await renderCalendar({
            stays: [{ unitId: LOFT, from: '2026-01-10', to: '2026-01-12', note: 'Familia Paz' }]
        });
        await user.click(button(/^10 de enero/));
        await user.click(
            within(dialog('10 de enero')).getByRole('button', { name: /Familia Paz/ })
        );
        expect(dialog('Loft')).toHaveTextContent('12 de enero de 2026');
    });

    it('marks nothing on a day before today, nor on one with every unit taken', async () => {
        const user = await renderCalendar({
            stays: [...tenth(11), { unitId: LOFT, from: '2026-01-10', to: '2026-01-11' }]
        });
        for (const day of [/^4 de enero/, /^10 de enero/]) {
            await user.click(button(day));
            expect(screen.getByRole('dialog')).toBeInTheDocument();
            expect(screen.queryByRole('button', { name: /^Marcar/ })).not.toBeInTheDocument();
            await user.keyboard('{Escape}');
        }
        // Today is the one of the owner: at 23:30 in Argentina it is already the 6th in UTC.
        await user.click(button(/^5 de enero/));
        expect(button('Marcar ocupada')).toBeInTheDocument();
    });
});

describe('marking units', () => {
    it('takes several units in one request, with the day they leave as it is', async () => {
        const user = await renderCalendar();
        await openForm({ user });
        await user.click(checkbox('Coral 1'));
        await user.click(checkbox('Loft'));
        expect(screen.getByLabelText(/^Entran/)).toHaveValue('2026-01-10');
        setDate(/^Se van/, '2026-01-12');
        await user.type(screen.getByLabelText(/^Nota/), ' Familia Paz ');
        await user.click(button('Guardar'));
        await screen.findByRole('grid');
        expect(changes).toEqual([
            {
                unitIds: [coral(1), LOFT],
                from: '2026-01-10',
                to: '2026-01-12',
                action: 'block',
                note: 'Familia Paz'
            }
        ]);
        expect(screen.queryByRole('dialog')).not.toBeInTheDocument();
        expect(button('11 de enero, 2 ocupadas, 10 libres')).toBeInTheDocument();
        expect(button('12 de enero, 0 ocupadas, 12 libres')).toBeInTheDocument();
    });

    it('chooses every unit at once, and offers only the ones on screen', async () => {
        const user = await renderCalendar();
        await user.selectOptions(screen.getByRole('combobox'), 'Todas las de Coral');
        await openForm({ user });
        expect(screen.queryByRole('checkbox', { name: 'Loft' })).not.toBeInTheDocument();
        await user.click(checkbox('Coral 3'));
        expect(checkbox('Elegir todas')).toBePartiallyChecked();
        await user.click(checkbox('Elegir todas'));
        await user.click(button('Guardar'));
        await waitFor(() => expect(changes).toHaveLength(1));
        expect(changes[0]?.unitIds).toHaveLength(11);
    });

    it('says next to each field what is wrong, without asking the API nor losing anything', async () => {
        const user = await renderCalendar();
        await openForm({ user });
        await user.type(screen.getByLabelText(/^Nota/), 'Familia Paz');
        await user.click(button('Guardar'));
        expect(
            screen.getByRole('group', { name: '¿Qué cabañas querés marcar?' })
        ).toHaveAccessibleDescription(/Elegí al menos una\./);
        expect(checkbox('Elegir todas')).toHaveFocus();
        await user.click(checkbox('Loft'));
        for (const to of ['2026-01-10', '2026-01-09']) {
            setDate(/^Se van/, to);
            await user.click(button('Guardar'));
            const leave = screen.getByLabelText(/^Se van/);
            expect(leave).toHaveAccessibleDescription(
                /La salida tiene que ser después de la entrada\./
            );
            expect(leave).toHaveFocus();
            expect(leave).toHaveValue(to);
        }
        setDate(/^Entran/, '2026-01-04');
        await user.click(button('Guardar'));
        expect(screen.getByLabelText(/^Entran/)).toHaveAccessibleDescription(
            /La entrada no puede ser antes de hoy\./
        );
        setDate(/^Se van/, '');
        await user.click(button('Guardar'));
        expect(screen.getByLabelText(/^Se van/)).toHaveAccessibleDescription(/Elegí una fecha\./);
        expect(checkbox('Loft')).toBeChecked();
        expect(screen.getByLabelText(/^Nota/)).toHaveValue('Familia Paz');
        expect(changes).toEqual([]);
    });

    it('says which units were taken and when, a line for each, and keeps what was entered', async () => {
        const user = await renderCalendar({
            stays: [
                { unitId: coral(1), from: '2026-01-10', to: '2026-01-12' },
                { unitId: coral(2), from: '2026-01-10', to: '2026-01-11', source: AIRBNB },
                { unitId: coral(2), from: '2026-01-13', to: '2026-01-20' }
            ]
        });
        await openForm({ user });
        for (const name of ['Coral 1', 'Coral 2', 'Loft']) await user.click(checkbox(name));
        setDate(/^Se van/, '2026-01-15');
        await user.click(button('Guardar'));
        const lines = await waitFor(() => {
            const found = within(dialog('Marcar ocupada')).getByRole('alert');
            return [...found.querySelectorAll('p')].map((line) => line.textContent);
        });
        expect(lines).toEqual([
            'Coral 1 ya está ocupada del 10 al 12.',
            'Coral 2 ya está ocupada del 10 al 11 y del 13 al 15.'
        ]);
        expect(checkbox('Loft')).toBeChecked();
        expect(screen.getByLabelText(/^Se van/)).toHaveValue('2026-01-15');
        // Somebody took them after the month was read: it is read again.
        await waitFor(() => expect(monthReads).toBe(2));
        // The user takes one out, and the rest goes through.
        await user.click(checkbox('Coral 1'));
        await user.click(checkbox('Coral 2'));
        await user.click(button('Guardar'));
        await waitFor(() => expect(screen.queryByRole('dialog')).not.toBeInTheDocument());
        expect(changes.at(-1)?.unitIds).toEqual([LOFT]);
    });

    it('names the month of the taken dates when the stay goes over more than one', async () => {
        const user = await renderCalendar({
            stays: [{ unitId: LOFT, from: '2026-01-31', to: '2026-02-02' }]
        });
        await openForm({ user });
        await user.click(checkbox('Loft'));
        setDate(/^Se van/, '2026-02-10');
        await user.click(button('Guardar'));
        expect(
            await screen.findByText('Loft ya está ocupada del 31 de enero al 2 de febrero.')
        ).toBeInTheDocument();
    });

    it.each([
        ['no answer', async () => Promise.reject(new TypeError('Failed to fetch'))],
        ['a server error', async () => refuse(503, { code: 'INTERNAL_ERROR' })]
    ])('with %s it asks only once, keeps the form and reads the month again', async (_, answer) => {
        const user = await renderCalendar();
        await openForm({ user });
        await user.click(checkbox('Loft'));
        onChange = answer;
        await user.click(button('Guardar'));
        expect(
            await screen.findByText(/No pudimos confirmar si se guardó\. Mirá el calendario/)
        ).toBeInTheDocument();
        await waitFor(() => expect(monthReads).toBe(2));
        expect(changes).toHaveLength(1);
        expect(checkbox('Loft')).toBeChecked();
        // Closing goes back to the day, over the month just read.
        await user.click(button('Cancelar'));
        expect(dialog('10 de enero')).toHaveTextContent('0 ocupadas, 12 libres');
        expect(button('Marcar ocupada')).toHaveFocus();
    });

    it('sends nothing twice and does not close while it saves', async () => {
        const user = await renderCalendar();
        await openForm({ user });
        await user.click(checkbox('Loft'));
        let answer: (response: Response) => void = () => {};
        onChange = () => new Promise((resolve) => (answer = resolve));
        await user.click(button('Guardar'));
        expect(button('Guardar')).toHaveAttribute('aria-disabled', 'true');
        expect(button('Cancelar')).toBeDisabled();
        await user.click(button('Guardar'));
        await user.keyboard('{Escape}');
        fireEvent.submit(screen.getByLabelText(/^Entran/));
        expect(dialog('Marcar ocupada')).toBeInTheDocument();
        expect(changes).toHaveLength(1);
        answer(Response.json({ success: true, data: { occupancy: [] } }));
        await waitFor(() => expect(screen.queryByRole('dialog')).not.toBeInTheDocument());
    });

    it('tells which units are in repair or not published, which can be marked too', async () => {
        const [corals, loft] = TWELVE;
        if (!corals || !loft) throw new Error('fixture');
        const [unit] = loft.units;
        if (!unit) throw new Error('fixture');
        groups = [
            { ...corals, units: corals.units.map((one) => ({ ...one, status: 'DRAFT' as const })) },
            { ...loft, units: [{ ...unit, outOfService: true }] }
        ];
        const user = await renderCalendar();
        await openForm({ user });
        expect(checkbox(/Loft\s*En arreglo\./)).toBeEnabled();
        expect(checkbox(/Coral 1\s*Sin publicar\./)).toBeEnabled();
    });
});

describe('an occupancy', () => {
    it('frees only the nights of that bar, of that unit', async () => {
        const user = await renderCalendar({
            stays: [
                { unitId: LOFT, from: '2026-01-10', to: '2026-01-12', note: 'Paz' },
                { unitId: LOFT, from: '2026-01-12', to: '2026-01-14', note: 'Ríos' },
                { unitId: coral(1), from: '2026-01-10', to: '2026-01-14' }
            ]
        });
        await user.click(button(/^Loft.*12 de enero, se van el 14 de enero/));
        expect(dialog('Loft')).toHaveTextContent('Ríos');
        await user.click(button('Quitar, quedó libre'));
        await screen.findByText('Listo. Loft quedó libre del 12 de enero al 14 de enero.');
        expect(changes).toEqual([
            { unitIds: [LOFT], from: '2026-01-12', to: '2026-01-14', action: 'free' }
        ]);
        expect(await screen.findByRole('button', { name: /^Loft.*se van el 12/ })).toBeVisible();
        expect(button(/^11 de enero, 2 ocupadas/)).toBeInTheDocument();
        expect(button(/^12 de enero, 1 ocupada/)).toBeInTheDocument();
    });

    it('does not say that it is free when another calendar holds the nights', async () => {
        const stay = { unitId: LOFT, from: '2026-01-10', to: '2026-01-12' };
        const user = await renderCalendar({ stays: [stay, { ...stay, source: AIRBNB }] });
        await user.click(button(/^Loft, Cargada por vos/));
        await user.click(button('Quitar, quedó libre'));
        expect(
            await screen.findByText(/Loft todavía tiene fechas tomadas por Airbnb\./)
        ).toBeInTheDocument();
        expect(screen.queryByText(/Loft quedó libre/)).not.toBeInTheDocument();
    });

    it('keeps the dialog when it could not be removed, and reads the month again', async () => {
        const user = await renderCalendar({
            stays: [{ unitId: LOFT, from: '2026-01-10', to: '2026-01-12' }]
        });
        await user.click(button(/^Loft/));
        onChange = async () => Promise.reject(new TypeError('Failed to fetch'));
        await user.click(button('Quitar, quedó libre'));
        expect(await screen.findByText(/No pudimos confirmar si se quitó/)).toBeInTheDocument();
        await waitFor(() => expect(monthReads).toBe(2));
        expect(changes).toHaveLength(1);
        // The bar that opened it was drawn again: the focus goes to its first day.
        await user.keyboard('{Escape}');
        await waitFor(() => expect(button(/^10 de enero/)).toHaveFocus());
    });

    it('frees a stay longer than a request may take in parts, without a gap', async () => {
        const user = await renderCalendar({
            stays: [{ unitId: LOFT, from: '2026-01-10', to: '2027-02-01' }]
        });
        const [bar] = screen.getAllByRole('button', { name: /^Loft/ });
        if (!bar) throw new Error('no bar');
        await user.click(bar);
        await user.click(button('Quitar, quedó libre'));
        await screen.findByText(/^Listo\. Loft quedó libre/);
        expect(changes.map(({ from, to }) => [from, to])).toEqual([
            ['2026-01-10', '2027-01-11'],
            ['2027-01-11', '2027-02-01']
        ]);
        expect(nights).toEqual([]);
    });

    it.each([
        [AIRBNB, 'Para cambiarla, entrá a Airbnb. Acá se actualiza sola.'],
        [OTHER, 'Para cambiarla, entrá al calendario de donde vino. Acá se actualiza sola.']
    ])('from %s is only for reading, and says where to change it', async (source, help) => {
        const user = await renderCalendar({
            stays: [{ unitId: LOFT, from: '2026-01-10', to: '2026-01-12', source }]
        });
        await user.click(button(/^Loft/));
        const stay = dialog('Loft');
        expect(stay).toHaveTextContent(help);
        expect(within(stay).getAllByRole('button')).toHaveLength(1);
        expect(within(stay).queryByRole('textbox')).not.toBeInTheDocument();
    });
});

describe('a dorm', () => {
    it('is full or has room, and never says how many beds', async () => {
        groups = DORMS;
        const user = await renderCalendar({
            family: 'HOTEL',
            unitNoun: 'ROOM',
            stays: [{ unitId: DORM, from: '2026-01-10', to: '2026-01-11' }]
        });
        await user.click(button('10 de enero, Dormis completos: 1, Dormis con lugar: 1'));
        const day = dialog('10 de enero');
        expect(day).toHaveTextContent('Dormi 1 · Completo');
        expect(day).toHaveTextContent('Dormi 2 · Con lugar');
        expect(day).not.toHaveTextContent(/ocupad|libre/);
        await user.click(button('Marcar otro completo'));
        const form = dialog('Marcar completo');
        expect(form).toHaveTextContent('Marcalo completo cuando no quede ninguna cama.');
        expect(within(form).queryByRole('spinbutton')).not.toBeInTheDocument();
        await user.click(checkbox('Elegir todas'));
        await user.click(button('Guardar'));
        expect(
            await screen.findByText('Dormi 1 ya está completo del 10 al 11.')
        ).toBeInTheDocument();
        await user.click(checkbox(/^Dormi 1/));
        await user.click(button('Guardar'));
        // The same day is now painted as full.
        const full = await screen.findByRole('button', {
            name: '10 de enero, Dormis completos: 2, Dormis con lugar: 0, Completo'
        });
        expect(full).toHaveAttribute('data-full', 'true');
        await user.click(button(/^Dormi 1/));
        expect(dialog('Dormi 1')).toHaveTextContent('Completo · Cargada por vos');
        await user.click(button('Quitar, hay lugar'));
        expect(await screen.findByText(/^Listo\. Dormi 1 tiene lugar/)).toBeInTheDocument();
    });

    it('is counted apart from the rooms', async () => {
        groups = [...DORMS, group(4, 'Suite', 1)];
        await renderCalendar({
            family: 'HOTEL',
            unitNoun: 'ROOM',
            stays: [{ unitId: DORM, from: '2026-01-10', to: '2026-01-11' }]
        });
        expect(
            button('10 de enero, 0 ocupadas, 1 libre, Dormis completos: 1, Dormis con lugar: 1')
        ).toBeInTheDocument();
    });
});

describe('with the keyboard only', () => {
    it('opens, saves, announces the result and goes back to the day', async () => {
        const user = await renderCalendar();
        button(/^5 de enero/).focus();
        await user.keyboard('{ArrowRight}{Enter}');
        await waitFor(() => expect(dialog('6 de enero')).toHaveFocus());
        await user.tab();
        await user.tab();
        expect(button('Marcar ocupada')).toHaveFocus();
        await user.keyboard('{Enter}');
        await waitFor(() => expect(dialog('Marcar ocupada')).toHaveFocus());
        await user.tab();
        await user.tab();
        expect(checkbox('Elegir todas')).toHaveFocus();
        await user.keyboard(' ');
        // Backwards from the first stop of the dialog to the last one, which is the button.
        await user.tab({ shift: true });
        await user.tab({ shift: true });
        expect(button('Guardar')).toHaveFocus();
        await user.keyboard('{Enter}');
        const said = await screen.findByText(
            'Listo. Fechas marcadas: del 6 de enero al 7 de enero.'
        );
        expect(said.closest('[aria-live="polite"]')).not.toBeNull();
        await waitFor(() => expect(button(/^6 de enero, 12 ocupadas/)).toHaveFocus());
        expect(changes).toHaveLength(1);
    });

    it('goes back one dialog at a time, each to what opened it', async () => {
        const user = await renderCalendar({
            stays: [{ unitId: LOFT, from: '2026-01-10', to: '2026-01-12' }]
        });
        const day = button(/^10 de enero/);
        day.focus();
        await user.keyboard('{Enter}');
        const stay = within(dialog('10 de enero')).getByRole('button', { name: /^Loft/ });
        stay.focus();
        await user.keyboard('{Enter}');
        expect(dialog('Loft')).toBeInTheDocument();
        await user.keyboard('{Escape}');
        expect(screen.queryByRole('dialog', { name: 'Loft' })).not.toBeInTheDocument();
        expect(stay).toHaveFocus();
        await user.keyboard('{Escape}');
        expect(screen.queryByRole('dialog')).not.toBeInTheDocument();
        expect(day).toHaveFocus();
    });

    it('does not take the focus from where the owner moved it meanwhile', async () => {
        const user = await renderCalendar({
            stays: [{ unitId: LOFT, from: '2026-01-10', to: '2026-01-12' }]
        });
        await user.click(button(/^Loft/));
        let release: () => void = () => {};
        holdMonth = new Promise((resolve) => {
            release = resolve;
        });
        await user.click(button('Quitar, quedó libre'));
        await waitFor(() => expect(screen.queryByRole('dialog')).not.toBeInTheDocument());
        // Meanwhile the focus waits on the month, not lost at the top of the page.
        expect(screen.queryByRole('grid')).not.toBeInTheDocument();
        expect(screen.getByRole('group', { name: 'Calendario de tus cabañas' })).toHaveFocus();
        const next = button('Mes siguiente');
        next.focus();
        release();
        await screen.findByRole('grid');
        expect(next).toHaveFocus();
    });
});

it.each([
    [
        'en',
        'January 10',
        'Mark as taken',
        /^Check-in/,
        'Save',
        'Loft is already taken from January 10 to January 11.'
    ],
    [
        'pt',
        '10 de janeiro',
        'Marcar como ocupada',
        /^Entram/,
        'Salvar',
        'Loft já está ocupada de 10 a 11.'
    ]
] as const)('speaks %s', async (locale, date, mark, arrive, save, taken) => {
    const user = await renderCalendar({ locale });
    await user.click(button(new RegExp(`^${date}`)));
    await user.click(button(mark));
    expect(screen.getByLabelText(arrive)).toBeInTheDocument();
    await user.click(checkbox('Loft'));
    nights = nightsOf([{ unitId: LOFT, from: '2026-01-10', to: '2026-01-11' }]);
    await user.click(button(save));
    expect(await screen.findByText(taken)).toBeInTheDocument();
});
