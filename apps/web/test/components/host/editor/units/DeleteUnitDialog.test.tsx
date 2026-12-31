/**
 * @file DeleteUnitDialog.test.tsx
 * @description Deleting a unit from the page of its group (HOS-55): the dates it has taken are
 * shown before, and shown again when they change.
 */

import { fireEvent, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import {
    CALENDARS,
    calendars,
    fail,
    LIST,
    LISTING,
    listed,
    offline,
    ok,
    remove,
    removeGroup,
    renderRows,
    startApi,
    taken,
    unit
} from './unit-rows-fixture';

const { addToast, hardNavigate, queueToastForNextPage } = vi.hoisted(() => ({
    addToast: vi.fn(),
    hardNavigate: vi.fn(),
    queueToastForNextPage: vi.fn()
}));
vi.mock('@/lib/hard-navigate', () => ({ hardNavigate }));
vi.mock('@/store/toast-store', () => ({ addToast, queueToastForNextPage }));

const YEAR = new Date().getFullYear();
const FIRST = 'a'.repeat(64);
const SECOND = 'b'.repeat(64);
const DELETED = ok({ deleted: true });

let api: ReturnType<typeof startApi>;
beforeEach(() => {
    api = startApi();
    api.answers[LIST] = listed([unit(1), unit(2)]);
});
afterEach(() => {
    vi.unstubAllGlobals();
    vi.clearAllMocks();
});

const dialog = () => screen.getByRole('alertdialog', { name: '¿Borrar Coral 1?' });
const inDialog = (name: string) => within(dialog()).getByRole('button', { name });
async function ask(): Promise<void> {
    await userEvent.click(screen.getByRole('button', { name: 'Borrar Coral 1' }));
    // The dialog takes the focus some frames later: what comes next must not be mistaken for it.
    await waitFor(() => expect(inDialog('Cancelar')).toHaveFocus());
}

it('asks first, deletes without a token and gives the focus to the next row', async () => {
    api.answers[remove(11)] = DELETED;
    renderRows([unit(1), unit(2)]);
    await ask();
    expect(api.sent(remove(11))).toHaveLength(0);
    await userEvent.click(inDialog('Borrar'));

    await waitFor(() => expect(screen.queryByRole('alertdialog')).toBeNull());
    expect(addToast).toHaveBeenCalledWith({
        type: 'success',
        message: 'Listo. Borramos Coral 1.'
    });
    expect(screen.queryByRole('listitem', { name: 'Coral 1' })).toBeNull();
    expect(screen.getByRole('listitem', { name: 'Coral 2' })).toHaveFocus();
});

it('shows the taken dates, and asks again with the new proof when they change', async () => {
    api.answers[CALENDARS] = calendars({ provider: 'AIRBNB' });
    api.answers[remove(11)] = taken({
        token: FIRST,
        stays: [
            [`${YEAR}-01-10`, `${YEAR}-01-14`],
            [`${YEAR + 1}-02-02`, `${YEAR + 1}-02-05`]
        ]
    });
    api.answers[remove(11, FIRST)] = taken({
        token: SECOND,
        stays: [[`${YEAR}-03-01`, `${YEAR}-03-04`]]
    });
    api.answers[remove(11, SECOND)] = DELETED;
    renderRows([unit(1), unit(2)]);
    await screen.findByText('Conectada con Airbnb');
    await ask();
    await userEvent.click(inDialog('Borrar'));

    expect(await within(dialog()).findByText('Coral 1 tiene fechas ocupadas:')).toBeInTheDocument();
    expect(
        within(dialog())
            .getAllByRole('listitem')
            .map((item) => item.textContent)
    ).toEqual([
        'del 10 de enero al 14 de enero',
        `del 2 de febrero de ${YEAR + 1} al 5 de febrero de ${YEAR + 1}`
    ]);
    expect(dialog()).toHaveTextContent(
        'Si la borrás, se desconecta de Airbnb. No cancelamos las reservas que tengas ahí.'
    );
    await waitFor(() => expect(inDialog('Cancelar')).toHaveFocus());
    expect(api.sent(remove(11, FIRST))).toHaveLength(0);

    await userEvent.click(inDialog('Borrar igual'));
    expect(
        await within(dialog()).findByText(
            'Las fechas ocupadas cambiaron. Revisalas antes de borrar.'
        )
    ).toBeInTheDocument();
    expect(within(dialog()).getByRole('listitem')).toHaveTextContent(
        'del 1 de marzo al 4 de marzo'
    );
    expect(api.sent(remove(11, SECOND))).toHaveLength(0);

    await userEvent.click(inDialog('Borrar igual'));
    await waitFor(() => expect(screen.queryByRole('alertdialog')).toBeNull());
    expect(api.sent(remove(11, SECOND))).toHaveLength(1);
});

it('names no portal the unit is not connected with, and tells how many dates there are', async () => {
    api.answers[CALENDARS] = calendars(
        { provider: 'AIRBNB', connected: false },
        { provider: 'GOOGLE_CALENDAR', choose: true }
    );
    api.answers[remove(11)] = taken({
        token: FIRST,
        stays: Array.from({ length: 20 }, (_, day) => [
            `${YEAR}-01-${String(day + 1).padStart(2, '0')}`,
            `${YEAR}-01-${String(day + 2).padStart(2, '0')}`
        ]),
        total: 34
    });
    renderRows([unit(1), unit(2)]);
    await screen.findByText(/falta elegir/);
    await ask();
    await userEvent.click(inDialog('Borrar'));
    await within(dialog()).findByText('Son 34 en total. Acá ves las primeras 20.');
    expect(dialog()).toHaveTextContent('No cancelamos las reservas de esas fechas.');
    expect(dialog()).not.toHaveTextContent(/Airbnb|Google/);
});

it('warns that the last one takes the group with it, and goes back to the list', async () => {
    api.answers[LIST] = listed([unit(1)]);
    api.answers[removeGroup(11)] = DELETED;
    renderRows([unit(1)]);
    await ask();
    expect(dialog()).toHaveTextContent('Si la borrás, se borra también el grupo');
    await userEvent.click(inDialog('Borrar'));
    await waitFor(() =>
        expect(hardNavigate).toHaveBeenCalledWith({
            href: `/es/mi-cuenta/propiedades/${LISTING}/editar/unidades/`,
            replace: true
        })
    );
    expect(queueToastForNextPage).toHaveBeenCalledWith({
        type: 'success',
        message: 'Listo. Borramos Coral 1 y su grupo.'
    });
});

it('does not delete the group while its photos are going up', async () => {
    renderRows([unit(1)], { isPhotoBusy: true });
    await ask();
    expect(inDialog('Borrar')).toBeDisabled();
    expect(dialog()).toHaveTextContent('Esperá a que termine para borrar el grupo.');
});

it('offers to take the listing down when it is the last one shown', async () => {
    api.answers[remove(11)] = fail(409, 'LAST_OPERATIVE_UNIT');
    renderRows([unit(1), unit(2, { status: 'DRAFT' })]);
    await ask();
    await userEvent.click(inDialog('Borrar'));
    expect(
        await screen.findByRole('alertdialog', { name: '¿Despublicar la ficha?' })
    ).toHaveTextContent('Primero despublicá la ficha y después borrala.');
    expect(screen.getAllByRole('alertdialog')).toHaveLength(1);
});

it('reads the units after a lost answer: gone is deleted', async () => {
    api.answers[remove(11)] = () => {
        api.answers[LIST] = listed([unit(2)]);
        return offline();
    };
    renderRows([unit(1), unit(2)]);
    await ask();
    await userEvent.click(inDialog('Borrar'));
    await waitFor(() => expect(screen.queryByRole('alertdialog')).toBeNull());
    expect(api.sent(remove(11))).toHaveLength(1);
    expect(screen.queryByRole('listitem', { name: 'Coral 1' })).toBeNull();
});

it('says that nobody knows when the units cannot be read either', async () => {
    api.answers[remove(11)] = () => {
        api.answers[LIST] = offline;
        return offline();
    };
    renderRows([unit(1), unit(2)]);
    await ask();
    await userEvent.click(inDialog('Borrar'));
    expect(await within(dialog()).findByRole('alert')).toHaveTextContent(
        'No pudimos confirmar si se borró. Probá de nuevo.'
    );
    expect(api.sent(remove(11))).toHaveLength(1);
});

const LAST = 'Es la última de este grupo. Si la borrás, se borra también el grupo';
const refusedAsLast = fail(409, 'ALREADY_EXISTS', undefined, 'LAST_UNIT_OF_GROUP');
const DATES = { token: FIRST, stays: [[`${YEAR}-01-10`, `${YEAR}-01-14`]] } as const;

it('deletes nothing when another tab left it as the last one, until that is said', async () => {
    api.answers[removeGroup(11)] = DELETED;
    renderRows([unit(1), unit(2)]);
    await ask();
    expect(dialog()).toHaveTextContent('Las demás no cambian.');
    api.answers[LIST] = listed([unit(1)]);
    await userEvent.click(inDialog('Borrar'));

    await waitFor(() => expect(dialog()).toHaveTextContent(LAST));
    expect(dialog()).not.toHaveTextContent('Las demás no cambian.');
    await waitFor(() => expect(inDialog('Cancelar')).toHaveFocus());
    expect(api.sent(remove(11))).toHaveLength(0);
    expect(api.sent(removeGroup(11))).toHaveLength(0);

    await userEvent.click(inDialog('Borrar'));
    await waitFor(() => expect(hardNavigate).toHaveBeenCalledTimes(1));
    expect(api.sent(removeGroup(11))).toHaveLength(1);
});

it('warns about the group also after the dates were shown', async () => {
    api.answers[remove(11)] = taken(DATES);
    api.answers[removeGroup(11, FIRST)] = DELETED;
    renderRows([unit(1), unit(2)]);
    await ask();
    await userEvent.click(inDialog('Borrar'));
    await within(dialog()).findByText('Coral 1 tiene fechas ocupadas:');
    api.answers[LIST] = listed([unit(1)]);
    await userEvent.click(inDialog('Borrar igual'));

    await waitFor(() => expect(dialog()).toHaveTextContent(LAST));
    expect(dialog()).toHaveTextContent('del 10 de enero al 14 de enero');
    await waitFor(() => expect(inDialog('Cancelar')).toHaveFocus());
    expect(api.sent(remove(11, FIRST))).toHaveLength(0);
    expect(api.sent(removeGroup(11, FIRST))).toHaveLength(0);

    await userEvent.click(inDialog('Borrar igual'));
    await waitFor(() => expect(hardNavigate).toHaveBeenCalledTimes(1));
});

it.each([
    ['without dates', undefined],
    ['with its dates shown', FIRST]
])('asks again when the server says that it is the last one, %s', async (_, token) => {
    api.answers[remove(11)] = token ? taken(DATES) : refusedAsLast;
    api.answers[remove(11, FIRST)] = refusedAsLast;
    api.answers[removeGroup(11, token)] = DELETED;
    renderRows([unit(1), unit(2)]);
    await ask();
    await userEvent.click(inDialog('Borrar'));
    if (token) {
        await within(dialog()).findByText('Coral 1 tiene fechas ocupadas:');
        await userEvent.click(inDialog('Borrar igual'));
    }

    await waitFor(() => expect(dialog()).toHaveTextContent(LAST));
    expect(api.sent(remove(11, token))).toHaveLength(1);
    expect(api.sent(removeGroup(11, token))).toHaveLength(0);
    expect(within(dialog()).queryByRole('alert')).toBeNull();

    await userEvent.click(inDialog(token ? 'Borrar igual' : 'Borrar'));
    await waitFor(() => expect(api.sent(removeGroup(11, token))).toHaveLength(1));
});

it('waits for the photos when it turns out to be the last one', async () => {
    renderRows([unit(1), unit(2)], { isPhotoBusy: true });
    await ask();
    expect(inDialog('Borrar')).toBeEnabled();
    api.answers[LIST] = listed([unit(1)]);
    await userEvent.click(inDialog('Borrar'));
    await waitFor(() => expect(inDialog('Borrar')).toBeDisabled());
    expect(dialog()).toHaveTextContent('Esperá a que termine para borrar el grupo.');
});

it('deletes nothing when the units cannot be read before', async () => {
    api.answers[LIST] = offline;
    api.answers[remove(11)] = DELETED;
    renderRows([unit(1), unit(2)]);
    await ask();
    await userEvent.click(inDialog('Borrar'));
    expect(await within(dialog()).findByRole('alert')).toHaveTextContent(
        'No pudimos revisar el grupo, así que no borramos nada. Probá de nuevo.'
    );
    expect(api.sent(remove(11))).toHaveLength(0);
});

it('does not take the second tap of a double one as the answer to the dates', async () => {
    api.answers[remove(11)] = taken(DATES);
    api.answers[remove(11, FIRST)] = DELETED;
    renderRows([unit(1), unit(2)]);
    await ask();
    const confirm = inDialog('Borrar');
    fireEvent.click(confirm, { detail: 1 });
    await within(dialog()).findByText('Coral 1 tiene fechas ocupadas:');
    fireEvent.click(confirm, { detail: 2 });
    await waitFor(() => expect(inDialog('Cancelar')).toHaveFocus());
    expect(api.sent(remove(11, FIRST))).toHaveLength(0);
    expect(dialog()).toBeInTheDocument();
});

it('names a portal whose last sync failed, and the ones there are now', async () => {
    api.answers[CALENDARS] = calendars({ provider: 'AIRBNB' });
    renderRows([unit(1), unit(2)]);
    await screen.findByText('Conectada con Airbnb');
    api.answers[CALENDARS] = calendars({ provider: 'BOOKING', status: 'ERROR' });
    await ask();
    await waitFor(() => expect(dialog()).toHaveTextContent('se desconecta de Booking.com.'));
    expect(dialog()).not.toHaveTextContent('Airbnb');
});
