/**
 * @file unit-occupancy-dialog.test.tsx
 * @description One occupancy of the calendar of a complex or hotel and how it is removed (HOS-55,
 * U8.2), opened from the calendar itself.
 */

import { OccupancySourceEnum } from '@repo/schemas';
import { act, screen, waitFor, within } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { coral, LOFT, nightsOf } from './unit-calendar-fixtures';
import {
    applyChange,
    button,
    dialog,
    refuse,
    renderCalendar,
    server,
    startServer,
    stopServer
} from './unit-calendar-server';

const { AIRBNB, OTHER } = OccupancySourceEnum;

beforeEach(startServer);
afterEach(stopServer);

describe('an occupancy', () => {
    it('frees only the server.nights of that bar, of that unit', async () => {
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
        expect(server.changes).toEqual([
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
        server.onChange = async () => Promise.reject(new TypeError('Failed to fetch'));
        await user.click(button('Quitar, quedó libre'));
        expect(await screen.findByText(/No pudimos confirmar si se quitó/)).toBeInTheDocument();
        // The dates of the stay, and the month.
        await waitFor(() => expect(server.monthReads).toBe(3));
        expect(server.changes).toHaveLength(1);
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
        expect(server.changes.map(({ from, to }) => [from, to])).toEqual([
            ['2026-01-10', '2027-01-11'],
            ['2027-01-11', '2027-02-01']
        ]);
        expect(server.nights).toEqual([]);
    });

    it('says that a part is free when a long stay fails half way, and goes on from there', async () => {
        const user = await renderCalendar({
            stays: [{ unitId: LOFT, from: '2026-01-10', to: '2027-02-01' }]
        });
        const [bar] = screen.getAllByRole('button', { name: /^Loft/ });
        if (!bar) throw new Error('no bar');
        // A stay that ends in another year says the year.
        expect(bar).toHaveAccessibleName(
            'Loft, Cargada por vos. Entran el 10 de enero de 2026, se van el 1 de febrero de 2027.'
        );
        await user.click(bar);
        server.onChange = async () => {
            const body = server.changes.at(-1);
            if (!body) throw new Error('no body');
            return server.changes.length === 1
                ? applyChange(body)
                : refuse(503, { code: 'INTERNAL_ERROR' });
        };
        await user.click(button('Quitar, quedó libre'));
        expect(
            await screen.findByText(/^Quitamos las fechas hasta el 11 de enero de 2027, pero/)
        ).toBeInTheDocument();
        await waitFor(() => expect(server.monthReads).toBeGreaterThan(1));
        await screen.findByRole('grid', { hidden: true });
        expect(dialog('Loft')).toHaveTextContent('11 de enero de 2027');
        expect(dialog('Loft')).not.toHaveTextContent('10 de enero de 2026');
        server.onChange = null;
        await user.click(button('Quitar, quedó libre'));
        await waitFor(() => expect(server.nights).toEqual([]));
        expect(server.changes.at(-1)).toMatchObject({ from: '2027-01-11', to: '2027-02-01' });
    });

    it('frees from its first night a stay that began before the month', async () => {
        const user = await renderCalendar({
            stays: [{ unitId: LOFT, from: '2025-12-28', to: '2026-01-03' }]
        });
        await user.click(button(/^Loft/));
        await user.click(button('Quitar, quedó libre'));
        await screen.findByText(
            'Listo. Loft quedó libre del 28 de diciembre de 2025 al 3 de enero de 2026.'
        );
        expect(server.changes).toEqual([
            { unitIds: [LOFT], from: '2025-12-28', to: '2026-01-03', action: 'free' }
        ]);
    });

    it('finds out by reading again that a request without an answer did remove it', async () => {
        const user = await renderCalendar({
            stays: [{ unitId: LOFT, from: '2026-01-10', to: '2026-01-12' }]
        });
        await user.click(button(/^Loft/));
        server.onChange = async () => {
            server.nights = [];
            throw new TypeError('Failed to fetch');
        };
        await user.click(button('Quitar, quedó libre'));
        expect(await screen.findByText(/^Listo\. Loft quedó libre/)).toBeInTheDocument();
        expect(screen.queryByRole('dialog')).not.toBeInTheDocument();
        expect(server.changes).toHaveLength(1);
    });

    it('does not say that a long stay is free when only its first part was, without an answer', async () => {
        const user = await renderCalendar({
            stays: [{ unitId: LOFT, from: '2026-01-10', to: '2027-02-01' }]
        });
        const [bar] = screen.getAllByRole('button', { name: /^Loft/ });
        if (!bar) throw new Error('no bar');
        await user.click(bar);
        server.onChange = async () => {
            const body = server.changes.at(-1);
            if (body) applyChange(body);
            throw new TypeError('Failed to fetch');
        };
        await user.click(button('Quitar, quedó libre'));
        expect(
            await screen.findByText(/^Quitamos las fechas hasta el 11 de enero de 2027, pero/)
        ).toBeInTheDocument();
        await screen.findByRole('grid', { hidden: true });
        expect(screen.queryByText(/^Listo/)).not.toBeInTheDocument();
        expect(dialog('Loft')).toHaveTextContent('11 de enero de 2027');
    });

    it('names the other calendar when the answer that removed it was lost', async () => {
        const stay = { unitId: LOFT, from: '2026-01-10', to: '2026-01-12' };
        const user = await renderCalendar({ stays: [stay, { ...stay, source: AIRBNB }] });
        await user.click(button(/^Loft, Cargada por vos/));
        server.onChange = async () => {
            const body = server.changes.at(-1);
            if (body) applyChange(body);
            throw new TypeError('Failed to fetch');
        };
        await user.click(button('Quitar, quedó libre'));
        expect(
            await screen.findByText(/Loft todavía tiene fechas tomadas por Airbnb\./)
        ).toBeInTheDocument();
        expect(screen.queryByText(/Loft quedó libre/)).not.toBeInTheDocument();
    });

    it('looks at the whole stay when it is the answer of its second part that was lost', async () => {
        const user = await renderCalendar({
            stays: [
                { unitId: LOFT, from: '2026-01-10', to: '2027-02-01' },
                { unitId: LOFT, from: '2026-03-10', to: '2026-03-12', source: AIRBNB }
            ]
        });
        const [bar] = screen.getAllByRole('button', { name: /^Loft/ });
        if (!bar) throw new Error('no bar');
        await user.click(bar);
        server.onChange = async () => {
            const body = server.changes.at(-1);
            if (!body) throw new Error('no body');
            const answer = applyChange(body);
            if (server.changes.length === 1) return answer;
            throw new TypeError('Failed to fetch');
        };
        await user.click(button('Quitar, quedó libre'));
        expect(
            await screen.findByText(/Loft todavía tiene fechas tomadas por Airbnb\./)
        ).toBeInTheDocument();
        expect(server.changes).toHaveLength(2);
    });

    it('shows the dates as they are now after reading the calendar again', async () => {
        const user = await renderCalendar({
            stays: [{ unitId: LOFT, from: '2026-01-12', to: '2026-01-17' }]
        });
        await user.click(button(/^Loft/));
        server.onChange = async () => {
            server.nights = nightsOf([{ unitId: LOFT, from: '2026-01-12', to: '2026-01-14' }]);
            return refuse(503, { code: 'INTERNAL_ERROR' });
        };
        await user.click(button('Quitar, quedó libre'));
        await waitFor(() => expect(dialog('Loft')).toHaveTextContent('14 de enero de 2026'));
        expect(dialog('Loft')).not.toHaveTextContent('17 de enero de 2026');
    });

    it('asks once for two clicks before the screen catches up', async () => {
        const user = await renderCalendar({
            stays: [{ unitId: LOFT, from: '2026-01-10', to: '2026-01-12' }]
        });
        await user.click(button(/^Loft/));
        const remove = button('Quitar, quedó libre');
        act(() => {
            remove.click();
            remove.click();
        });
        await screen.findByText(/^Listo\. Loft quedó libre/);
        expect(server.changes).toHaveLength(1);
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
