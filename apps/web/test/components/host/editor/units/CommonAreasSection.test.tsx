/**
 * @file CommonAreasSection.test.tsx
 * @description The common areas of a complex or hotel, for their owner (HOS-55, U7.9), over the
 * real requests: only `fetch`, the image upload and the toasts are replaced.
 */

import { type OwnerCommonAreas, OwnerCommonAreasSchema } from '@repo/schemas';
import { fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import {
    CommonAreasSection,
    type CommonAreasSectionProps
} from '@/components/host/editor/units/CommonAreasSection.client';
import type { AccommodationMediaRow } from '@/lib/api/endpoints-protected';

const { addToast, uploadEntityImage } = vi.hoisted(() => ({
    addToast: vi.fn(),
    uploadEntityImage: vi.fn()
}));
vi.mock('@/store/toast-store', () => ({ addToast }));
vi.mock('@/lib/media/upload-entity', () => ({ uploadEntityImage }));
vi.mock('@/lib/media/compress-image', () => ({
    compressImageForUpload: async ({ file }: { file: File }) => ({ file }),
    isCompressionUnavailable: () => false
}));

type Area = OwnerCommonAreas['commonAreas'][number];

const id = (n: number): string => `00000000-0000-4000-8000-${String(n).padStart(12, '0')}`;
const LISTING = id(900);
const PATH = `/api/v1/protected/accommodations/${LISTING}`;
const url = (name: string) => `https://res.cloudinary.com/hospeda/image/upload/v1/${name}`;

const area = (n: number, changes: Partial<Area> = {}): Area => ({
    id: id(n),
    kind: 'POOL',
    name: `Área ${n}`,
    description: null,
    schedule: null,
    isPaidExtra: false,
    sortOrder: n,
    mediaIds: [],
    ...changes
});

const photo = (n: number, changes: Partial<AccommodationMediaRow> = {}): AccommodationMediaRow => ({
    id: id(n),
    url: url(`${n}.jpg`),
    alt: `Foto ${n}`,
    isFeatured: false,
    sortOrder: n,
    state: 'visible',
    moderationState: 'APPROVED',
    ...changes
});

const fetchMock = vi.fn();
let areas: Area[];
let photos: AccommodationMediaRow[];
/** Replaces the server for one `METHOD /path`. */
let answers: Record<string, (body: Record<string, unknown>) => Response | Promise<Response>>;

const ok = (data: unknown) => Response.json({ success: true, data });
const fail = (status: number, code: string) => () =>
    Response.json({ success: false, error: { code, message: 'raw english' } }, { status });
const lost = (): Promise<Response> => Promise.reject(new TypeError('Failed to fetch'));

const bare = ({ mediaIds: _mediaIds, ...rest }: Area) => rest;

/** The API, as far as these routes go. */
function serve(method: string, path: string, body: Record<string, unknown>): Response {
    if (path === '/common-areas' && method === 'GET') {
        return ok(OwnerCommonAreasSchema.parse({ commonAreas: areas }));
    }
    if (path === '/common-areas') {
        const made = area(100 + areas.length, body as Partial<Area>);
        areas = [...areas, made];
        return ok(bare(made));
    }
    const areaId = path.match(/^\/common-areas\/(.+)$/)?.[1];
    if (areaId && method === 'DELETE') {
        areas = areas.filter((one) => one.id !== areaId);
        return ok({ success: true });
    }
    if (areaId) {
        areas = areas.map((one) => (one.id === areaId ? { ...one, ...body } : one));
        return ok(bare(areas.find((one) => one.id === areaId) as Area));
    }
    if (path === '/media?state=visible') return ok({ media: photos });
    const assign = (mediaId: string, target: unknown) => {
        areas = areas.map((one) => ({
            ...one,
            mediaIds: [
                ...one.mediaIds.filter((other) => other !== mediaId),
                ...(one.id === target ? [mediaId] : [])
            ]
        }));
    };
    if (path === '/media') {
        const row = photo(200 + photos.length, { url: body.url as string, alt: 'Foto nueva' });
        photos = [...photos, row];
        assign(row.id, body.commonAreaId);
        return ok({ media: row });
    }
    const mediaId = path.match(/^\/media\/(.+)$/)?.[1];
    if (mediaId) {
        assign(mediaId, body.commonAreaId);
        return ok({ media: photos.find((one) => one.id === mediaId) });
    }
    return fail(404, 'NOT_FOUND')();
}

const calls = (key: string) =>
    fetchMock.mock.calls.filter(
        ([target, init]) => `${init?.method ?? 'GET'} ${String(target).split(PATH)[1]}` === key
    );
const bodies = (key: string) => calls(key).map(([, init]) => JSON.parse(String(init?.body)));
/** Every write, in order. */
const writes = () =>
    fetchMock.mock.calls
        .filter(([, init]) => init?.method && init.method !== 'GET')
        .map(([target, init]) => `${init.method} ${String(target).split(PATH)[1]}`);

beforeEach(() => {
    areas = [
        area(1, { name: 'Pileta', schedule: 'de 9 a 21', isPaidExtra: true, mediaIds: [id(11)] }),
        area(2, { name: 'Quincho', kind: 'BARBECUE', mediaIds: [id(12)] })
    ];
    photos = [photo(10, { isFeatured: true }), photo(11), photo(12), photo(13)];
    answers = {};
    fetchMock.mockImplementation(async (target: string, init?: RequestInit) => {
        const method = init?.method ?? 'GET';
        const path = String(target).split(PATH)[1] ?? '';
        const body = init?.body ? JSON.parse(String(init.body)) : {};
        return answers[`${method} ${path}`]?.(body) ?? serve(method, path, body);
    });
    vi.stubGlobal('fetch', fetchMock);
    uploadEntityImage.mockImplementation(async ({ file }: { file: File }) => ({
        url: url(file.name),
        publicId: file.name,
        width: 1,
        height: 1
    }));
});

afterEach(() => {
    vi.unstubAllGlobals();
    vi.clearAllMocks();
});

const renderSection = (props: Partial<CommonAreasSectionProps> = {}) =>
    render(
        <CommonAreasSection
            locale="es"
            accommodationId={LISTING}
            family="COMPLEX"
            unitNoun="CABIN"
            initialAreas={areas}
            initialPhotos={photos}
            {...props}
        />
    );

const dialog = () => within(screen.getByRole('dialog'));
const click = (name: string | RegExp) => userEvent.click(screen.getByRole('button', { name }));
const save = () => userEvent.click(dialog().getByRole('button', { name: 'Guardar' }));
const name = () => dialog().getByRole('textbox', { name: /^Nombre/ });
const schedule = () => dialog().getByRole('textbox', { name: /^Horario/ });
const check = (alt: string) =>
    dialog().getByRole('checkbox', { name: new RegExp(alt) }) as HTMLInputElement;
const closed = () => waitFor(() => expect(screen.queryByRole('dialog')).toBeNull());
const leaving = () => {
    const event = new Event('beforeunload', { cancelable: true });
    window.dispatchEvent(event);
    return event.defaultPrevented;
};

/** Opens a new area and types a paid one with a schedule. */
async function typeNew(): Promise<void> {
    await click('Agregar área');
    await userEvent.selectOptions(dialog().getByRole('combobox'), 'KITCHEN');
    await userEvent.type(name(), 'Cocina');
    await userEvent.type(schedule(), 'de 8 a 22');
    await userEvent.click(dialog().getByRole('radio', { name: 'Con costo aparte' }));
}

describe('list', () => {
    it('shows photo, name, schedule and whether each area costs extra', () => {
        renderSection();

        const [pool, grill] = screen.getAllByRole('listitem');
        expect(pool).toHaveTextContent('Pileta');
        expect(pool).toHaveTextContent('de 9 a 21');
        expect(pool).toHaveTextContent('Con costo aparte');
        expect(pool?.querySelector('img')?.getAttribute('src')).toContain('11.jpg');
        expect(grill).toHaveTextContent('Incluida');
        expect(screen.getByText('El baño y la cocina compartidos van acá.')).toBeInTheDocument();
    });

    it('shows an empty state without areas', () => {
        renderSection({ initialAreas: [] });

        expect(screen.getByText('Todavía no cargaste áreas comunes.')).toBeInTheDocument();
    });

    it('offers to retry a failed read, without saying the list is empty', async () => {
        renderSection({ initialAreas: null });

        expect(screen.queryByText('Todavía no cargaste áreas comunes.')).toBeNull();
        expect(screen.queryByRole('button', { name: 'Agregar área' })).toBeNull();
        await click(/Reintentar/);
        expect(await screen.findByRole('button', { name: 'Editar Pileta' })).toBeVisible();
    });

    it('offers no more than the limit', () => {
        renderSection({ initialAreas: Array.from({ length: 30 }, (_, n) => area(n + 1)) });

        expect(screen.getByRole('button', { name: 'Agregar área' })).toBeDisabled();
    });
});

describe('create and edit', () => {
    it('creates a paid area with its schedule and photos, touching no unit route', async () => {
        renderSection();

        await typeNew();
        await userEvent.click(check('Foto 13'));
        await save();
        await closed();

        expect(bodies('POST /common-areas')).toEqual([
            {
                kind: 'KITCHEN',
                name: 'Cocina',
                schedule: 'de 8 a 22',
                description: '',
                isPaidExtra: true
            }
        ]);
        expect(writes()).toEqual(['POST /common-areas', `PATCH /media/${id(13)}`]);
        expect(bodies(`PATCH /media/${id(13)}`)).toEqual([{ commonAreaId: id(102) }]);
        expect(screen.getByText('Cocina')).toBeInTheDocument();
        expect(addToast).toHaveBeenCalledWith({
            type: 'success',
            message: 'Listo. Guardamos el área.'
        });
    });

    it('asks for the kind and the name before sending anything', async () => {
        renderSection();

        await click('Agregar área');
        await save();

        expect(dialog().getByText('Elegí qué es.')).toBeInTheDocument();
        expect(dialog().getByText(/Escribí un nombre/)).toBeInTheDocument();
        expect(writes()).toEqual([]);
    });

    it('sends only what changed, and clears an emptied text with null', async () => {
        renderSection();

        await click('Editar Pileta');
        await userEvent.clear(schedule());
        await save();
        await closed();

        expect(bodies(`PATCH /common-areas/${id(1)}`)).toEqual([{ schedule: null }]);
        expect(writes()).toEqual([`PATCH /common-areas/${id(1)}`]);
    });

    it('offers the general gallery without the cover, and moves photos', async () => {
        renderSection();

        await click('Editar Pileta');
        expect(dialog().queryByRole('checkbox', { name: /Foto 10/ })).toBeNull();
        expect(check('Foto 11').checked).toBe(true);
        expect(check('Foto 12').checked).toBe(false);
        expect(dialog().getByText('Está en «Quincho»')).toBeInTheDocument();
        await userEvent.click(check('Foto 11'));
        await userEvent.click(check('Foto 12'));
        await save();
        await closed();

        expect(bodies(`PATCH /media/${id(12)}`)).toEqual([{ commonAreaId: id(1) }]);
        expect(bodies(`PATCH /media/${id(11)}`)).toEqual([{ commonAreaId: null }]);
    });

    it('uploads into the gallery, inside the area when it exists', async () => {
        renderSection();

        await click('Editar Pileta');
        await userEvent.upload(
            dialog().getByLabelText('Subir fotos', { selector: 'input' }),
            new File(['x'], 'nueva.jpg', { type: 'image/jpeg' })
        );
        await waitFor(() => expect(check('Foto nueva').checked).toBe(true));
        await save();
        await closed();

        expect(uploadEntityImage.mock.calls[0]?.[0]).not.toHaveProperty('unitGroupId');
        expect(bodies('POST /media')).toEqual([
            { url: url('nueva.jpg'), publicId: 'nueva.jpg', commonAreaId: id(1) }
        ]);
        expect(writes()).toEqual(['POST /media']);
    });

    it('uploads for a new area to the gallery, and puts it in once the area exists', async () => {
        renderSection();

        await typeNew();
        await userEvent.upload(
            dialog().getByLabelText('Subir fotos', { selector: 'input' }),
            new File(['x'], 'nueva.jpg', { type: 'image/jpeg' })
        );
        await waitFor(() => expect(check('Foto nueva').checked).toBe(true));
        await save();
        await closed();

        expect(bodies('POST /media')[0]).not.toHaveProperty('commonAreaId');
        expect(writes()).toEqual(['POST /media', 'POST /common-areas', `PATCH /media/${id(204)}`]);
    });

    it('reads the gallery again after an upload when it could not be read before', async () => {
        const gallery = 'GET /media?state=visible';
        answers[gallery] = fail(500, 'INTERNAL_ERROR');
        renderSection({ initialPhotos: null });
        const upload = async (name: string) =>
            userEvent.upload(
                dialog().getByLabelText('Subir fotos', { selector: 'input' }),
                new File(['x'], name, { type: 'image/jpeg' })
            );

        await click('Editar Pileta');
        await upload('una.jpg');
        // Still unread: one photo alone would look like the whole gallery.
        await waitFor(() => expect(calls(gallery)).toHaveLength(1));
        expect(dialog().queryAllByRole('checkbox', { name: /Foto/ })).toHaveLength(0);
        expect(dialog().getByRole('button', { name: 'Reintentar' })).toBeInTheDocument();

        delete answers[gallery];
        await upload('dos.jpg');
        await waitFor(() =>
            expect(dialog().getAllByRole('checkbox', { name: /Foto/ })).toHaveLength(5)
        );
    });

    it('does not close, and warns on leaving, while a photo is going up', async () => {
        let finish: (value: unknown) => void = () => {};
        uploadEntityImage.mockReturnValue(new Promise((resolve) => (finish = resolve)));
        renderSection();

        await click('Editar Pileta');
        expect(leaving()).toBe(false);
        await userEvent.upload(
            dialog().getByLabelText('Subir fotos', { selector: 'input' }),
            new File(['x'], 'nueva.jpg', { type: 'image/jpeg' })
        );

        await waitFor(() => expect(leaving()).toBe(true));
        expect(dialog().getByRole('button', { name: 'Cancelar' })).toHaveAttribute(
            'aria-disabled',
            'true'
        );
        expect(dialog().getByRole('button', { name: 'Guardar' })).toBeDisabled();
        await userEvent.keyboard('{Escape}');
        await userEvent.click(dialog().getByRole('button', { name: /Cerrar/ }));
        expect(screen.getByRole('dialog')).toBeInTheDocument();
        finish({ url: url('nueva.jpg'), publicId: 'nueva.jpg', width: 1, height: 1 });
        await waitFor(() => expect(leaving()).toBe(false));
    });

    it('says it cannot tell whether a photo got in when the gallery does not show it', async () => {
        answers['POST /media'] = lost;
        renderSection();

        await click('Editar Pileta');
        await userEvent.upload(
            dialog().getByLabelText('Subir fotos', { selector: 'input' }),
            new File(['x'], 'nueva.jpg', { type: 'image/jpeg' })
        );

        expect(await dialog().findByText(/No pudimos confirmar si «nueva.jpg»/)).toBeVisible();
    });
});

describe('failed and lost writes', () => {
    it('keeps what was typed and chosen after a refusal, and a slip does not close', async () => {
        answers['POST /common-areas'] = fail(400, 'VALIDATION_ERROR');
        renderSection();

        await typeNew();
        await userEvent.click(check('Foto 13'));
        await save();

        await dialog().findByRole('alert');
        expect(name()).toHaveValue('Cocina');
        expect(schedule()).toHaveValue('de 8 a 22');
        expect(dialog().getByRole('radio', { name: 'Con costo aparte' })).toBeChecked();
        expect(check('Foto 13').checked).toBe(true);
        expect(writes()).toEqual(['POST /common-areas']);
        await userEvent.keyboard('{Escape}');
        expect(screen.getByRole('dialog')).toBeInTheDocument();
        expect(addToast).not.toHaveBeenCalled();
    });

    it('locks every field while saving, and gives them back untouched when it fails', async () => {
        let answer: (response: Response) => void = () => {};
        answers['POST /common-areas'] = () => new Promise((resolve) => (answer = resolve));
        renderSection();

        await typeNew();
        await userEvent.click(check('Foto 13'));
        await userEvent.click(schedule());
        fireEvent.submit(schedule().closest('form') as HTMLFormElement);
        await waitFor(() => expect(calls('POST /common-areas')).toHaveLength(1));

        // Focus stays where it was: nothing here is taken out of the tab order.
        expect(schedule()).toHaveFocus();
        const kind = () => dialog().getByRole('combobox');
        const description = () => dialog().getByRole('textbox', { name: /^Descripci/ });
        const radio = (label: string) => dialog().getByRole('radio', { name: label });
        const upload = () => dialog().getByRole('button', { name: 'Subir fotos' });
        const locked = [kind(), radio('Incluida'), radio('Con costo aparte'), check('Foto 13')];
        for (const control of [...locked, upload()]) {
            expect(control).toHaveAttribute('aria-disabled', 'true');
        }
        for (const field of [name(), description(), schedule()]) {
            expect(field).toHaveAttribute('readonly');
        }

        await userEvent.type(name(), ' grande');
        await userEvent.type(description(), 'otra');
        await userEvent.type(schedule(), ' y 23');
        await userEvent.selectOptions(kind(), 'POOL');
        await userEvent.click(radio('Incluida'));
        await userEvent.click(check('Foto 13'));
        await userEvent.click(check('Foto 11'));
        const kept = () => {
            expect(kind()).toHaveValue('KITCHEN');
            expect(name()).toHaveValue('Cocina');
            expect(description()).toHaveValue('');
            expect(schedule()).toHaveValue('de 8 a 22');
            expect(radio('Con costo aparte')).toBeChecked();
            expect(check('Foto 13').checked).toBe(true);
            expect(check('Foto 11').checked).toBe(false);
        };
        kept();

        answer(fail(400, 'VALIDATION_ERROR')());
        await dialog().findByRole('alert');

        kept();
        for (const control of [...locked, upload()]) {
            expect(control).not.toHaveAttribute('aria-disabled');
        }
        await userEvent.type(name(), ' grande');
        expect(name()).toHaveValue('Cocina grande');
    });

    it('does not strip a photo that moved to another area after the form opened', async () => {
        renderSection();

        await click('Editar Pileta');
        areas = areas.map((one) => ({
            ...one,
            mediaIds: one.id === id(2) ? [id(12), id(11)] : []
        }));
        await userEvent.click(check('Foto 11'));
        await save();
        await closed();

        expect(calls(`PATCH /media/${id(11)}`)).toHaveLength(0);
        expect(areas.find((one) => one.id === id(2))?.mediaIds).toContain(id(11));
    });

    it('takes no photo off when it cannot read where they are', async () => {
        answers['GET /common-areas'] = lost;
        renderSection();

        await click('Editar Pileta');
        await userEvent.click(check('Foto 11'));
        await save();

        expect(await dialog().findByText(/no pudimos guardar todas sus fotos/)).toBeVisible();
        expect(writes()).toEqual([]);
        expect(check('Foto 11').checked).toBe(false);
    });

    it('takes a lost creation for made when the list has it, and creates it once', async () => {
        answers['POST /common-areas'] = (body) => {
            serve('POST', '/common-areas', body);
            return lost();
        };
        renderSection();

        await typeNew();
        await save();
        await closed();

        expect(calls('POST /common-areas')).toHaveLength(1);
        expect(areas).toHaveLength(3);
    });

    it('does not take an area another tab added before for the lost one', async () => {
        const twin = area(50, {
            kind: 'KITCHEN',
            name: 'Cocina',
            schedule: 'de 8 a 22',
            isPaidExtra: true,
            description: null
        });
        answers['POST /common-areas'] = lost;
        renderSection();
        areas = [...areas, twin];

        await typeNew();
        await save();

        expect(await dialog().findByText(/No pudimos confirmar si se guardó/)).toBeVisible();
        expect(addToast).not.toHaveBeenCalled();
    });

    it('edits the area that appears late instead of creating a second one', async () => {
        let late: Record<string, unknown> = {};
        answers['POST /common-areas'] = (body) => {
            late = body;
            return lost();
        };
        renderSection();

        await typeNew();
        await save();
        expect(await dialog().findByText(/No pudimos confirmar si se guardó/)).toBeVisible();
        serve('POST', '/common-areas', late);
        await userEvent.type(name(), ' grande');
        await save();
        await closed();

        expect(calls('POST /common-areas')).toHaveLength(1);
        expect(bodies(`PATCH /common-areas/${id(102)}`)).toEqual([{ name: 'Cocina grande' }]);
        expect(areas).toHaveLength(3);
    });

    it('sends nothing when it cannot read the areas first', async () => {
        answers['GET /common-areas'] = lost;
        renderSection();

        await typeNew();
        await save();

        expect(await dialog().findByText(/no guardamos nada/)).toBeVisible();
        expect(writes()).toEqual([]);
    });

    it('sends again a field whose answer got lost, even when put back', async () => {
        answers[`PATCH /common-areas/${id(1)}`] = () => lost();
        renderSection();

        await click('Editar Pileta');
        await userEvent.type(name(), ' nueva');
        await save();
        expect(await dialog().findByText(/No pudimos confirmar si se guardó/)).toBeVisible();
        delete answers[`PATCH /common-areas/${id(1)}`];
        await userEvent.clear(name());
        await userEvent.type(name(), 'Pileta');
        await save();
        await closed();

        expect(bodies(`PATCH /common-areas/${id(1)}`).at(-1)).toEqual({ name: 'Pileta' });
    });

    it('says the area is saved when only a photo failed, and does not create it twice', async () => {
        answers[`PATCH /media/${id(13)}`] = fail(500, 'INTERNAL_ERROR');
        renderSection();

        await typeNew();
        await userEvent.click(check('Foto 13'));
        await save();

        expect(await dialog().findByText(/El área quedó guardada, pero no pudimos/)).toBeVisible();
        expect(screen.getByRole('dialog')).toHaveAccessibleName('Editar área común');
        expect(check('Foto 13').checked).toBe(true);
        delete answers[`PATCH /media/${id(13)}`];
        await save();
        await closed();

        expect(calls('POST /common-areas')).toHaveLength(1);
        expect(calls(`PATCH /common-areas/${id(102)}`)).toHaveLength(0);
        expect(areas.at(-1)?.mediaIds).toEqual([id(13)]);
    });

    it('takes a lost photo change for made when the area shows it', async () => {
        answers[`PATCH /media/${id(13)}`] = (body) => {
            serve('PATCH', `/media/${id(13)}`, body);
            return lost();
        };
        renderSection();

        await click('Editar Pileta');
        await userEvent.click(check('Foto 13'));
        await save();
        await closed();

        expect(calls(`PATCH /media/${id(13)}`)).toHaveLength(1);
    });
});

describe('delete', () => {
    it('warns that the photos stay, deletes, and keeps them in the gallery', async () => {
        renderSection();

        await click('Borrar Pileta');
        const confirm = within(screen.getByRole('alertdialog'));
        expect(confirm.getByText(/Sus fotos no se borran/)).toBeInTheDocument();
        await userEvent.click(confirm.getByRole('button', { name: 'Borrar área' }));

        await waitFor(() =>
            expect(screen.queryByRole('button', { name: 'Editar Pileta' })).toBeNull()
        );
        expect(writes()).toEqual([`DELETE /common-areas/${id(1)}`]);
        await waitFor(() =>
            expect(screen.getByRole('button', { name: 'Agregar área' })).toHaveFocus()
        );
        await click('Editar Quincho');
        expect(check('Foto 11').checked).toBe(false);
    });

    it('does not say it was deleted nor that it was not when nobody answered', async () => {
        answers[`DELETE /common-areas/${id(1)}`] = lost;
        renderSection();

        await click('Borrar Pileta');
        await click('Borrar área');

        expect(await screen.findByText(/No pudimos confirmar si se borró/)).toBeVisible();
        expect(screen.getByRole('button', { name: 'Editar Pileta' })).toBeInTheDocument();
        expect(addToast).not.toHaveBeenCalled();
    });

    it('takes a lost deletion for made when the area is gone', async () => {
        answers[`DELETE /common-areas/${id(1)}`] = () => {
            serve('DELETE', `/common-areas/${id(1)}`, {});
            return lost();
        };
        renderSection();

        await click('Borrar Pileta');
        await click('Borrar área');

        await waitFor(() =>
            expect(addToast).toHaveBeenCalledWith({
                type: 'success',
                message: 'Listo. Borramos el área.'
            })
        );
    });
});
