/**
 * @file UnitRows.test.tsx
 * @description Naming, repairing, publishing, hiding and adding the units of a group (HOS-55).
 */

import { screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import {
    ADD,
    CALENDARS,
    calendars,
    changed,
    fail,
    id,
    LIST,
    listed,
    offline,
    ok,
    patch,
    READ_LISTING,
    renderRows,
    startApi,
    UNPUBLISH,
    unit,
    VISIBILITY
} from './unit-rows-fixture';

const { addToast, hardNavigate, queueToastForNextPage } = vi.hoisted(() => ({
    addToast: vi.fn(),
    hardNavigate: vi.fn(),
    queueToastForNextPage: vi.fn()
}));
vi.mock('@/lib/hard-navigate', () => ({ hardNavigate }));
vi.mock('@/store/toast-store', () => ({ addToast, queueToastForNextPage }));

let api: ReturnType<typeof startApi>;
beforeEach(() => {
    api = startApi();
});
afterEach(() => {
    vi.unstubAllGlobals();
    vi.clearAllMocks();
});

const button = (name: string) => screen.getByRole('button', { name });
const press = (name: string) => userEvent.click(button(name));
const nameOf = (name: string) => screen.getByRole('textbox', { name: `Cómo la llamás ${name}` });
const repairOf = (name: string) => screen.getByRole('switch', { name: `En arreglo ${name}` });
const row = (name: string) => screen.getByRole('listitem', { name });
const told = (message: string) =>
    waitFor(() =>
        expect(addToast).toHaveBeenCalledWith(expect.objectContaining({ type: 'success', message }))
    );
async function rename(name: string, next: string): Promise<void> {
    await userEvent.clear(nameOf(name));
    if (next) await userEvent.type(nameOf(name), next);
}

describe('the names', () => {
    it('saves the new one and keeps the focus on it', async () => {
        api.answers[patch(11)] = ok(unit(1, { name: 'La del río' }));
        renderRows([unit(1), unit(2)]);

        await rename('Coral 1', '  La del río ');
        await userEvent.keyboard('{Enter}');

        await told('Listo. Guardamos el nombre.');
        expect(api.sent(patch(11))).toEqual([{ name: 'La del río' }]);
        expect(nameOf('La del río')).toHaveFocus();
        expect(screen.queryByText('Guardar nombre')).toBeNull();
    });

    it('says on the row that another one has it, without losing what was typed', async () => {
        api.answers[patch(11)] = fail(409, 'UNIT_NAME_TAKEN', { name: 'coral 2' });
        renderRows([unit(1), unit(2)]);

        await rename('Coral 1', 'coral 2');
        await press('Guardar nombre de Coral 1');

        expect(
            await within(row('Coral 1')).findByText('Ya tenés otra con ese nombre en esta ficha.')
        ).toBeInTheDocument();
        expect(nameOf('Coral 1')).toHaveValue('coral 2');
        expect(nameOf('Coral 1')).toBeInvalid();
        expect(nameOf('Coral 1')).toHaveFocus();
        expect(addToast).not.toHaveBeenCalled();
    });

    it('does not send an empty one', async () => {
        renderRows([unit(1)]);
        await rename('Coral 1', '   ');
        await press('Guardar nombre de Coral 1');
        expect(screen.getByText('Escribí un nombre.')).toBeInTheDocument();
        expect(api.sent(patch(11))).toHaveLength(0);
    });

    it('goes back to the saved one', async () => {
        const onWorkChange = vi.fn();
        renderRows([unit(1)], { onWorkChange });
        await rename('Coral 1', 'Otra');
        expect(onWorkChange).toHaveBeenLastCalledWith(true);
        await press('Cancelar el nombre nuevo de Coral 1');
        expect(nameOf('Coral 1')).toHaveValue('Coral 1');
        expect(onWorkChange).toHaveBeenLastCalledWith(false);
    });

    it('finds out that a lost answer had saved it', async () => {
        api.answers[patch(11)] = offline;
        api.answers[LIST] = listed([unit(1, { name: 'Río' })]);
        renderRows([unit(1)]);
        await rename('Coral 1', 'Río');
        await press('Guardar nombre de Coral 1');
        await told('Listo. Guardamos el nombre.');
        expect(api.sent(patch(11))).toHaveLength(1);
    });
});

describe('the repair', () => {
    it('is applied at once', async () => {
        api.answers[patch(11)] = ok(unit(1, { outOfService: true }));
        renderRows([unit(1), unit(2)]);
        await userEvent.click(repairOf('Coral 1'));

        await told('Listo. Coral 1 no se muestra mientras esté en arreglo.');
        expect(api.sent(patch(11))).toEqual([{ outOfService: true }]);
        expect(repairOf('Coral 1')).toBeChecked();
        expect(row('Coral 1')).toHaveTextContent('Sigue ocupando un lugar de tu plan.');
    });

    it('reads the units again when the listing comes back with the ones it had stored', async () => {
        api.answers[patch(11)] = ok(unit(1));
        api.answers[READ_LISTING] = ok({ id: id(900), publicationStatus: 'PUBLISHED' });
        api.answers[LIST] = listed([unit(1), unit(2)]);
        renderRows([unit(1, { outOfService: true }), unit(2, { status: 'STORED' })], {
            publicationStatus: 'UNPUBLISHED_BY_BILLING'
        });
        await userEvent.click(repairOf('Coral 1'));
        expect(await screen.findByRole('button', { name: 'Ocultar Coral 2' })).toBeVisible();
        expect(row('Coral 2')).not.toHaveTextContent('Guardada por tu plan');
    });

    it('offers to take the listing down when it is the last one shown', async () => {
        api.answers[patch(11)] = fail(409, 'LAST_OPERATIVE_UNIT');
        renderRows([unit(1), unit(2, { status: 'DRAFT' })]);
        await userEvent.click(repairOf('Coral 1'));

        expect(
            await screen.findByRole('alertdialog', { name: '¿Despublicar la ficha?' })
        ).toHaveTextContent('Si la ponés en arreglo, tu ficha queda vacía.');
        expect(repairOf('Coral 1')).not.toBeChecked();
    });
});

describe('publishing and hiding', () => {
    it('hides one and offers to publish it again', async () => {
        const hidden = unit(1, { status: 'DRAFT' });
        api.answers[VISIBILITY] = changed([hidden, unit(2)]);
        renderRows([unit(1), unit(2)]);
        await press('Ocultar Coral 1');

        await told('Listo. Coral 1 ya no se ve en tu ficha.');
        expect(api.sent(VISIBILITY)).toEqual([{ publish: [], hide: [id(11)] }]);
        expect(button('Publicar Coral 1')).toHaveFocus();
        expect(row('Coral 1')).toHaveTextContent('Sin publicar');
    });

    it('hides the last one shown only by taking the listing down, once accepted', async () => {
        api.answers[VISIBILITY] = fail(409, 'LAST_OPERATIVE_UNIT');
        api.answers[UNPUBLISH] = ok({});
        api.answers[READ_LISTING] = ok({ id: id(900), publicationStatus: 'DRAFT' });
        renderRows([unit(1)]);
        await press('Ocultar Coral 1');

        const dialog = await screen.findByRole('alertdialog', { name: '¿Despublicar la ficha?' });
        expect(dialog).toHaveTextContent(
            'Es la única que se ve. Si la ocultás, tu ficha queda vacía. ¿Querés despublicar la ficha?'
        );
        expect(api.sent(UNPUBLISH)).toHaveLength(0);

        await userEvent.click(within(dialog).getByRole('button', { name: 'Despublicar la ficha' }));
        await told('Listo. Tu ficha ya no se ve en Hospeda.');
        expect(screen.queryByRole('alertdialog')).toBeNull();
        expect(row('Coral 1')).toHaveTextContent(
            'No se muestra mientras la ficha no esté publicada.'
        );
        expect(screen.queryByRole('button', { name: 'Ocultar Coral 1' })).toBeNull();
        await waitFor(() => expect(row('Coral 1')).toHaveFocus());
    });

    it('says what is missing to publish', async () => {
        api.answers[VISIBILITY] = fail(422, 'UNIT_INCOMPLETE', {
            units: [{ id: id(11), missing: ['photo', 'price'] }]
        });
        renderRows([unit(1, { status: 'DRAFT' })]);
        await press('Publicar Coral 1');
        expect(await within(row('Coral 1')).findByRole('alert')).toHaveTextContent(
            'Para publicar, completá y guardá: Precio y Fotos.'
        );
    });

    it('swaps one for another in the same request when the plan is full', async () => {
        const draft = unit(3, { status: 'DRAFT' });
        const units = [unit(1), unit(2), draft];
        api.answers[LIST] = listed(units);
        api.answers[VISIBILITY] = fail(403, 'LIMIT_REACHED', {
            limitKey: 'max_complex_units',
            currentCount: 2,
            maxAllowed: 2
        });
        renderRows(units);
        await press('Publicar Coral 3');

        const dialog = await screen.findByRole('dialog', { name: 'Llegaste al tope de tu plan' });
        expect(dialog).toHaveTextContent('Ya publicaste las 2 que incluye tu plan.');
        expect(within(dialog).getByRole('link', { name: 'Ver planes' })).toHaveAttribute(
            'href',
            '/es/planes/anfitriones/precios/'
        );
        const swap = within(dialog).getByRole('button', { name: 'Ocultar y publicar' });
        expect(swap).toBeDisabled();
        await userEvent.click(within(dialog).getByRole('radio', { name: 'Coral 2' }));
        await userEvent.click(swap);
        expect(
            await within(dialog).findByText(
                'Con ocultar Coral 2 no alcanza: ya publicaste más de lo que incluye tu plan.'
            )
        ).toBeInTheDocument();

        api.answers[VISIBILITY] = changed([unit(1), unit(2, { status: 'DRAFT' }), unit(3)]);
        await userEvent.click(swap);

        await told('Listo. Publicaste Coral 3 y ocultaste Coral 2.');
        expect(api.sent(VISIBILITY)[2]).toEqual({ publish: [id(13)], hide: [id(12)] });
        expect(screen.queryByRole('dialog')).toBeNull();
        expect(button('Publicar Coral 2')).toBeInTheDocument();
    });

    it('sends to the plans who has none for complexes', async () => {
        api.answers[VISIBILITY] = fail(403, 'LIMIT_REACHED', {
            limitKey: 'max_complex_units',
            currentCount: 0,
            maxAllowed: 0
        });
        renderRows([unit(1, { status: 'DRAFT' })]);
        await press('Publicar Coral 1');
        const dialog = await screen.findByRole('dialog', { name: 'Te falta un plan' });
        expect(dialog).toHaveTextContent(
            'Para publicar un complejo necesitás un plan de complejos.'
        );
        expect(within(dialog).queryByRole('radio')).toBeNull();
    });

    it.each([
        ['the network fails', offline],
        ['the server fails', fail(500, 'INTERNAL_ERROR')]
    ])('reads the units before saying anything when %s', async (_, answer) => {
        api.answers[VISIBILITY] = answer;
        api.answers[LIST] = listed([unit(1)]);
        renderRows([unit(1, { status: 'DRAFT' })]);
        await press('Publicar Coral 1');
        await told('Listo. Coral 1 ya se ve en tu ficha.');
        expect(api.sent(VISIBILITY)).toHaveLength(1);
    });

    it('stops every change while nobody knows how the last one ended', async () => {
        api.answers[VISIBILITY] = offline;
        api.answers[LIST] = offline;
        renderRows([unit(1, { status: 'DRAFT' })]);
        await press('Publicar Coral 1');
        expect(
            await screen.findByText(
                'No pudimos confirmar si se hizo. Actualizá la lista antes de seguir.'
            )
        ).toBeInTheDocument();
        await press('Publicar Coral 1');
        await press('Agregar otra igual');
        expect(api.sent(VISIBILITY)).toHaveLength(1);
        expect(api.sent(ADD)).toHaveLength(0);

        api.answers[LIST] = listed([unit(1)]);
        await press('Actualizar la lista');
        expect(await screen.findByRole('button', { name: 'Ocultar Coral 1' })).toBeInTheDocument();
        expect(screen.queryByText(/No pudimos confirmar/)).toBeNull();
    });
});

describe('adding another one', () => {
    const six = [1, 2, 3, 4, 5, 6].map((n) => unit(n));

    it('adds the seventh as a draft and goes to its name', async () => {
        api.answers[ADD] = ok({ units: [unit(7, { status: 'DRAFT' })] });
        renderRows(six);
        expect(screen.getByRole('heading', { name: 'Tenés 6 iguales' })).toBeInTheDocument();
        await press('Agregar otra igual');

        await told('Listo. Agregaste Coral 7. Está sin publicar.');
        expect(api.sent(ADD)).toEqual([{ count: 1 }]);
        expect(screen.getByRole('heading', { name: 'Tenés 7 iguales' })).toBeInTheDocument();
        expect(nameOf('Coral 7')).toHaveFocus();
    });

    it('adds only one with a double tap', async () => {
        api.answers[ADD] = ok({ units: [unit(2, { status: 'DRAFT' })] });
        renderRows([unit(1)]);
        await userEvent.dblClick(button('Agregar otra igual'));
        await screen.findByRole('listitem', { name: 'Coral 2' });
        expect(api.sent(ADD)).toHaveLength(1);
    });

    it('adds only one when the button is pressed again before the answer', async () => {
        let answer: () => void = () => {};
        api.answers[ADD] = () =>
            new Promise((resolve) => {
                answer = () => resolve(ok({ units: [unit(2, { status: 'DRAFT' })] })());
            });
        renderRows([unit(1)]);
        button('Agregar otra igual').click();
        button('Agregar otra igual').click();
        await waitFor(() => expect(api.sent(ADD)).toHaveLength(1));
        await press('Agregar otra igual');
        answer();
        await screen.findByRole('listitem', { name: 'Coral 2' });
        expect(api.sent(ADD)).toHaveLength(1);
    });

    it('never sends it again by itself after a lost answer', async () => {
        api.answers[ADD] = offline;
        api.answers[LIST] = listed([unit(1)]);
        renderRows([unit(1)]);
        await press('Agregar otra igual');
        expect(
            await screen.findByText(
                'No pudimos confirmar si se agregó. Actualizá la lista antes de agregar otra.'
            )
        ).toBeInTheDocument();
        await press('Agregar otra igual');
        expect(api.sent(ADD)).toHaveLength(1);

        api.answers[LIST] = listed([unit(1), unit(2, { status: 'DRAFT' })]);
        await press('Actualizar la lista');
        expect(await screen.findByRole('listitem', { name: 'Coral 2' })).toBeInTheDocument();
    });

    it('takes the one that is there after a lost answer', async () => {
        api.answers[ADD] = offline;
        api.answers[LIST] = listed([unit(1), unit(2, { status: 'DRAFT' })]);
        renderRows([unit(1)]);
        await press('Agregar otra igual');
        await told('Listo. Agregaste Coral 2. Está sin publicar.');
    });

    it('says how many a listing can have', async () => {
        api.answers[ADD] = fail(422, 'UNIT_COUNT_EXCEEDED', { max: 300 });
        renderRows([unit(1)]);
        await press('Agregar otra igual');
        expect(await screen.findByRole('alert')).toHaveTextContent(
            'Una ficha puede tener hasta 300 cabañas en total.'
        );
    });
});

describe('the calendars', () => {
    it('names only the ones that work', async () => {
        api.answers[CALENDARS] = calendars(
            { provider: 'AIRBNB' },
            { provider: 'BOOKING', connected: false },
            { provider: 'GOOGLE_CALENDAR', choose: true }
        );
        renderRows([unit(1), unit(2)]);
        expect(await screen.findByText('Conectada con Airbnb')).toBeInTheDocument();
        expect(screen.getByText('Google Calendar: falta elegir el calendario')).toBeInTheDocument();
        expect(row('Coral 1')).not.toHaveTextContent('Booking');
        expect(row('Coral 2')).toHaveTextContent('Sin calendario conectado');
    });

    it('does not say that one with a failed sync is connected', async () => {
        api.answers[CALENDARS] = calendars({ provider: 'AIRBNB', status: 'ERROR' });
        renderRows([unit(1)]);
        expect(await screen.findByText('Airbnb: la última actualización falló')).toBeVisible();
        expect(row('Coral 1')).not.toHaveTextContent(/Conectada|Sin calendario/);
    });

    it('tells the good ones from the failed ones, and a first sync has not failed', async () => {
        api.answers[CALENDARS] = calendars(
            { provider: 'AIRBNB', status: 'PENDING' },
            { provider: 'BOOKING', status: 'ERROR' },
            { provider: 'OTHER', status: 'ERROR' }
        );
        renderRows([unit(1)]);
        expect(await screen.findByText('Conectada con Airbnb')).toBeVisible();
        expect(screen.getByText('Booking.com: la última actualización falló')).toBeVisible();
        expect(screen.getByText('Otro calendario: la última actualización falló')).toBeVisible();
        expect(row('Coral 1')).not.toHaveTextContent('Conectada con otro calendario');
    });

    it('says nothing when they cannot be read', async () => {
        renderRows([unit(1)]);
        await waitFor(() => expect(api.sent(CALENDARS)).toHaveLength(1));
        expect(screen.queryByText(/calendario conectado/)).toBeNull();
    });
});

it('says why the plan keeps one stored', () => {
    renderRows([unit(1, { status: 'STORED' })]);
    expect(row('Coral 1')).toHaveTextContent('Guardada por tu plan');
    expect(row('Coral 1')).toHaveTextContent('Vuelve si subís de plan.');
});

it('agrees with a masculine word', () => {
    renderRows([unit(1)], { unitNoun: 'APARTMENT' });
    expect(button('Agregar otro igual')).toBeInTheDocument();
    expect(row('Coral 1')).toHaveTextContent('Publicado');
});
