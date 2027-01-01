/**
 * @file UnitGroupForm.test.tsx
 * @description The form that creates or edits a unit group (HOS-55, U7.6), over the real requests:
 * only `fetch` and the navigation are replaced.
 */

import {
    LimitKeyEnum,
    type OwnerListedUnitGroup,
    OwnerListedUnitGroupSchema,
    OwnerUnitsSchema,
    UnitGroupCreateHttpBodySchema,
    UnitGroupPatchHttpBodySchema
} from '@repo/schemas';
import { render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import {
    UnitGroupForm,
    type UnitGroupFormProps
} from '@/components/host/editor/units/UnitGroupForm.client';

const { addToast, hardNavigate, queueToastForNextPage, uploadEntityImage } = vi.hoisted(() => ({
    addToast: vi.fn(),
    hardNavigate: vi.fn(),
    uploadEntityImage: vi.fn(),
    queueToastForNextPage: vi.fn()
}));
vi.mock('@/lib/hard-navigate', () => ({ hardNavigate }));
vi.mock('@/lib/media/upload-entity', () => ({ uploadEntityImage }));
vi.mock('@/lib/media/compress-image', () => ({
    compressImageForUpload: async ({ file }: { file: File }) => ({ file }),
    isCompressionUnavailable: () => false
}));
vi.mock('@/store/toast-store', () => ({ addToast, queueToastForNextPage }));

const id = (n: number): string => `00000000-0000-4000-8000-${String(n).padStart(12, '0')}`;
const LISTING = id(900);
const PATH = `/api/v1/protected/accommodations/${LISTING}`;
const PAGES = `/es/mi-cuenta/propiedades/${LISTING}/editar/unidades`;

/** A group as `GET /units` answers it, checked by the schema of the API. */
function saved(changes: Partial<OwnerListedUnitGroup> = {}): OwnerListedUnitGroup {
    return OwnerListedUnitGroupSchema.parse({
        id: id(1),
        name: 'Coral',
        description: 'Con deck.',
        saleMode: 'UNIT',
        bathroomKind: 'PRIVATE',
        price: 70_000.5,
        currency: 'ARS',
        capacity: 4,
        bedrooms: 2,
        bathrooms: 1,
        beds: [{ kind: 'DOUBLE', count: 1 }],
        areaM2: 45,
        sortOrder: 0,
        version: 3,
        amenityIds: [id(70)],
        units: [
            {
                id: id(10),
                unitGroupId: id(1),
                name: 'Coral 1',
                status: 'DRAFT',
                outOfService: false,
                sortOrder: 0
            }
        ],
        coverUrl: null,
        missing: [],
        ...changes
    });
}

/** What a group has when only its name was typed. */
const NOTHING = {
    description: null,
    price: null,
    capacity: null,
    bedrooms: null,
    bathrooms: null,
    beds: [],
    areaM2: null,
    amenityIds: []
} satisfies Partial<OwnerListedUnitGroup>;

const fetchMock = vi.fn();
let answers: Record<string, () => Response | Promise<Response>>;

const ok = (data: unknown) => () => Response.json({ success: true, data });
const fail = (status: number, code: string, details?: unknown) => () =>
    Response.json(
        { success: false, error: { code, reason: code, message: 'x', details } },
        { status }
    );
const listed = (groups: readonly OwnerListedUnitGroup[]) =>
    ok(
        OwnerUnitsSchema.parse({
            unitNoun: 'CABIN',
            plannedUnitCount: null,
            groups,
            usage: { limitKey: LimitKeyEnum.MAX_COMPLEX_UNITS, published: 0, max: 8 }
        })
    );

const CREATE = 'POST /unit-groups';
const UPDATE = `PATCH /unit-groups/${id(1)}`;
const LIST = 'GET /units';
const PHOTOS = `GET /unit-groups/${id(1)}/media`;

/** The bodies sent to `METHOD /path`. */
const sent = (key: string): Record<string, unknown>[] =>
    fetchMock.mock.calls
        .filter(([url, init]) => `${init?.method ?? 'GET'} ${String(url).split(PATH)[1]}` === key)
        .map(([, init]) => JSON.parse(String(init?.body ?? 'null')));

beforeEach(() => {
    answers = { [PHOTOS]: ok({ media: [], maxPhotos: 5 }) };
    fetchMock.mockImplementation(async (url: string, init?: RequestInit) => {
        const key = `${init?.method ?? 'GET'} ${String(url).split(PATH)[1]}`;
        return (answers[key] ?? fail(404, 'NOT_FOUND'))();
    });
    vi.stubGlobal('fetch', fetchMock);
});

afterEach(() => {
    vi.unstubAllGlobals();
    vi.clearAllMocks();
    window.location.hash = '';
});

function renderForm(props: Partial<UnitGroupFormProps> = {}) {
    return render(
        <UnitGroupForm
            locale="es"
            accommodationId={LISTING}
            family="COMPLEX"
            unitNoun="CABIN"
            group={null}
            publicationStatus="PUBLISHED"
            knownGroupIds={[id(1)]}
            currency={'ARS' as UnitGroupFormProps['currency']}
            amenities={[]}
            sharedAmenityIds={[]}
            {...props}
        />
    );
}

const field = (name: RegExp | string) => screen.getByRole('textbox', { name });
async function type(name: RegExp, text: string): Promise<void> {
    await userEvent.clear(field(name));
    if (text) await userEvent.type(field(name), text);
}
const save = () => userEvent.click(screen.getByRole('button', { name: 'Guardar cambios' }));

describe('creating a group', () => {
    it('sends what was typed and goes to the page of the new group', async () => {
        answers[CREATE] = ok(saved({ id: id(2) }));
        renderForm();
        expect(screen.getByRole('link', { name: /Todas las cabañas/ })).toHaveAttribute(
            'href',
            `${PAGES}/`
        );

        await type(/^Nombre/, '  Coral ');
        await type(/Precio por noche \(ARS\)/, '70.000,50');
        await type(/Personas, máximo/, '4');
        await type(/^Dormitorios/, '0');
        await type(/^Baños/, '1');
        await userEvent.click(screen.getByRole('button', { name: 'Agregar un tipo de cama' }));
        await userEvent.selectOptions(screen.getByRole('combobox', { name: 'Tipo' }), 'BUNK');
        await type(/^Cantidad$/, '2');
        await type(/Cuántas iguales tenés/, '6');
        await save();

        await waitFor(() => expect(hardNavigate).toHaveBeenCalledTimes(1));
        expect(sent(CREATE)).toEqual([
            {
                name: 'Coral',
                saleMode: 'UNIT',
                bathroomKind: 'PRIVATE',
                price: 70_000.5,
                currency: 'ARS',
                capacity: 4,
                bedrooms: 0,
                bathrooms: 1,
                beds: [{ kind: 'BUNK', count: 2 }],
                unitCount: 6,
                amenityIds: []
            }
        ]);
        expect(UnitGroupCreateHttpBodySchema.safeParse(sent(CREATE)[0]).success).toBe(true);
        expect(hardNavigate).toHaveBeenCalledWith({ href: `${PAGES}/${id(2)}/`, replace: true });
        // The bar stays busy until the next page loads: a second save would create it twice.
        await userEvent.keyboard('{Control>}s{/Control}');
        expect(sent(CREATE)).toHaveLength(1);
    });

    it('needs only a name, and leaves out what is empty', async () => {
        answers[CREATE] = ok(saved({ id: id(2) }));
        renderForm();
        await type(/^Nombre/, 'Loft');
        await save();

        await waitFor(() => expect(sent(CREATE)).toHaveLength(1));
        expect(sent(CREATE)[0]).toEqual({
            name: 'Loft',
            saleMode: 'UNIT',
            bathroomKind: 'PRIVATE',
            currency: 'ARS',
            beds: [],
            unitCount: 1,
            amenityIds: []
        });
    });

    it('marks what is wrong and sends nothing', async () => {
        renderForm();
        await type(/Precio por noche/, 'quince mil');
        await type(/Personas, máximo/, '101');
        await type(/^Dormitorios/, '1,5');
        await type(/Cuántas iguales tenés/, '51');
        await save();

        expect(await screen.findByText('El precio debe ser un número')).toBeInTheDocument();
        expect(screen.getByText('El grupo necesita un nombre')).toBeInTheDocument();
        expect(screen.getByText(/no puede superar las 100/)).toBeInTheDocument();
        expect(screen.getByText(/dormitorios debe ser un número entero/)).toBeInTheDocument();
        expect(screen.getByText(/hasta 50 unidades/)).toBeInTheDocument();
        expect(screen.getByText('Revisá los campos marcados.')).toBeInTheDocument();
        expect(field(/Precio por noche/)).toHaveAttribute('aria-invalid', 'true');
        expect(fetchMock).not.toHaveBeenCalled();
    });

    it.each([
        [/Precio por noche/, '0', 'El precio debe ser mayor a 0'],
        [/Precio por noche/, '-5', 'El precio debe ser mayor a 0'],
        [/Personas, máximo/, '0', 'Tiene que entrar al menos 1 persona']
    ])('does not send %s with "%s" (AC-2.5)', async (name, text, message) => {
        renderForm();
        await type(/^Nombre/, 'Loft');
        await type(name, text);
        await save();

        expect(await screen.findByText(message)).toBeInTheDocument();
        expect(field(name)).toHaveValue(text);
        expect(fetchMock).not.toHaveBeenCalled();
    });

    it.each([
        ['es', '15,000', 'Precio por noche', 'Nombre', '15.000 o 15000,50'],
        ['pt', '15,000', 'Preço por noite', 'Nome', '15.000 ou 15000,50'],
        ['en', '15.000', 'Price per night', 'Name', '15,000 or 15000.50']
    ] as const)('asks how to write a price it cannot tell, in %s', async (locale, text, price, name, example) => {
        renderForm({ locale });
        await type(new RegExp(`^${name}`), 'Loft');
        await type(new RegExp(price), text);
        await userEvent.keyboard('{Control>}s{/Control}');

        expect(await screen.findByText(new RegExp(example))).toBeInTheDocument();
        expect(field(new RegExp(price))).toHaveValue(text);
        expect(field(new RegExp(price))).toHaveAttribute('aria-invalid', 'true');
        expect(fetchMock).not.toHaveBeenCalled();
    });

    it('asks for whole numbers without marks, also in the beds', async () => {
        renderForm();
        await type(/^Nombre/, 'Loft');
        await type(/Personas, máximo/, '1,000');
        await type(/Superficie/, '1,000');
        await userEvent.click(screen.getByRole('button', { name: 'Agregar un tipo de cama' }));
        await type(/^Cantidad$/, '2,000');
        await save();

        expect(await screen.findAllByText(/sin puntos ni comas/)).toHaveLength(3);
        expect(fetchMock).not.toHaveBeenCalled();
    });

    it('finds the group after a lost answer instead of creating it again', async () => {
        answers[CREATE] = fail(503, 'SERVICE_UNAVAILABLE');
        const created = saved({ ...NOTHING, id: id(2), name: 'Loft' });
        // The first one was already there: it is not the one that was sent.
        answers[LIST] = listed([saved({ name: 'Loft', beds: [] }), created]);
        renderForm();
        await type(/^Nombre/, 'Loft');
        await save();

        await waitFor(() =>
            expect(hardNavigate).toHaveBeenCalledWith({
                href: `${PAGES}/${id(2)}/`,
                replace: true
            })
        );
        expect(sent(CREATE)).toHaveLength(1);
    });

    it('looks at the list before trying again, so a slow server does not make it twice', async () => {
        answers[CREATE] = fail(504, 'GATEWAY_TIMEOUT');
        answers[LIST] = listed([]);
        renderForm();
        await type(/^Nombre/, 'Loft');
        await save();
        // It is not there yet, which is not the same as not being made.
        expect(await screen.findByText(/No pudimos confirmar si se guardó/)).toBeInTheDocument();

        const { unitCount: _unitCount, ...body } = sent(CREATE)[0] ?? {};
        const late = saved({
            ...NOTHING,
            ...(body as Partial<OwnerListedUnitGroup>),
            id: id(2)
        });
        answers[LIST] = listed([late]);
        await save();
        await waitFor(() =>
            expect(hardNavigate).toHaveBeenCalledWith({
                href: `${PAGES}/${id(2)}/`,
                replace: true
            })
        );
        expect(sent(CREATE)).toHaveLength(1);
    });

    it('does not make another one when it was changed after the lost answer', async () => {
        answers[CREATE] = fail(504, 'GATEWAY_TIMEOUT');
        answers[LIST] = listed([]);
        renderForm();
        await type(/^Nombre/, 'Loft');
        await save();
        await screen.findByText(/No pudimos confirmar si se guardó/);

        answers[LIST] = listed([saved({ ...NOTHING, name: 'Loft', id: id(2) })]);
        await type(/^Nombre/, 'Loft grande');
        await save();
        expect(await screen.findByText(/ya se había guardado/)).toBeInTheDocument();
        expect(field(/^Nombre/)).toHaveValue('Loft grande');
        expect(sent(CREATE)).toHaveLength(1);
        expect(hardNavigate).not.toHaveBeenCalled();
    });

    it('sends it again when it really was not made', async () => {
        answers[CREATE] = fail(504, 'GATEWAY_TIMEOUT');
        answers[LIST] = listed([]);
        renderForm();
        await type(/^Nombre/, 'Loft');
        await save();
        await screen.findByText(/No pudimos confirmar si se guardó/);

        answers[CREATE] = ok(saved({ id: id(2) }));
        await save();
        await waitFor(() => expect(hardNavigate).toHaveBeenCalledTimes(1));
        expect(sent(CREATE)).toHaveLength(2);
    });

    it('says it does not know when the list cannot be read either', async () => {
        answers[CREATE] = fail(503, 'SERVICE_UNAVAILABLE');
        answers[LIST] = fail(503, 'SERVICE_UNAVAILABLE');
        renderForm();
        await type(/^Nombre/, 'Loft');
        await save();

        expect(await screen.findByText(/Mirá tu lista de cabañas antes/)).toBeInTheDocument();
        expect(field(/^Nombre/)).toHaveValue('Loft');
        expect(hardNavigate).not.toHaveBeenCalled();
    });

    it.each([
        [
            'UNIT_CURRENCY_MISMATCH',
            { currency: 'USD' },
            /Las demás cabañas de tu ficha tienen el precio en USD/
        ],
        ['UNIT_COUNT_EXCEEDED', { max: 300 }, /hasta 300 cabañas en total/],
        ['UNIT_COUNT_EXCEEDED', { max: 50 }, /máximo de grupos de cabañas por ficha: 50/],
        ['BED_SALE_REQUIRES_HOTEL', undefined, /Solo un hotel o un hostel/]
    ])('explains %s %o and keeps what was typed', async (code, details, message) => {
        answers[CREATE] = fail(422, code, details);
        renderForm();
        await type(/^Nombre/, 'Loft');
        await save();

        expect(await screen.findByText(message)).toBeInTheDocument();
        expect(field(/^Nombre/)).toHaveValue('Loft');
    });
});

describe('selling by the bed', () => {
    it('is only for a hotel (AC-2.7), and changes what the price and the number mean', async () => {
        const { unmount } = renderForm();
        expect(screen.queryByText('¿Cómo la vendés?')).not.toBeInTheDocument();
        unmount();

        answers[CREATE] = ok(saved({ id: id(2) }));
        renderForm({ family: 'HOTEL', unitNoun: 'CABIN' });
        expect(field(/^Precio por noche \(ARS\)/)).toBeInTheDocument();
        await userEvent.click(
            within(screen.getByRole('group', { name: '¿Cómo la vendés?' })).getByRole('radio', {
                name: 'Por cama'
            })
        );
        expect(field(/^Precio por cama y por noche \(ARS\)/)).toBeInTheDocument();
        await type(/^Nombre/, 'Dormi');
        await type(/^Cantidad de camas/, '0');
        await save();
        expect(
            await screen.findByText(/La cantidad de camas tiene que ser un número entero/)
        ).toBeInTheDocument();

        await type(/^Cantidad de camas/, '6');
        await save();
        await waitFor(() => expect(sent(CREATE)).toHaveLength(1));
        expect(sent(CREATE)[0]).toMatchObject({ saleMode: 'BED', capacity: 6 });
    });

    it('keeps the numbers and asks to check them, because they mean something else', async () => {
        renderForm({
            family: 'HOTEL',
            group: saved(),
            knownGroupIds: [id(1)]
        });
        const reviews = () => screen.queryAllByText(/^Revisá este/).map((one) => one.textContent);
        expect(reviews()).toEqual([]);

        await userEvent.click(screen.getByRole('radio', { name: 'Por cama' }));
        expect(reviews()).toEqual([
            'Revisá este precio: ahora es el de una cama, no el de la habitación entera.',
            'Revisá este número: ahora cuenta camas, no personas.'
        ]);
        expect(field(/^Precio por cama/)).toHaveValue('70000,5');
        expect(field(/^Precio por cama/)).toHaveAccessibleDescription(/Revisá este precio/);
        expect(field(/^Cantidad de camas/)).toHaveValue('4');

        // What is typed now was typed for this way of selling.
        await type(/^Precio por cama/, '20.000');
        expect(reviews()).toEqual(['Revisá este número: ahora cuenta camas, no personas.']);
        await userEvent.click(screen.getByRole('radio', { name: 'La habitación entera' }));
        expect(reviews()).toEqual([
            'Revisá este precio: ahora es el de la habitación entera, no el de una cama.'
        ]);
        await userEvent.click(screen.getByRole('button', { name: 'Descartar' }));
        expect(reviews()).toEqual([]);
    });

    it('asks to check nothing when nothing was typed', async () => {
        renderForm({ family: 'HOTEL' });
        await userEvent.click(screen.getByRole('radio', { name: 'Por cama' }));
        expect(screen.queryByText(/^Revisá este/)).not.toBeInTheDocument();
    });

    it('never says studio of a room, and says it of a cabin (U9.2)', () => {
        const { unmount } = renderForm({ family: 'HOTEL' });
        expect(document.body.textContent).not.toMatch(/monoambiente|1 dormitorio|MISSING/);
        expect(screen.getByRole('link', { name: /Todas las habitaciones/ })).toBeInTheDocument();
        unmount();

        renderForm();
        expect(screen.getByText('Si es un monoambiente, poné 0.')).toBeInTheDocument();
    });
});

describe('editing a group', () => {
    const editing = { group: saved(), knownGroupIds: [id(1)] };

    it('sends only what changed, null for what was emptied, and the version', async () => {
        answers[UPDATE] = ok(saved({ price: null, description: null, version: 4 }));
        renderForm(editing);
        expect(field(/Precio por noche/)).toHaveValue('70000,5');
        expect(screen.queryByText(/iguales tenés/)).not.toBeInTheDocument();

        await type(/Precio por noche/, '');
        await type(/^Descripción/, '');
        await save();

        await waitFor(() =>
            expect(sent(UPDATE)).toEqual([{ price: null, description: null, version: 3 }])
        );
        expect(UnitGroupPatchHttpBodySchema.safeParse(sent(UPDATE)[0]).success).toBe(true);

        // The next save goes over the version that this one left.
        await type(/Precio por noche/, '19,99');
        await save();
        await waitFor(() => expect(sent(UPDATE)[1]).toEqual({ price: 19.99, version: 4 }));
        expect(hardNavigate).not.toHaveBeenCalled();
    });

    it('keeps what was typed when somebody changed it in another tab, and does not try again (AC-2.11)', async () => {
        answers[UPDATE] = fail(409, 'STALE_VERSION', { currentVersion: 5 });
        renderForm(editing);
        await type(/Precio por noche/, '80.000');
        await save();

        expect(
            await screen.findByText(
                'Alguien cambió esta cabaña en otra pestaña. Actualizá para ver lo último.'
            )
        ).toBeInTheDocument();
        expect(field(/Precio por noche/)).toHaveValue('80.000');
        expect(sent(UPDATE)).toHaveLength(1);
        expect(sent(LIST)).toEqual([]);

        // What this form has as saved is old, so it asks the server for the last one.
        expect(hardNavigate).not.toHaveBeenCalled();
        await userEvent.click(screen.getByRole('button', { name: 'Descartar' }));
        expect(hardNavigate).toHaveBeenCalledWith({ href: `${PAGES}/${id(1)}/`, replace: true });
        expect(field(/Precio por noche/)).not.toHaveValue('70000,5');
    });

    it('does not blame another tab for its own save, when it tries again after a lost answer', async () => {
        answers[UPDATE] = fail(504, 'GATEWAY_TIMEOUT');
        answers[LIST] = listed([saved()]);
        renderForm(editing);
        await type(/Personas, máximo/, '5');
        await save();
        expect(await screen.findByText(/Probá guardar otra vez/)).toBeInTheDocument();

        answers[UPDATE] = fail(409, 'STALE_VERSION', { currentVersion: 4 });
        answers[LIST] = listed([saved({ capacity: 5, version: 4 })]);
        await save();
        await waitFor(() =>
            expect(
                screen.queryByRole('button', { name: 'Guardar cambios' })
            ).not.toBeInTheDocument()
        );
        expect(screen.queryByText(/Alguien cambió/)).not.toBeInTheDocument();
        expect(field(/Personas, máximo/)).toHaveValue('5');
    });

    it('says it with the gender of the word', async () => {
        answers[UPDATE] = fail(409, 'STALE_VERSION', { currentVersion: 5 });
        renderForm({ ...editing, unitNoun: 'APARTMENT' });
        await type(/Personas, máximo/, '5');
        await save();
        expect(await screen.findByText(/Alguien cambió este departamento/)).toBeInTheDocument();
    });

    it('marks what a published group cannot lose', async () => {
        answers[UPDATE] = fail(409, 'PUBLISHED_UNIT_REQUIREMENT', {
            missing: ['price', 'bathrooms']
        });
        renderForm(editing);
        await type(/Precio por noche/, '');
        await type(/^Baños/, '');
        await save();

        expect(await screen.findByText(/Hay cabañas publicadas que necesitan/)).toBeInTheDocument();
        expect(field(/Precio por noche/)).toHaveAttribute('aria-invalid', 'true');
        expect(field(/^Baños/)).toHaveAttribute('aria-invalid', 'true');
        expect(field(/Personas, máximo/)).not.toHaveAttribute('aria-invalid');
        await userEvent.click(screen.getByRole('button', { name: /primer error/ }));
        expect(field(/Precio por noche/)).toHaveFocus();
    });

    it('has no bathrooms of its own when it is shared, and asks how many when it stops being (AC-3.10)', async () => {
        answers[UPDATE] = ok(saved({ bathroomKind: 'SHARED', bathrooms: 0, version: 4 }));
        renderForm(editing);
        await userEvent.click(screen.getByRole('radio', { name: 'Compartido' }));
        expect(screen.queryByRole('textbox', { name: /^Baños/ })).not.toBeInTheDocument();
        expect(screen.getByText('En tu ficha va a decir: Baño compartido.')).toBeInTheDocument();
        await save();
        await waitFor(() =>
            expect(sent(UPDATE)).toEqual([{ bathroomKind: 'SHARED', bathrooms: 0, version: 3 }])
        );

        await userEvent.click(screen.getByRole('radio', { name: 'Propio' }));
        expect(field(/^Baños/)).toHaveValue('');
        await save();
        await waitFor(() =>
            expect(sent(UPDATE)[1]).toEqual({
                bathroomKind: 'PRIVATE',
                bathrooms: null,
                version: 4
            })
        );
    });

    it('loads the page again when the name changed: it is its title', async () => {
        answers[UPDATE] = ok(saved({ name: 'Ceibo', version: 4 }));
        renderForm(editing);
        await type(/^Nombre/, 'Ceibo');
        await save();
        await waitFor(() =>
            expect(hardNavigate).toHaveBeenCalledWith({
                href: `${PAGES}/${id(1)}/`,
                replace: true
            })
        );
    });

    it('does not load the page again while a photo is being uploaded', async () => {
        let finish: (image: unknown) => void = () => {};
        uploadEntityImage.mockReturnValue(
            new Promise((resolve) => {
                finish = resolve;
            })
        );
        answers[UPDATE] = ok(saved({ name: 'Ceibo', version: 4 }));
        answers[PHOTOS.replace('GET', 'POST')] = fail(409, 'CONFLICT');
        renderForm(editing);
        const input = document.querySelector<HTMLInputElement>('input[type="file"]');
        await waitFor(() => expect(input).toBeEnabled());
        await userEvent.upload(
            input as HTMLInputElement,
            new File(['x'], 'a.jpg', { type: 'image/jpeg' })
        );
        await waitFor(() => expect(uploadEntityImage).toHaveBeenCalled());

        await type(/^Nombre/, 'Ceibo');
        await save();

        await waitFor(() =>
            expect(screen.queryByRole('button', { name: 'Guardar cambios' })).toBeNull()
        );
        expect(sent(UPDATE)).toHaveLength(1);
        expect(hardNavigate).not.toHaveBeenCalled();
        finish({ url: 'https://example.com/a.jpg', publicId: 'a', width: 1, height: 1 });
        await waitFor(() => expect(sent(PHOTOS.replace('GET', 'POST'))).toHaveLength(1));
    });

    it('does not cut an upload to discard an old version', async () => {
        let finish: (image: unknown) => void = () => {};
        uploadEntityImage.mockReturnValue(
            new Promise((resolve) => {
                finish = resolve;
            })
        );
        answers[UPDATE] = fail(409, 'STALE_VERSION', { currentVersion: 5 });
        answers[PHOTOS.replace('GET', 'POST')] = fail(409, 'CONFLICT');
        renderForm(editing);
        await type(/Personas, máximo/, '5');
        await save();
        await screen.findByText(/Alguien cambió esta/);
        const input = document.querySelector<HTMLInputElement>('input[type="file"]');
        await waitFor(() => expect(input).toBeEnabled());
        await userEvent.upload(
            input as HTMLInputElement,
            new File(['x'], 'a.jpg', { type: 'image/jpeg' })
        );
        await waitFor(() => expect(uploadEntityImage).toHaveBeenCalled());
        const discard = () => userEvent.click(screen.getByRole('button', { name: 'Descartar' }));

        await discard();
        expect(hardNavigate).not.toHaveBeenCalled();
        expect(addToast).toHaveBeenCalledWith({
            type: 'info',
            message: expect.stringMatching(/^Estamos guardando tus fotos\./)
        });
        expect(field(/Personas, máximo/)).toHaveValue('5');

        finish({ url: 'https://example.com/a.jpg', publicId: 'a', width: 1, height: 1 });
        await waitFor(() => expect(input).toBeEnabled());
        await waitFor(() =>
            expect(screen.getByRole('button', { name: 'Agregar fotos' })).toBeEnabled()
        );
        await discard();
        expect(hardNavigate).toHaveBeenCalledWith({ href: `${PAGES}/${id(1)}/`, replace: true });
    });

    /** Whether the browser would ask before closing the page. */
    const asksToLeave = () =>
        !window.dispatchEvent(new Event('beforeunload', { cancelable: true }));

    it('asks before leaving while a photo is being uploaded', async () => {
        let finish: (image: unknown) => void = () => {};
        uploadEntityImage.mockReturnValue(
            new Promise((resolve) => {
                finish = resolve;
            })
        );
        answers[PHOTOS.replace('GET', 'POST')] = fail(409, 'CONFLICT');
        renderForm(editing);
        const input = document.querySelector<HTMLInputElement>('input[type="file"]');
        await waitFor(() => expect(input).toBeEnabled());
        expect(asksToLeave()).toBe(false);
        await userEvent.upload(
            input as HTMLInputElement,
            new File(['x'], 'a.jpg', { type: 'image/jpeg' })
        );
        await waitFor(() => expect(asksToLeave()).toBe(true));
        finish({ url: 'https://example.com/a.jpg', publicId: 'a', width: 1, height: 1 });
        await waitFor(() => expect(asksToLeave()).toBe(false));
    });

    it('does not lose the name of a unit that is not saved', async () => {
        const unitName = /^Cómo la llamás Coral 1$/;
        answers[UPDATE] = ok(saved({ name: 'Ceibo', version: 4 }));
        renderForm(editing);
        await type(unitName, 'La del río');
        expect(asksToLeave()).toBe(true);
        await type(/^Nombre/, 'Ceibo');
        await save();
        await waitFor(() =>
            expect(screen.queryByRole('button', { name: 'Guardar cambios' })).toBeNull()
        );
        expect(hardNavigate).not.toHaveBeenCalled();

        answers[UPDATE] = fail(409, 'STALE_VERSION', { currentVersion: 6 });
        await type(/Personas, máximo/, '5');
        await save();
        await screen.findByText(/Alguien cambió esta/);
        await userEvent.click(screen.getByRole('button', { name: 'Descartar' }));
        expect(hardNavigate).not.toHaveBeenCalled();
        expect(addToast).toHaveBeenLastCalledWith({
            type: 'info',
            message: expect.stringMatching(/^Hay cambios sin terminar en la lista de cabañas\./)
        });
        expect(field(unitName)).toHaveValue('La del río');
    });

    it('opens at the photos when the list pointed to them', () => {
        window.location.hash = '#photo';
        renderForm(editing);
        expect(document.activeElement).toHaveTextContent(/^Fotos/);
    });

    it('keeps what is typed while it saves, to save it next', async () => {
        let answer: (response: Response) => void = () => {};
        answers[UPDATE] = () =>
            new Promise<Response>((resolve) => {
                answer = resolve;
            });
        renderForm(editing);
        await type(/Personas, máximo/, '5');
        await save();
        await type(/^Dormitorios/, '3');
        answer(ok(saved({ capacity: 5, version: 4 }))());

        await waitFor(() =>
            expect(screen.getByRole('button', { name: 'Guardar cambios' })).toBeEnabled()
        );
        await save();
        await waitFor(() => expect(sent(UPDATE)[1]).toEqual({ bedrooms: 3, version: 4 }));
        expect(field(/Personas, máximo/)).toHaveValue('5');
    });

    it.each([
        ['took it', { capacity: 5, version: 4 }, null],
        ['did not take it', {}, /Probá de nuevo|Intentá de nuevo/],
        ['has the change of somebody else', { capacity: 9, version: 4 }, /Alguien cambió esta/]
    ])('after a lost answer, tells whether the server %s', async (_case, now, message) => {
        answers[UPDATE] = fail(503, 'SERVICE_UNAVAILABLE');
        answers[LIST] = listed([saved(now)]);
        renderForm(editing);
        await type(/Personas, máximo/, '5');
        await save();

        await waitFor(() => expect(sent(LIST)).toHaveLength(1));
        if (message) {
            expect(await screen.findByText(message)).toBeInTheDocument();
        } else {
            await waitFor(() =>
                expect(
                    screen.queryByRole('button', { name: 'Guardar cambios' })
                ).not.toBeInTheDocument()
            );
        }
        expect(field(/Personas, máximo/)).toHaveValue('5');
        expect(sent(UPDATE)).toHaveLength(1);
    });

    it('goes back to what was saved, and has nothing to save then', async () => {
        renderForm(editing);
        expect(screen.queryByRole('button', { name: 'Guardar cambios' })).not.toBeInTheDocument();
        await type(/Precio por noche/, '1');
        await userEvent.click(screen.getByRole('button', { name: 'Descartar' }));
        expect(field(/Precio por noche/)).toHaveValue('70000,5');
        expect(screen.queryByRole('button', { name: 'Guardar cambios' })).not.toBeInTheDocument();
        expect(hardNavigate).not.toHaveBeenCalled();
    });

    it('says the currency of the group, and does not send it', async () => {
        const currency = 'USD' as UnitGroupFormProps['currency'];
        answers[UPDATE] = ok(saved({ currency, price: 90, version: 4 }));
        renderForm({ ...editing, group: saved({ currency }), currency });
        await type(/^Precio por noche \(USD\)/, '90');
        await save();
        await waitFor(() => expect(sent(UPDATE)).toEqual([{ price: 90, version: 3 }]));
    });

    it('opens at the field the list pointed to', () => {
        window.location.hash = '#capacity';
        renderForm(editing);
        expect(field(/Personas, máximo/)).toHaveFocus();
    });
});

it.each(['en', 'pt'] as const)('has every text in %s', (locale) => {
    renderForm({
        locale,
        family: 'HOTEL',
        group: saved({ saleMode: 'BED', bathroomKind: 'SHARED' })
    });
    expect(document.body.textContent).not.toMatch(/MISSING|editor\.form/);
});
