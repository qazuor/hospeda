/**
 * @file unit-calendar-dialogs.test.tsx
 * @description The dialogs of the calendar of a complex or hotel (HOS-55, U8.2), opened from the
 * calendar itself.
 */

import { OccupancySourceEnum } from '@repo/schemas';
import { fireEvent, screen, waitFor, within } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { coral, group, LOFT, nightsOf, TWELVE, tenth } from './unit-calendar-fixtures';
import {
    button,
    checkbox,
    dialog,
    openForm,
    refuse,
    renderCalendar,
    server,
    setDate,
    startServer,
    stopServer
} from './unit-calendar-server';

const { AIRBNB } = OccupancySourceEnum;
const DORMS = [{ ...group(3, 'Dormi', 2), saleMode: 'BED' as const }];
const DORM = '00000000-0000-4000-8000-000000000301';

beforeEach(startServer);
afterEach(stopServer);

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
        expect(server.changes).toEqual([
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
        await waitFor(() => expect(server.changes).toHaveLength(1));
        expect(server.changes[0]?.unitIds).toHaveLength(11);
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
        expect(server.changes).toEqual([]);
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
        await waitFor(() => expect(server.monthReads).toBe(2));
        // The user takes one out, and the rest goes through.
        await user.click(checkbox('Coral 1'));
        await user.click(checkbox('Coral 2'));
        await user.click(button('Guardar'));
        await waitFor(() => expect(screen.queryByRole('dialog')).not.toBeInTheDocument());
        expect(server.changes.at(-1)?.unitIds).toEqual([LOFT]);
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
        server.onChange = answer;
        await user.click(button('Guardar'));
        expect(
            await screen.findByText(/No pudimos confirmar si se guardó\. Mirá el calendario/)
        ).toBeInTheDocument();
        await waitFor(() => expect(server.monthReads).toBe(2));
        expect(server.changes).toHaveLength(1);
        expect(checkbox('Loft')).toBeChecked();
        // Closing goes back to the day, over the month just read.
        await user.click(button('Cancelar'));
        expect(dialog('10 de enero')).toHaveTextContent('0 ocupadas, 12 libres');
        expect(button('Marcar ocupada')).toHaveFocus();
    });

    it('says next to the field what the API refuses, and takes the owner to it', async () => {
        const user = await renderCalendar();
        await openForm({ user });
        await user.click(checkbox('Loft'));
        server.onChange = async () =>
            refuse(400, {
                code: 'VALIDATION_ERROR',
                details: [{ field: 'to', messageKey: 'x', userFriendlyMessage: 'Too long' }]
            });
        await user.click(button('Guardar'));
        const leave = screen.getByLabelText(/^Se van/);
        await waitFor(() => expect(leave).toBeInvalid());
        expect(leave).toHaveAccessibleDescription(/Too long/);
        expect(leave).toHaveFocus();
        expect(screen.getByText('Revisá los datos marcados.')).toBeInTheDocument();
        expect(checkbox('Loft')).toBeChecked();
    });

    it('sends nothing twice and does not close while it saves', async () => {
        const user = await renderCalendar();
        await openForm({ user });
        await user.click(checkbox('Loft'));
        let answer: (response: Response) => void = () => {};
        server.onChange = () => new Promise((resolve) => (answer = resolve));
        await user.click(button('Guardar'));
        expect(button('Guardar')).toHaveAttribute('aria-disabled', 'true');
        expect(button('Cancelar')).toBeDisabled();
        await user.click(button('Guardar'));
        await user.keyboard('{Escape}');
        fireEvent.submit(screen.getByLabelText(/^Entran/));
        expect(dialog('Marcar ocupada')).toBeInTheDocument();
        expect(server.changes).toHaveLength(1);
        answer(Response.json({ success: true, data: { occupancy: [] } }));
        await waitFor(() => expect(screen.queryByRole('dialog')).not.toBeInTheDocument());
    });

    it('tells which units are in repair or not published, which can be marked too', async () => {
        const [corals, loft] = TWELVE;
        if (!corals || !loft) throw new Error('fixture');
        const [unit] = loft.units;
        if (!unit) throw new Error('fixture');
        server.groups = [
            { ...corals, units: corals.units.map((one) => ({ ...one, status: 'DRAFT' as const })) },
            { ...loft, units: [{ ...unit, outOfService: true }] }
        ];
        const user = await renderCalendar();
        await openForm({ user });
        expect(checkbox(/Loft\s*En arreglo\./)).toBeEnabled();
        expect(checkbox(/Coral 1\s*Sin publicar\./)).toBeEnabled();
    });
});

describe('a dorm', () => {
    it('is full or has room, and never says how many beds', async () => {
        server.groups = DORMS;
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
        server.groups = [...DORMS, group(4, 'Suite', 1)];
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
        expect(server.changes).toHaveLength(1);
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
        server.holdMonth = new Promise((resolve) => {
            release = resolve;
        });
        await user.click(button('Quitar, quedó libre'));
        await waitFor(() => expect(screen.queryByRole('dialog')).not.toBeInTheDocument());
        // Meanwhile the focus waits on the month, not lost at the top of the page.
        expect(screen.queryByRole('grid')).not.toBeInTheDocument();
        await waitFor(() =>
            expect(screen.getByRole('group', { name: 'Calendario de tus cabañas' })).toHaveFocus()
        );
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
    server.nights = nightsOf([{ unitId: LOFT, from: '2026-01-10', to: '2026-01-11' }]);
    await user.click(button(save));
    expect(await screen.findByText(taken)).toBeInTheDocument();
});
