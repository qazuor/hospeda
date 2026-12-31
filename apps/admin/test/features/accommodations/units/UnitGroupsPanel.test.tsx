/**
 * AC-19.2 (HOS-4044): the team sees the groups and units of a complex or hotel and changes them.
 * The API client is the real one and the texts are the real ones: what matters is which route each
 * button calls and what the person reads when the API says no.
 */
import { type AccommodationFamily, PublicationStatusEnum } from '@repo/schemas';
import { QueryClientProvider } from '@tanstack/react-query';
import { fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { accommodationTabs } from '@/components/layout/PageTabs';
import { UnitGroupsPanel } from '@/features/accommodations/components/units/UnitGroupsPanel';
import { getAccommodationTabs } from '@/features/accommodations/config/accommodation-tabs';
import { accommodationQueryKeys } from '@/features/accommodations/hooks/accommodationQueryKeys';
import { createTestQueryClient } from '../../../helpers/create-test-query-client';

const { addToast, permissions } = vi.hoisted(() => ({
    addToast: vi.fn(),
    permissions: { canWrite: true }
}));
vi.mock('@/hooks/use-translations', async () => {
    const { useTranslations } = await vi.importActual<typeof import('@repo/i18n')>('@repo/i18n');
    return { useTranslations };
});
vi.mock('@/hooks/use-toast', () => ({ useToast: () => ({ addToast }) }));
vi.mock('@/hooks/use-user-permissions', () => ({
    useHasAllPermissions: () => permissions.canWrite
}));

const uuid = (last: number) => `550e8400-e29b-41d4-a716-4466554400${String(last).padStart(2, '0')}`;
const ID = uuid(0);
const GROUP = uuid(1);
const DRAFT = uuid(2);
const PUBLISHED = uuid(3);
const STORED = uuid(4);
const BASE = `/api/v1/admin/accommodations/${ID}`;
const TOKENS = ['a'.repeat(64), 'b'.repeat(64)] as const;

const unit = (id: string, name: string, status: string, outOfService = false) => ({
    id,
    unitGroupId: GROUP,
    name,
    status,
    outOfService,
    sortOrder: 0
});
const group = {
    id: GROUP,
    name: 'Cabaña del río',
    description: null,
    saleMode: 'UNIT',
    bathroomKind: 'PRIVATE',
    price: 50_000,
    currency: 'ARS',
    capacity: 4,
    bedrooms: 2,
    bathrooms: 1,
    beds: [{ kind: 'DOUBLE', count: 1 }],
    areaM2: null,
    sortOrder: 0,
    version: 3,
    amenityIds: [],
    coverUrl: null,
    missing: [] as string[],
    units: [
        unit(DRAFT, 'Uno', 'DRAFT'),
        unit(PUBLISHED, 'Dos', 'PUBLISHED', true),
        unit(STORED, 'Tres', 'STORED')
    ]
};
const listed = {
    unitNoun: 'CABIN',
    plannedUnitCount: null,
    groups: [group],
    usage: { limitKey: 'max_complex_units', published: 1, max: 5 as number | null }
};

interface SentRequest {
    readonly call: string;
    readonly body: unknown;
    readonly reason: string | null;
}
let sent: SentRequest[] = [];

const ok = (data: unknown) => Response.json({ success: true, data });
const refuse = (status: number, error: Record<string, unknown>) =>
    Response.json({ success: false, error: { message: 'refused', ...error } }, { status });

let reads = 0;
let read: unknown = listed;
let pending: (() => Response)[] = [];

/** Sets what the reads answer. */
function onRead(data: unknown): void {
    read = data;
}

/** Answers the writes in order. */
function onWrite(...answers: readonly (() => Response)[]): void {
    pending = [...answers];
}

/** The network: the reads of the units, and the writes, which are registered. */
async function answer(input: RequestInfo | URL, init?: RequestInit): Promise<Response> {
    const request = new Request(new URL(String(input), 'http://localhost'), init);
    const { pathname, search } = new URL(request.url);
    if (request.method === 'GET' && pathname === `${BASE}/units`) {
        reads += 1;
        return ok(read);
    }
    const text = await request.text();
    sent.push({
        call: `${request.method} ${pathname.replace(BASE, '')}${search}`,
        body: text ? JSON.parse(text) : undefined,
        reason: request.headers.get('x-action-reason')
    });
    const next = pending.shift();
    if (!next) throw new Error(`Unexpected ${request.method} ${pathname}`);
    return next();
}

async function open({
    data,
    family = 'COMPLEX',
    publicationStatus = PublicationStatusEnum.PUBLISHED
}: {
    readonly data?: unknown;
    readonly family?: AccommodationFamily;
    readonly publicationStatus?: PublicationStatusEnum;
} = {}) {
    if (data) onRead(data);
    const client = createTestQueryClient();
    const invalidate = vi.spyOn(client, 'invalidateQueries');
    render(
        <QueryClientProvider client={client}>
            <UnitGroupsPanel
                accommodationId={ID}
                family={family}
                publicationStatus={publicationStatus}
                currency={null}
            />
        </QueryClientProvider>
    );
    if (family !== 'SINGLE') await screen.findByText('Uso del plan del dueño');
    return { invalidate };
}

const click = (name: string) => fireEvent.click(screen.getByRole('button', { name }));
const inDialog = () => within(screen.getByRole('dialog'));
const type = (label: string, value: string) =>
    fireEvent.change(inDialog().getByLabelText(label), { target: { value } });
const submit = (name = 'Guardar') => fireEvent.click(inDialog().getByRole('button', { name }));
const rowOf = (name: string) => {
    const row = screen.getByText(name).closest('li');
    if (!row) throw new Error(`Missing unit ${name}`);
    return within(row);
};

beforeEach(() => {
    sent = [];
    reads = 0;
    read = listed;
    pending = [];
    vi.stubGlobal('fetch', vi.fn(answer));
    addToast.mockReset();
    permissions.canWrite = true;
});

afterEach(() => vi.unstubAllGlobals());

describe('what the panel shows', () => {
    it('shows the group, its data and the state of each unit', async () => {
        await open({ data: listed });

        expect(screen.getByText('Cabaña del río')).toBeInTheDocument();
        expect(
            screen.getByText(/4 personas · 2 dormitorios · 1 baño · Cama doble: 1/)
        ).toBeVisible();
        expect(rowOf('Uno').getByText('Borrador')).toBeInTheDocument();
        expect(rowOf('Dos').getByText('Publicada')).toBeInTheDocument();
        expect(rowOf('Dos').getByText('En arreglo')).toBeInTheDocument();
        expect(rowOf('Tres').getByText('Guardada por el plan')).toBeInTheDocument();
        expect(screen.getByText('1 de 5 publicadas')).toBeInTheDocument();
        expect(screen.getByText('3 cabañas')).toBeInTheDocument();
    });

    it.each([
        [null, '1 publicadas, sin tope'],
        [2_147_483_647, '1 publicadas, sin tope'],
        [0, /El plan no incluye unidades/]
    ])('tells a maximum of %s with words', async (max, text) => {
        await open({ data: { ...listed, usage: { ...listed.usage, max } } });

        expect(screen.getByText(text)).toBeInTheDocument();
        expect(document.body.textContent).not.toContain('2147483647');
        expect(document.body.textContent).not.toContain('2.147.483.647');
    });

    it('calls the units of a hotel rooms, whatever word it kept', async () => {
        await open({ data: listed, family: 'HOTEL' });

        expect(screen.getByText('3 habitaciones')).toBeInTheDocument();
    });

    it('shows no button to who can only look', async () => {
        permissions.canWrite = false;
        await open({ data: listed });

        expect(screen.queryAllByRole('button')).toEqual([]);
        expect(screen.queryAllByRole('textbox')).toEqual([]);
        expect(screen.getByText(/no tenés permiso para cambiarlas/)).toBeInTheDocument();
    });

    it('does not offer to publish what the API would refuse', async () => {
        await open({ data: { ...listed, groups: [{ ...group, missing: ['price', 'photo'] }] } });

        expect(screen.getByText('Falta: Precio, Fotos')).toBeInTheDocument();
        expect(screen.getByRole('button', { name: 'Publicar Uno' })).toBeDisabled();
        expect(screen.queryByRole('button', { name: /Publicar todas/ })).toBeNull();
    });

    it('explains that the listing goes out first', async () => {
        await open({ data: listed, publicationStatus: PublicationStatusEnum.DRAFT });

        expect(screen.getByText(/primero hay que publicar la ficha/)).toBeInTheDocument();
        expect(screen.getByRole('button', { name: 'Publicar Uno' })).toBeDisabled();
    });

    it('asks nothing for a common listing', async () => {
        await open({ family: 'SINGLE' });

        expect(screen.getByText(/es un alojamiento común/)).toBeInTheDocument();
        expect(reads).toBe(0);
    });
});

describe('publishing and repair', () => {
    const visible = () => ok({ groups: listed.groups, usage: listed.usage });

    it.each([
        ['Publicar Uno', { publish: [DRAFT], hide: [] }],
        ['Publicar Tres', { publish: [STORED], hide: [] }],
        ['Publicar todas las unidades de Cabaña del río', { publish: [DRAFT, STORED], hide: [] }],
        ['Ocultar Dos', { publish: [], hide: [PUBLISHED] }]
    ])('"%s" shows or hides the units and refreshes the listing', async (name, body) => {
        onWrite(visible);
        const { invalidate } = await open();
        click(name);

        await waitFor(() =>
            expect(addToast).toHaveBeenCalledWith(expect.objectContaining({ variant: 'success' }))
        );
        expect(sent).toEqual([{ call: 'POST /units/visibility', body, reason: null }]);
        expect(invalidate).toHaveBeenCalledWith({ queryKey: accommodationQueryKeys.detail(ID) });
        expect(reads).toBe(2);
    });

    it('sends the reason, encoded, with the change', async () => {
        onWrite(visible);
        await open();
        fireEvent.change(screen.getByLabelText('Motivo del cambio (opcional)'), {
            target: { value: ' Lo pidió el dueño ' }
        });
        click('Ocultar Dos');

        await waitFor(() => expect(sent).toHaveLength(1));
        expect(sent[0]?.reason).toBe(encodeURIComponent('Lo pidió el dueño'));
    });

    it('tells the maximum of the plan and leaves the unit as it was', async () => {
        onWrite(() =>
            refuse(403, {
                code: 'LIMIT_REACHED',
                details: { limitKey: 'max_complex_units', currentCount: 5, maxAllowed: 5 }
            })
        );
        await open();
        click('Publicar Uno');

        await waitFor(() =>
            expect(addToast).toHaveBeenCalledWith({
                message:
                    'El plan del dueño permite 5 unidades publicadas y ya usa 5. No se cambió nada.',
                variant: 'error'
            })
        );
        expect(rowOf('Uno').getByText('Borrador')).toBeInTheDocument();
        expect(rowOf('Uno').queryByText('Publicada')).toBeNull();
    });

    it('does not say that it failed when nobody knows', async () => {
        onWrite(() => refuse(503, { code: 'SERVICE_UNAVAILABLE' }));
        await open();
        click('Publicar Uno');

        await waitFor(() =>
            expect(addToast).toHaveBeenCalledWith({
                message: expect.stringContaining('No pudimos confirmar'),
                variant: 'error'
            })
        );
        await waitFor(() => expect(reads).toBe(2));
        expect(sent).toHaveLength(1);
    });

    it.each([
        ['Poner en arreglo Uno', DRAFT, true],
        ['Terminar el arreglo de Dos', PUBLISHED, false]
    ])('"%s" changes only the service of the unit', async (name, id, outOfService) => {
        onWrite(() => ok({ ...unit(id, 'x', 'DRAFT'), outOfService }));
        await open();
        click(name);

        await waitFor(() => expect(addToast).toHaveBeenCalled());
        expect(sent).toEqual([
            { call: `PATCH /units/${id}`, body: { outOfService }, reason: null }
        ]);
    });
});

describe('names and amounts', () => {
    it('renames a unit, and keeps the dialog with the refusal', async () => {
        onWrite(
            () => refuse(409, { code: 'ALREADY_EXISTS', reason: 'UNIT_NAME_TAKEN' }),
            () => ok(unit(DRAFT, 'Cuatro', 'DRAFT'))
        );
        await open();
        click('Renombrar Uno');
        type('Nombre', 'Dos');
        submit();
        expect(await inDialog().findByText(/Ya hay una unidad con ese nombre/)).toBeVisible();

        type('Nombre', 'Cuatro');
        submit();
        await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull());
        expect(sent.map(({ body }) => body)).toEqual([{ name: 'Dos' }, { name: 'Cuatro' }]);
    });

    it('adds units, and refuses an amount that is not one', async () => {
        onWrite(() => ok({ units: [unit(uuid(9), 'Cuatro', 'DRAFT')] }));
        await open();
        click('Agregar unidades a Cabaña del río');
        type('Cuántas unidades (1 a 50)', '51');
        submit();
        expect(await inDialog().findByRole('alert')).toHaveTextContent('hasta 50 unidades');
        expect(sent).toEqual([]);

        type('Cuántas unidades (1 a 50)', '2');
        submit();
        await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull());
        expect(sent).toEqual([
            { call: `POST /unit-groups/${GROUP}/units`, body: { count: 2 }, reason: null }
        ]);
    });
});

describe('the form of a group', () => {
    const PRICE = 'Precio por noche (ARS)';

    it('refuses a price that can be read in two ways', async () => {
        onWrite();
        await open();
        click('Editar el grupo Cabaña del río');
        type(PRICE, '15,000');
        submit();

        expect(await inDialog().findByText(/No se entiende este precio/)).toBeVisible();
        expect(sent).toEqual([]);
    });

    it('saves only what changed, over the version that was read', async () => {
        const { missing: _missing, coverUrl: _cover, units: _units, ...saved } = group;
        onWrite(() => ok({ ...saved, price: 15_000, version: 4 }));
        await open();
        click('Editar el grupo Cabaña del río');
        type(PRICE, '15.000');
        submit();

        await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull());
        expect(sent).toEqual([
            {
                call: `PATCH /unit-groups/${GROUP}`,
                body: { price: 15_000, version: 3 },
                reason: null
            }
        ]);
    });

    it('offers the last version when somebody saved before', async () => {
        onWrite(() =>
            refuse(409, {
                code: 'CONFLICT',
                reason: 'STALE_VERSION',
                details: { currentVersion: 4 }
            })
        );
        await open();
        click('Editar el grupo Cabaña del río');
        type(PRICE, '100');
        onRead({ ...listed, groups: [{ ...group, price: 70_000, version: 4 }] });
        submit();
        await inDialog().findByText(/Alguien cambió este grupo/);
        expect(inDialog().getByRole('button', { name: 'Guardar' })).toBeDisabled();

        submit('Cargar la última versión');
        await waitFor(() => expect(inDialog().getByLabelText(PRICE)).toHaveValue('70000'));
        expect(sent).toHaveLength(1);
    });

    it('marks what a published unit cannot lose', async () => {
        onWrite(() =>
            refuse(422, {
                code: 'VALIDATION_ERROR',
                reason: 'PUBLISHED_UNIT_REQUIREMENT',
                details: { missing: ['price'] }
            })
        );
        await open();
        click('Editar el grupo Cabaña del río');
        type(PRICE, '');
        submit();

        await inDialog().findByText(/no puede quedar sin estos datos: Precio/);
        expect(inDialog().getByLabelText(PRICE)).toHaveAttribute('aria-invalid', 'true');
    });

    it('creates a group with its units', async () => {
        const { missing: _missing, coverUrl: _cover, ...created } = group;
        onWrite(() => ok(created));
        await open();
        click('Agregar grupo');
        type('Nombre', 'Loft');
        type('Cantidad de unidades iguales', '3');
        submit();

        await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull());
        expect(sent[0]).toMatchObject({
            call: 'POST /unit-groups',
            body: { name: 'Loft', unitCount: 3, currency: 'ARS', saleMode: 'UNIT' }
        });
    });

    it('sells by the bed only in a hotel, and asks to review the numbers', async () => {
        await open({ data: listed, family: 'HOTEL' });
        click('Editar el grupo Cabaña del río');
        fireEvent.change(inDialog().getByLabelText('Cómo se vende'), { target: { value: 'BED' } });

        expect(inDialog().getByText(/ahora es el de una cama/)).toBeVisible();
        expect(inDialog().getByText(/ahora cuenta camas/)).toBeVisible();
        expect(inDialog().getByLabelText('Cantidad de camas')).toHaveValue('4');
    });

    it('does not offer the sale by the bed in a complex', async () => {
        await open({ data: listed });
        click('Editar el grupo Cabaña del río');

        expect(inDialog().queryByLabelText('Cómo se vende')).toBeNull();
    });
});

describe('deleting', () => {
    const occupied = (token: string, name: string, total = 1) =>
        refuse(409, {
            code: 'CONFLICT',
            reason: 'UNIT_HAS_FUTURE_OCCUPANCY',
            details: {
                ranges: [
                    {
                        unitId: DRAFT,
                        name,
                        source: 'MANUAL',
                        from: '2027-01-10',
                        to: '2027-01-12'
                    }
                ],
                total,
                occupancyToken: token
            }
        });

    it('asks again each time the dates change, and never retries on its own', async () => {
        onWrite(
            () => occupied(TOKENS[0], 'Primera', 3),
            () => occupied(TOKENS[1], 'Segunda'),
            () => ok({ deleted: true })
        );
        await open();
        click('Eliminar Uno');
        submit('Eliminar');

        expect(await inDialog().findByText(/Primera/)).toBeVisible();
        expect(inDialog().getByText('y 2 ocupaciones más')).toBeVisible();
        expect(sent).toHaveLength(1);

        submit('Eliminar igual');
        expect(await inDialog().findByText(/Segunda/)).toBeVisible();
        expect(inDialog().getByRole('alert')).toHaveTextContent('Las fechas cambiaron');
        expect(inDialog().queryByText(/Primera/)).toBeNull();
        expect(sent).toHaveLength(2);

        submit('Eliminar igual');
        await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull());
        expect(sent.map(({ call }) => call)).toEqual([
            `DELETE /units/${DRAFT}`,
            `DELETE /units/${DRAFT}?occupancyToken=${TOKENS[0]}`,
            `DELETE /units/${DRAFT}?occupancyToken=${TOKENS[1]}`
        ]);
    });

    it('deletes a whole group by its own route', async () => {
        onWrite(() => ok({ deleted: true }));
        await open();
        click('Eliminar el grupo Cabaña del río');
        submit('Eliminar');

        await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull());
        expect(sent[0]?.call).toBe(`DELETE /unit-groups/${GROUP}`);
    });

    it('tells why the last one stays', async () => {
        onWrite(() => refuse(409, { code: 'CONFLICT', reason: 'LAST_OPERATIVE_UNIT' }));
        await open();
        click('Eliminar Dos');
        submit('Eliminar');

        expect(await inDialog().findByRole('alert')).toHaveTextContent(
            'No podés quitar la última unidad disponible'
        );
    });
});

describe('the tab', () => {
    it.each(['SINGLE', undefined, null] as const)('is not there for %s', (family) => {
        expect(getAccommodationTabs({ family })).toBe(accommodationTabs);
        expect(accommodationTabs).toHaveLength(8);
    });

    it.each(['COMPLEX', 'HOTEL'] as const)('goes after the overview of a %s', (family) => {
        const tabs = getAccommodationTabs({ family });

        expect(tabs[1]).toMatchObject({ id: 'units', href: '/units' });
        expect(tabs.filter(({ id }) => id !== 'units')).toEqual(accommodationTabs);
    });
});
