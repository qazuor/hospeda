/**
 * HOS-4044: what the panel does when nobody knows whether a write was made. An addition is looked
 * for before anything is sent again, and nothing waits for the connection to go out by itself.
 */
import { onlineManager } from '@tanstack/react-query';
import { fireEvent, screen, waitFor } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import {
    click,
    GROUP,
    group,
    inDialog,
    listed,
    ok,
    onRead,
    onWrite,
    open,
    reads,
    refuse,
    resetNetwork,
    sent,
    submit,
    type,
    unit,
    uuid
} from './units-panel.harness';

const { addToast } = vi.hoisted(() => ({ addToast: vi.fn() }));
vi.mock('@/hooks/use-translations', async () => {
    const { useTranslations } = await vi.importActual<typeof import('@repo/i18n')>('@repo/i18n');
    return { useTranslations };
});
vi.mock('@/hooks/use-toast', () => ({ useToast: () => ({ addToast }) }));
vi.mock('@/hooks/use-user-permissions', () => ({ useHasAllPermissions: () => true }));

beforeEach(() => {
    resetNetwork();
    addToast.mockReset();
});

afterEach(() => {
    onlineManager.setOnline(true);
    vi.unstubAllGlobals();
});

const lost = (status = 504) => refuse(status, { code: 'SERVICE_UNAVAILABLE' });
const added = (count: number) =>
    Array.from({ length: count }, (_, index) => unit(uuid(20 + index), `N${index}`, 'DRAFT'));
/** The group the form of these tests asks for, as the API lists it. */
const loft = {
    ...group,
    id: uuid(10),
    name: 'Loft',
    price: null,
    capacity: null,
    bedrooms: null,
    bathrooms: null,
    beds: [],
    units: added(3).map((one) => ({ ...one, unitGroupId: uuid(10) }))
};
const withLoft = { ...listed, groups: [group, loft] };
const withUnits = (count: number) => ({
    ...listed,
    groups: [{ ...group, units: [...group.units, ...added(count)] }]
});

/** Leaves the list as it will be when the answer of the write gets lost. */
const losing = (data: unknown, status?: number) => () => {
    onRead(data);
    return lost(status);
};
const toldDone = (message: string) =>
    waitFor(() => expect(addToast).toHaveBeenCalledWith({ message, variant: 'success' }));

describe('a new group whose answer got lost', () => {
    function fill(name = 'Loft') {
        type('Nombre', name);
        type('Cantidad de unidades iguales', '3');
    }

    it('is shown as created when the list has it', async () => {
        onWrite(losing(withLoft));
        await open();
        click('Agregar grupo');
        fill();
        submit();

        await toldDone('Creamos el grupo. Sus unidades quedaron en borrador.');
        expect(screen.queryByRole('dialog')).toBeNull();
        expect(screen.getByText('Loft')).toBeInTheDocument();
        expect(sent).toHaveLength(1);
    });

    it('is looked for before the second attempt, which sends nothing if it arrived late', async () => {
        onWrite(() => lost());
        await open();
        click('Agregar grupo');
        fill();
        submit();
        await inDialog().findByText(/No pudimos confirmar si se guardó/);

        onRead(withLoft);
        submit();
        await toldDone('Creamos el grupo. Sus unidades quedaron en borrador.');
        expect(sent).toHaveLength(1);
    });

    it('is not sent again while the list cannot be read', async () => {
        onWrite(losing(() => lost(500)));
        await open();
        click('Agregar grupo');
        fill();
        submit();
        await inDialog().findByText(/No pudimos confirmar si se guardó/);

        const before = reads;
        submit();
        await waitFor(() => expect(reads).toBeGreaterThan(before));
        await inDialog().findByText(/No pudimos confirmar si se guardó/);
        expect(sent).toHaveLength(1);
    });

    it('stops a different second attempt when the first one was made', async () => {
        onWrite(() => lost());
        await open();
        click('Agregar grupo');
        fill();
        submit();
        await inDialog().findByText(/No pudimos confirmar si se guardó/);

        onRead(withLoft);
        type('Nombre', 'Otro');
        submit();
        await inDialog().findByText(/el grupo Loft ya está en la lista/);
        expect(sent).toHaveLength(1);
    });

    it('is sent again when the server failed and the list does not have it', async () => {
        const { missing: _missing, coverUrl: _cover, ...created } = loft;
        onWrite(
            () => lost(500),
            () => ok(created)
        );
        await open();
        click('Agregar grupo');
        fill();
        submit();
        await inDialog().findByText(/no se agregó nada/);

        submit();
        await toldDone('Creamos el grupo. Sus unidades quedaron en borrador.');
        expect(sent).toHaveLength(2);
    });
});

describe('units whose answer got lost', () => {
    const ADD = 'Agregar unidades a Cabaña del río';
    const AMOUNT = 'Cuántas unidades (1 a 50)';

    it('are shown as added when the group has them', async () => {
        onWrite(losing(withUnits(2)));
        await open();
        click(ADD);
        type(AMOUNT, '2');
        submit();

        await toldDone('Agregamos las unidades en borrador.');
        expect(screen.queryByRole('dialog')).toBeNull();
        expect(sent).toHaveLength(1);
    });

    it('are looked for before the second attempt', async () => {
        onWrite(() => lost());
        await open();
        click(ADD);
        type(AMOUNT, '2');
        submit();
        await inDialog().findByText(/No pudimos confirmar si se guardó/);

        onRead(withUnits(2));
        type(AMOUNT, '5');
        submit();
        await inDialog().findByText(/ya tiene unidades nuevas de un intento anterior. Cantidad: 2/);

        type(AMOUNT, '2');
        submit();
        await toldDone('Agregamos las unidades en borrador.');
        expect(sent).toEqual([
            { call: `POST /unit-groups/${GROUP}/units`, body: { count: 2 }, reason: null }
        ]);
    });

    it('are sent again when the group does not have them', async () => {
        onWrite(
            () => lost(500),
            () => ok({ units: added(2) })
        );
        await open();
        click(ADD);
        type(AMOUNT, '2');
        submit();
        await inDialog().findByText(/no se agregó nada/);

        submit();
        await toldDone('Agregamos las unidades en borrador.');
        expect(sent).toHaveLength(2);
    });
});

describe('without connection', () => {
    const OFFLINE = 'No hay conexión. No se envió nada: probá de nuevo cuando vuelva.';

    async function comeBack() {
        const before = reads;
        onlineManager.setOnline(true);
        await waitFor(() => expect(reads).toBeGreaterThan(before));
        expect(sent).toEqual([]);
    }

    it.each([
        ['Publicar Uno'],
        ['Ocultar Dos'],
        ['Poner en arreglo Uno']
    ])('"%s" fails at once and is not sent later', async (name) => {
        await open();
        onlineManager.setOnline(false);
        click(name);

        await waitFor(() =>
            expect(addToast).toHaveBeenCalledWith({ message: OFFLINE, variant: 'error' })
        );
        await comeBack();
    });

    it.each([
        ['Agregar grupo', 'Nombre', 'Loft'],
        ['Editar el grupo Cabaña del río', 'Nombre', 'Otro'],
        ['Agregar unidades a Cabaña del río', 'Cuántas unidades (1 a 50)', '2'],
        ['Renombrar Uno', 'Nombre', 'Cuatro']
    ])('"%s" keeps what was typed and is not sent later', async (name, label, value) => {
        await open();
        onlineManager.setOnline(false);
        click(name);
        type(label, value);
        submit();

        await inDialog().findByText(OFFLINE);
        expect(inDialog().getByLabelText(label)).toHaveValue(value);
        await comeBack();
    });

    it.each([
        ['Eliminar Uno'],
        ['Eliminar el grupo Cabaña del río']
    ])('"%s" deletes nothing when the connection comes back', async (name) => {
        await open();
        onlineManager.setOnline(false);
        click(name);
        submit('Eliminar');
        await inDialog().findByText(OFFLINE);

        submit('Cancelar');
        await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull());
        await comeBack();
    });
});

it('does not let a deletion on its way look cancelled', async () => {
    await open();
    let finish: (response: Response) => void = () => undefined;
    vi.stubGlobal(
        'fetch',
        vi.fn(async (_input: RequestInfo | URL, init?: RequestInit) =>
            init?.method && init.method !== 'GET'
                ? new Promise<Response>((resolve) => (finish = resolve))
                : ok(listed)
        )
    );
    click('Eliminar Uno');
    submit('Eliminar');

    expect(await inDialog().findByRole('button', { name: 'Cancelar' })).toBeDisabled();
    fireEvent.keyDown(screen.getByRole('dialog'), { key: 'Escape' });
    expect(screen.getByRole('dialog')).toBeInTheDocument();

    resetNetwork();
    finish(ok({ deleted: true }));
    await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull());
});

it.each([
    ['Agregar grupo', 'Nombre', 'Loft'],
    ['Agregar unidades a Cabaña del río', 'Cuántas unidades (1 a 50)', '2']
])('"%s" stays open until it knows how the write ended', async (name, label, value) => {
    await open();
    let finish: (response: Response) => void = () => undefined;
    vi.stubGlobal(
        'fetch',
        vi.fn(async (_input: RequestInfo | URL, init?: RequestInit) =>
            init?.method && init.method !== 'GET'
                ? new Promise<Response>((resolve) => (finish = resolve))
                : ok(listed)
        )
    );
    click(name);
    type(label, value);
    submit();
    await inDialog().findByRole('button', { name: 'Guardando...' });
    submit('Cancelar');
    expect(screen.queryByRole('alertdialog')).toBeNull();

    finish(refuse(422, { code: 'UNIT_COUNT_EXCEEDED', details: { max: 50 } }));
    await inDialog().findByText(/No se cambió nada/);
    submit('Cancelar');
    expect(await screen.findByRole('alertdialog')).toBeInTheDocument();
});
