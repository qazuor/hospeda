/**
 * @file UnitGroupList.test.tsx
 * @description The unit list of a complex or hotel, for its owner (HOS-55, U7.5), over the real
 * requests: only `fetch` is replaced.
 */

import {
    LimitKeyEnum,
    type OwnerListedUnitGroup,
    type OwnerUnits,
    OwnerUnitsSchema
} from '@repo/schemas';
import { render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import {
    UnitGroupList,
    type UnitGroupListProps
} from '@/components/host/editor/units/UnitGroupList.client';

const { addToast, hardNavigate } = vi.hoisted(() => ({ addToast: vi.fn(), hardNavigate: vi.fn() }));
vi.mock('@/store/toast-store', () => ({ addToast, queueToastForNextPage: vi.fn() }));
vi.mock('@/lib/hard-navigate', () => ({ hardNavigate }));

const id = (n: number): string => `00000000-0000-4000-8000-${String(n).padStart(12, '0')}`;
const LISTING = id(900);
const PATH = `/api/v1/protected/accommodations/${LISTING}`;

type Status = OwnerListedUnitGroup['units'][number]['status'];

/** Units `n*10`, `n*10+1`…, one per given status; `!` puts it out of service. */
const unitsOf = (n: number, statuses: readonly (Status | `${Status}!`)[]) =>
    statuses.map((status, index) => ({
        id: id(n * 10 + index),
        unitGroupId: id(n),
        name: `Cabaña ${index + 1}`,
        status: status.replace('!', '') as Status,
        outOfService: status.endsWith('!'),
        sortOrder: index
    }));

function group(
    n: number,
    name: string,
    statuses: readonly (Status | `${Status}!`)[],
    changes: Partial<OwnerListedUnitGroup> = {}
): OwnerListedUnitGroup {
    return {
        id: id(n),
        name,
        description: null,
        saleMode: 'UNIT',
        bathroomKind: 'PRIVATE',
        price: 70_000,
        currency: 'ARS' as OwnerListedUnitGroup['currency'],
        capacity: 4,
        bedrooms: 1,
        bathrooms: 1,
        beds: [
            { kind: 'DOUBLE', count: 1 },
            { kind: 'SINGLE', count: 2 }
        ],
        areaM2: null,
        sortOrder: n,
        version: 1,
        amenityIds: [],
        units: unitsOf(n, statuses),
        coverUrl: 'https://photos.example.com/coral.jpg',
        missing: [],
        ...changes
    };
}

const CORAL = group(1, 'Coral', ['PUBLISHED', 'PUBLISHED', 'DRAFT']);
const LOFT = group(2, 'Loft', ['DRAFT']);
const DECK = group(3, 'Deck', ['STORED']);

/** An answer of `GET /units`, checked by the schema of the API. */
function owned(changes: Partial<OwnerUnits> = {}): OwnerUnits {
    return OwnerUnitsSchema.parse({
        unitNoun: 'CABIN',
        plannedUnitCount: null,
        groups: [CORAL, LOFT, DECK],
        usage: { limitKey: LimitKeyEnum.MAX_COMPLEX_UNITS, published: 2, max: 8 },
        ...changes
    });
}

const fetchMock = vi.fn();
/** What each `METHOD /path` answers. The list makes a single `POST`: its path is in the test of the client. */
let answers: Record<string, () => Response>;

const ok = (data: unknown) => () => Response.json({ success: true, data });
const fail = (status: number, code: string, details?: unknown) => () =>
    Response.json({ success: false, error: { code, message: 'x', details } }, { status });

function calls(method: string, path: string): unknown[] {
    return fetchMock.mock.calls
        .filter(
            ([url, init]) =>
                (init?.method ?? 'GET') === method && String(url).includes(`${PATH}${path}`)
        )
        .map(([, init]) => (init?.body ? JSON.parse(String(init.body)) : undefined));
}

beforeEach(() => {
    answers = {};
    fetchMock.mockImplementation(async (url: string, init?: RequestInit) => {
        const method = init?.method ?? 'GET';
        const key = method === 'POST' ? method : `${method} ${String(url).split(PATH)[1]}`;
        return (answers[key] ?? fail(404, 'NOT_FOUND'))();
    });
    vi.stubGlobal('fetch', fetchMock);
});

afterEach(() => {
    vi.unstubAllGlobals();
    vi.clearAllMocks();
});

function renderList(props: Partial<UnitGroupListProps> = {}) {
    return render(
        <UnitGroupList
            locale="es"
            accommodationId={LISTING}
            family="COMPLEX"
            unitNoun="CABIN"
            publicationStatus="PUBLISHED"
            initialUnits={owned()}
            {...props}
        />
    );
}

const row = (name: string) => within(screen.getByText(name).closest('li[data-row]') as HTMLElement);
const names = () =>
    [...document.querySelectorAll('li[data-row]')].map((item) => item.getAttribute('data-row'));

describe('the list', () => {
    it('tells what each group is and what it costs', () => {
        renderList({
            initialUnits: owned({
                groups: [
                    CORAL,
                    group(4, 'Dormi', ['DRAFT'], {
                        saleMode: 'BED',
                        capacity: 6,
                        price: 15_000.5
                    })
                ]
            })
        });

        expect(screen.getByRole('heading', { name: 'Tus cabañas' })).toBeInTheDocument();
        expect(
            screen.getByText('Tenés 4 en total. Las que son iguales se cargan una sola vez.')
        ).toBeInTheDocument();
        expect(row('Coral').getByText('Tenés 3 iguales')).toBeInTheDocument();
        expect(
            row('Coral').getByText('Hasta 4 personas, 1 cama doble y 2 simples')
        ).toBeInTheDocument();
        expect(row('Coral').getByText(/70\.000/).parentElement).toHaveTextContent(/por noche$/);
        expect(row('Dormi').getByText('Tenés una sola')).toBeInTheDocument();
        expect(row('Dormi').getByText(/15\.000,50/).parentElement).toHaveTextContent(
            /por cama y por noche$/
        );
        expect(document.body.textContent).not.toMatch(/MISSING|monoambiente|1 dormitorio/);
    });

    it('uses the chosen word in the title and the button (AC-2.9)', () => {
        renderList({ unitNoun: 'APARTMENT', initialUnits: owned({ unitNoun: 'APARTMENT' }) });

        expect(screen.getByRole('heading', { name: 'Tus departamentos' })).toBeInTheDocument();
        expect(screen.getByRole('button', { name: 'Agregar departamento' })).toBeInTheDocument();
        expect(screen.getByText('Publicados 2 de 8')).toBeInTheDocument();
        expect(screen.getByRole('list', { name: 'Tus departamentos' })).toBeInTheDocument();
        expect(screen.getByText('2 de 3 publicados')).toBeInTheDocument();
    });

    it('links nowhere until the pages of a group exist, and links to them after', () => {
        const incomplete = owned({
            groups: [group(1, 'Coral', ['DRAFT'], { missing: ['price'] })]
        });
        const { unmount } = renderList({ initialUnits: incomplete });
        expect(screen.queryAllByRole('link')).toEqual([]);
        expect(screen.getByRole('button', { name: 'Agregar cabaña' })).toBeDisabled();
        expect(screen.getByRole('button', { name: 'Editar Coral' })).toBeDisabled();
        unmount();

        renderList({ initialUnits: incomplete, hasGroupPages: true });
        const base = `/es/mi-cuenta/propiedades/${LISTING}/editar/unidades`;
        const href = (name: string) => screen.getByRole('link', { name }).getAttribute('href');
        expect(href('Agregar cabaña')).toBe(`${base}/nueva/`);
        expect(href('Editar Coral')).toBe(`${base}/${id(1)}/`);
        expect(href('Precio')).toBe(`${base}/${id(1)}/#price`);
    });

    it('says when nothing is loaded, and how many are still to come', () => {
        const { unmount } = renderList({
            initialUnits: owned({ groups: [], plannedUnitCount: 12 })
        });
        expect(screen.getByText('Todavía no cargaste ninguna cabaña.')).toBeInTheDocument();
        unmount();

        renderList({ initialUnits: owned({ groups: [CORAL, LOFT], plannedUnitCount: 12 }) });
        expect(screen.getByText('Cargaste 4 de las 12 que nos dijiste.')).toBeInTheDocument();
    });
});

describe('the status of each group', () => {
    it('shows the five of them', () => {
        renderList({
            initialUnits: owned({
                groups: [
                    group(1, 'Incompleta', ['DRAFT'], { missing: ['price', 'photo'] }),
                    group(2, 'Borrador', ['DRAFT']),
                    group(3, 'Entera', ['PUBLISHED', 'PUBLISHED']),
                    group(4, 'Parcial', ['PUBLISHED', 'DRAFT', 'STORED', 'PUBLISHED!']),
                    group(5, 'Guardada', ['STORED']),
                    group(6, 'Rota', ['PUBLISHED!'])
                ]
            })
        });

        expect(row('Incompleta').getByText('Falta completar')).toBeInTheDocument();
        expect(row('Incompleta').getByText('Precio')).toBeInTheDocument();
        expect(row('Incompleta').getByText('Fotos')).toBeInTheDocument();
        expect(row('Incompleta').queryByRole('button', { name: /^Publicar/ })).toBeNull();
        expect(row('Borrador').getByText('Sin publicar')).toBeInTheDocument();
        expect(row('Entera').getByText('Publicada')).toBeInTheDocument();
        expect(row('Entera').queryByRole('button', { name: /^Publicar/ })).toBeNull();
        expect(row('Parcial').getByText('1 de 4 publicada')).toBeInTheDocument();
        expect(row('Parcial').getByText('1 guardada por tu plan')).toBeInTheDocument();
        expect(row('Parcial').getByText('1 en arreglo')).toBeInTheDocument();
        expect(row('Guardada').getByText('Guardada por tu plan')).toBeInTheDocument();
        expect(
            row('Guardada').getByText(
                'Sigue acá con sus fotos y su calendario. Vuelve si subís de plan.'
            )
        ).toBeInTheDocument();
        expect(row('Rota').getByText('En arreglo')).toBeInTheDocument();
        expect(
            row('Rota').getByText('No se muestra. Sigue ocupando un lugar de tu plan.')
        ).toBeInTheDocument();
        expect(row('Rota').queryByText(/ublicada/)).toBeNull();
    });

    it('keeps a new unit of a published complex as a draft until it is published (AC-4.9)', async () => {
        const published = { ...LOFT, units: unitsOf(2, ['PUBLISHED']) };
        answers.POST = ok({
            groups: [CORAL, published, DECK],
            usage: { limitKey: LimitKeyEnum.MAX_COMPLEX_UNITS, published: 3, max: 8 }
        });
        renderList();
        expect(row('Loft').getByText('Sin publicar')).toBeInTheDocument();

        await userEvent.click(screen.getByRole('button', { name: 'Publicar Loft' }));

        const status = await row('Loft').findByText('Publicada');
        expect(status.closest('[data-status]')).toHaveFocus();
        expect(screen.getByText('Publicadas 3 de 8')).toBeInTheDocument();
        expect(calls('POST', '')).toEqual([{ publish: [id(20)], hide: [] }]);
        expect(addToast).toHaveBeenCalledWith(expect.objectContaining({ type: 'success' }));
    });

    it('offers no publishing while the listing is a draft', () => {
        renderList({ publicationStatus: 'DRAFT' });

        expect(screen.queryByRole('button', { name: /^Publicar/ })).toBeNull();
        expect(
            row('Loft').getByText('No se muestra mientras la ficha no esté publicada.')
        ).toBeInTheDocument();
    });

    it('says when the plan is full, and publishes nothing', async () => {
        answers.POST = fail(403, 'LIMIT_REACHED', {
            limitKey: LimitKeyEnum.MAX_COMPLEX_UNITS,
            currentCount: 8,
            maxAllowed: 8
        });
        renderList();

        await userEvent.click(screen.getByRole('button', { name: 'Publicar Loft' }));

        await waitFor(() =>
            expect(addToast).toHaveBeenCalledWith(expect.objectContaining({ type: 'error' }))
        );
        expect(row('Loft').getByText('Sin publicar')).toBeInTheDocument();
    });

    it('reads the list again after a server error: the change may have been made', async () => {
        answers.POST = fail(500, 'INTERNAL_ERROR');
        answers['GET /units'] = ok(
            owned({ groups: [CORAL, { ...LOFT, units: unitsOf(2, ['PUBLISHED']) }, DECK] })
        );
        renderList();

        await userEvent.click(screen.getByRole('button', { name: 'Publicar Loft' }));

        expect(await row('Loft').findByText('Publicada')).toBeInTheDocument();
        await waitFor(() => expect(addToast).toHaveBeenCalledTimes(1));
        expect(addToast).toHaveBeenCalledWith(expect.objectContaining({ type: 'success' }));
    });
});

describe('the use of the plan', () => {
    const usage = (max: number | null, published = 2) => ({
        limitKey: LimitKeyEnum.MAX_COMPLEX_UNITS as const,
        published,
        max
    });

    it('shows the maximum with a bar', () => {
        renderList();

        expect(screen.getByText('Publicadas 2 de 8')).toBeInTheDocument();
        const bar = screen.getByRole('progressbar', { name: 'Uso de tu plan' });
        expect(bar).toHaveAttribute('aria-valuenow', '2');
        expect(bar).toHaveAttribute('aria-valuemax', '8');
        expect(screen.queryByText(/Tu ficha tiene todo/)).toBeNull();
    });

    it('shows only the number without a maximum', () => {
        renderList({ initialUnits: owned({ usage: usage(null) }) });

        expect(screen.getByText('Publicadas 2')).toBeInTheDocument();
        expect(screen.queryByRole('progressbar')).toBeNull();
        expect(screen.queryByText(/En la prueba/)).toBeNull();
    });

    it('says that everything can be published in the trial', () => {
        renderList({ isTrial: true, initialUnits: owned({ usage: usage(null) }) });

        expect(screen.getByText('En la prueba podés publicar todas.')).toBeInTheDocument();
    });

    it('claims nothing about a maximum of 0: it is also what a failed read answers', () => {
        renderList({ isTrial: true, initialUnits: owned({ usage: usage(0) }) });

        expect(screen.getByText('Publicadas 2')).toBeInTheDocument();
        expect(screen.queryByRole('progressbar')).toBeNull();
        expect(screen.queryByText(/En la prueba/)).toBeNull();
    });

    it('explains a count that includes other listings', () => {
        renderList({ initialUnits: owned({ usage: usage(8, 5) }) });

        expect(screen.getByText('Suma lo publicado en todos tus complejos.')).toBeInTheDocument();
    });
});

describe('a listing that is not published', () => {
    const units = (statuses: readonly (Status | `${Status}!`)[], published: number) =>
        owned({
            groups: [group(1, 'Coral', statuses)],
            usage: { limitKey: LimitKeyEnum.MAX_COMPLEX_UNITS, published, max: 8 }
        });

    it.each([
        'DRAFT',
        'UNPUBLISHED_BY_BILLING'
    ])('calls nothing published, nor blames other listings for the count (%s)', (publicationStatus) => {
        renderList({ publicationStatus, initialUnits: units(['PUBLISHED', 'PUBLISHED'], 0) });

        expect(row('Coral').getByText('Sin publicar')).toBeInTheDocument();
        expect(
            row('Coral').getByText('No se muestra mientras la ficha no esté publicada.')
        ).toBeInTheDocument();
        expect(row('Coral').queryByText(/ublicadas?$/)).toBeNull();
        expect(screen.getByText('Publicadas 0 de 8')).toBeInTheDocument();
        expect(screen.queryByText(/Suma lo publicado/)).toBeNull();
    });

    it('explains the place a unit in repair keeps when billing took the listing down', () => {
        renderList({
            publicationStatus: 'UNPUBLISHED_BY_BILLING',
            initialUnits: units(['PUBLISHED!'], 1)
        });

        expect(
            row('Coral').getByText('No se muestra. Sigue ocupando un lugar de tu plan.')
        ).toBeInTheDocument();
        expect(
            screen.getByText('Cuenta 1 en arreglo: no se muestra, pero ocupa un lugar.')
        ).toBeInTheDocument();
        expect(screen.queryByText(/Suma lo publicado/)).toBeNull();
    });

    it('says a unit in repair takes no place when the owner took the listing down', () => {
        renderList({
            publicationStatus: 'DRAFT',
            initialUnits: units(['PUBLISHED!'], 0)
        });

        expect(row('Coral').getByText('No se muestra.')).toBeInTheDocument();
        expect(screen.queryByText(/ocupa/)).toBeNull();
    });
});

describe('the order', () => {
    it('sends every group, keeps the focus and tells the new place', async () => {
        answers['PUT /unit-groups/order'] = ok({ groupIds: [id(2), id(1), id(3)] });
        renderList();

        await userEvent.click(screen.getByRole('button', { name: 'Bajar Coral' }));

        expect(names()).toEqual([id(2), id(1), id(3)]);
        expect(calls('PUT', '/unit-groups/order')).toEqual([{ groupIds: [id(2), id(1), id(3)] }]);
        expect(await screen.findByText('Coral quedó en el lugar 2 de 3.')).toBeInTheDocument();
        expect(screen.getByRole('button', { name: 'Bajar Coral' })).toHaveFocus();
    });

    it('goes back when it cannot be saved nor read again', async () => {
        answers['PUT /unit-groups/order'] = fail(500, 'INTERNAL_ERROR');
        answers['GET /units'] = fail(500, 'INTERNAL_ERROR');
        renderList();

        await userEvent.click(screen.getByRole('button', { name: 'Subir Deck' }));

        await waitFor(() =>
            expect(addToast).toHaveBeenCalledWith(expect.objectContaining({ type: 'error' }))
        );
        expect(calls('PUT', '/unit-groups/order')).toEqual([{ groupIds: [id(1), id(3), id(2)] }]);
        expect(names()).toEqual([id(1), id(2), id(3)]);
    });

    it('gives no error when the order was saved in spite of the answer', async () => {
        answers['PUT /unit-groups/order'] = fail(500, 'INTERNAL_ERROR');
        answers['GET /units'] = ok(owned({ groups: [LOFT, CORAL, DECK] }));
        renderList();

        await userEvent.click(screen.getByRole('button', { name: 'Bajar Coral' }));

        expect(await screen.findByText('Coral quedó en el lugar 2 de 3.')).toBeInTheDocument();
        expect(names()).toEqual([id(2), id(1), id(3)]);
        expect(addToast).not.toHaveBeenCalled();
    });

    it('does nothing at the ends of the list', async () => {
        renderList();

        await userEvent.click(screen.getByRole('button', { name: 'Subir Coral' }));
        await userEvent.click(screen.getByRole('button', { name: 'Bajar Deck' }));

        expect(fetchMock).not.toHaveBeenCalled();
    });
});

describe('the word', () => {
    it('updates the preview before saving, and loads the page again after', async () => {
        answers['PUT /unit-noun'] = ok({ unitNoun: 'HOUSE' });
        renderList();
        // Two of the five are published.
        expect(screen.getByText('En tu ficha dice: 2 cabañas')).toBeInTheDocument();
        expect(screen.getByRole('button', { name: 'Guardar' })).toBeDisabled();

        await userEvent.selectOptions(screen.getByLabelText(/La palabra que usás/), 'Casas');

        expect(screen.getByText('En tu ficha dice: 2 casas')).toBeInTheDocument();
        expect(fetchMock).not.toHaveBeenCalled();

        await userEvent.click(screen.getByRole('button', { name: 'Guardar' }));

        expect(await screen.findByRole('heading', { name: 'Tus casas' })).toBeInTheDocument();
        expect(calls('PUT', '/unit-noun')).toEqual([{ unitNoun: 'HOUSE' }]);
        expect(hardNavigate).toHaveBeenCalledWith(expect.objectContaining({ replace: true }));
    });

    it('says when it could not be saved', async () => {
        answers['PUT /unit-noun'] = fail(500, 'INTERNAL_ERROR');
        renderList();

        await userEvent.selectOptions(screen.getByLabelText(/La palabra que usás/), 'Casas');
        await userEvent.click(screen.getByRole('button', { name: 'Guardar' }));

        await waitFor(() =>
            expect(screen.getByLabelText(/La palabra que usás/)).toHaveAttribute(
                'aria-invalid',
                'true'
            )
        );
        expect(hardNavigate).not.toHaveBeenCalled();
        expect(screen.getByRole('heading', { name: 'Tus cabañas' })).toBeInTheDocument();
    });

    it.each([
        ['counts no unit in repair', 'PUBLISHED', ['PUBLISHED', 'PUBLISHED!'], '1 cabaña'],
        ['says only the word when none is published', 'PUBLISHED', ['DRAFT', 'STORED'], 'cabañas'],
        ['says only the word when all are in repair', 'PUBLISHED', ['PUBLISHED!'], 'cabañas'],
        ['says only the word in a draft listing', 'DRAFT', ['PUBLISHED', 'DRAFT'], 'cabañas']
    ] as const)('%s, like the public page', (_, publicationStatus, statuses, said) => {
        renderList({
            publicationStatus,
            initialUnits: owned({ groups: [group(1, 'Coral', statuses)], plannedUnitCount: 12 })
        });

        expect(screen.getByText(`En tu ficha dice: ${said}`)).toBeInTheDocument();
    });

    it('is not for a hotel: it always has rooms', () => {
        renderList({ family: 'HOTEL', initialUnits: owned({ unitNoun: 'CABIN' }) });

        expect(screen.getByRole('heading', { name: 'Tus habitaciones' })).toBeInTheDocument();
        expect(screen.queryByLabelText(/La palabra que usás/)).toBeNull();
    });
});

describe('a failed read', () => {
    it('offers to try again, and shows the list then', async () => {
        renderList({ initialUnits: null });
        expect(screen.queryByText(/Todavía no cargaste/)).toBeNull();

        answers['GET /units'] = ok(owned());
        await userEvent.click(screen.getByRole('button', { name: /Reintentar/ }));

        expect(await screen.findByText('Coral')).toBeInTheDocument();
    });
});

it.each(['en', 'pt'] as const)('has every text in %s', (locale) => {
    renderList({ locale, isTrial: true, initialUnits: owned({ plannedUnitCount: 12 }) });

    expect(document.body.textContent).not.toMatch(/MISSING|\{\{|accommodation-units\./);
});
