/**
 * @file UnitGroupPhotos.test.tsx
 * @description The photos of a unit group (HOS-55, U7.7), over the real requests: only `fetch`, the
 * image itself and the toasts are replaced.
 */

import { OwnerUnitGroupPhotosSchema } from '@repo/schemas';
import { render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import {
    UnitGroupPhotos,
    type UnitGroupPhotosProps
} from '@/components/host/editor/units/UnitGroupPhotos.client';
import { UploadEntityError } from '@/lib/media/upload-entity-error';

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

const id = (n: number): string => `00000000-0000-4000-8000-${String(n).padStart(12, '0')}`;
const LISTING = id(900);
const GROUP = id(1);
const PATH = `/api/v1/protected/accommodations/${LISTING}`;
const PHOTOS = `/unit-groups/${GROUP}/media`;
const LIST = `GET ${PHOTOS}`;
const ADD = `POST ${PHOTOS}`;
const ORDER = `PUT ${PHOTOS}/order`;

const url = (name: string) => `https://res.cloudinary.com/hospeda/image/upload/v1/${name}`;
const photo = (n: number, changes: Record<string, unknown> = {}) => ({
    id: id(n),
    accommodationId: LISTING,
    unitGroupId: GROUP,
    url: url(`${n}.jpg`),
    alt: `Foto de prueba ${n}`,
    moderationState: 'APPROVED',
    state: 'visible',
    isFeatured: false,
    sortOrder: n,
    archivedAt: null,
    createdAt: '2026-12-01T00:00:00.000Z',
    updatedAt: '2026-12-01T00:00:00.000Z',
    deletedAt: null,
    ...changes
});

const fetchMock = vi.fn();
let rows: ReturnType<typeof photo>[];
let maxPhotos: number | null;
let answers: Record<string, () => Response | Promise<Response>>;

const ok = (data: unknown) => Response.json({ success: true, data });
const fail = (status: number, code: string, details?: unknown) => () =>
    Response.json(
        { success: false, error: { code, reason: code, message: 'raw english', details } },
        { status }
    );
const lost = () => Promise.reject(new TypeError('Failed to fetch'));
const limit = () =>
    ({
        limitKey: 'max_photos_per_unit',
        currentCount: 5,
        maxAllowed: 5,
        usagePercent: 100,
        upgradeAudience: 'host'
    }) as const;

const calls = (key: string) =>
    fetchMock.mock.calls.filter(
        ([target, init]) => `${init?.method ?? 'GET'} ${String(target).split(PATH)[1]}` === key
    );
const bodies = (key: string) => calls(key).map(([, init]) => JSON.parse(String(init?.body)));

beforeEach(() => {
    rows = [photo(11), photo(12), photo(13)];
    maxPhotos = 5;
    answers = {
        // Checked by the schema of the API.
        [LIST]: () =>
            ok({
                media: OwnerUnitGroupPhotosSchema.parse({ media: rows, maxPhotos }).media,
                maxPhotos
            }),
        [ADD]: () => {
            const { url: added } = bodies(ADD).at(-1) as { url: string };
            const row = photo(20 + rows.length, { url: added });
            rows = [...rows, row];
            return ok({ media: row });
        }
    };
    fetchMock.mockImplementation(async (target: string, init?: RequestInit) => {
        const key = `${init?.method ?? 'GET'} ${String(target).split(PATH)[1]}`;
        return (answers[key] ?? fail(404, 'NOT_FOUND'))();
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

async function renderPhotos(props: Partial<UnitGroupPhotosProps> = {}) {
    const view = render(
        <UnitGroupPhotos
            locale="es"
            accommodationId={LISTING}
            family="COMPLEX"
            unitNoun="CABIN"
            groupId={GROUP}
            idPrefix="unit-group"
            {...props}
        />
    );
    if (props.groupId !== null) await waitFor(() => expect(calls(LIST).length).toBeGreaterThan(0));
    return view;
}
const input = () => document.querySelector<HTMLInputElement>('input[type="file"]');
const pick = async (...names: string[]) => {
    await waitFor(() => expect(input()).toBeEnabled());
    await userEvent.upload(
        input() as HTMLInputElement,
        names.map((name) => new File(['x'], name, { type: 'image/jpeg' }))
    );
};
const images = () => screen.queryAllByRole('img').map((image) => image.getAttribute('alt'));
const remove = async (position: number) => {
    await waitFor(() => expect(images()).toHaveLength(rows.length));
    const button = screen.getAllByRole('button', { name: 'Eliminar' })[position];
    await waitFor(() => expect(button).toBeEnabled());
    await userEvent.click(button as HTMLElement);
    await userEvent.click(
        within(await screen.findByRole('alertdialog')).getByRole('button', { name: 'Eliminar' })
    );
};
const toasts = () => addToast.mock.calls.map(([toast]) => toast.message);

describe('the photos of a group', () => {
    it('says which one is the cover and how many of the plan are used, with one read', async () => {
        await renderPhotos();

        expect(await screen.findByText('3 de 5 fotos')).toBeInTheDocument();
        expect(images()).toEqual(['Foto de prueba 11', 'Foto de prueba 12', 'Foto de prueba 13']);
        expect(screen.getAllByText('Portada')).toHaveLength(1);
        const [first, second] = screen.getAllByRole('img');
        const cover = screen.getByText('Portada');
        expect(first?.compareDocumentPosition(cover)).toBe(Node.DOCUMENT_POSITION_FOLLOWING);
        expect(second?.compareDocumentPosition(cover)).toBe(Node.DOCUMENT_POSITION_PRECEDING);
        expect(
            screen.getByText(
                'Solo las de esta cabaña. Las de la pileta y el parque van en la sección Fotos. Las iguales comparten estas fotos.'
            )
        ).toBeInTheDocument();
        expect(calls(LIST)).toHaveLength(1);
    });

    it('offers no cover of the listing and no video', async () => {
        await renderPhotos();
        await screen.findByText('3 de 5 fotos');

        expect(screen.queryByRole('button', { name: /como portada/ })).toBeNull();
        expect(screen.queryByText(/video/i)).toBeNull();
        expect(input()?.accept).not.toMatch(/video/);
    });

    it('never shows as visible one that is not approved', async () => {
        rows = [
            photo(11, { moderationState: 'PENDING' }),
            photo(12),
            photo(13, { moderationState: 'REJECTED' })
        ];
        await renderPhotos();
        await screen.findByText('3 de 5 fotos');

        const [first, second, third] = screen.getAllByRole('img');
        const positionOf = (image: Element | undefined, text: string) =>
            image?.compareDocumentPosition(screen.getByText(text));
        expect(positionOf(first, 'En revisión: todavía no se ve')).toBe(4);
        expect(positionOf(second, 'En revisión: todavía no se ve')).toBe(2);
        expect(positionOf(second, 'Portada')).toBe(4);
        expect(positionOf(third, 'Portada')).toBe(2);
        expect(positionOf(third, 'Rechazada: no se ve')).toBe(4);
        // Outside the frame of the image, which cuts what does not fit.
        for (const [index, text] of [
            [0, 'En revisión: todavía no se ve'],
            [1, 'Portada'],
            [2, 'Rechazada: no se ve']
        ] as const) {
            const frame = screen.getAllByRole('img')[index]?.parentElement;
            expect(frame).not.toContainElement(screen.getByText(text));
        }
    });

    it('never writes the number that means no limit', async () => {
        maxPhotos = null;
        await renderPhotos();
        await waitFor(() => expect(images()).toHaveLength(3));

        expect(document.body.textContent).not.toMatch(/2147483647| de \d+ fotos/);
        expect(input()).toBeEnabled();
    });

    it('sends to the plans when the plan has no photos of units', async () => {
        maxPhotos = 0;
        rows = [];
        await renderPhotos();

        expect(await screen.findByRole('link', { name: 'Ver planes' })).toBeInTheDocument();
        expect(screen.queryByRole('button', { name: 'Agregar fotos' })).toBeNull();
        expect(input()).toBeDisabled();
    });

    it('says that they could not be read, and never that there is none', async () => {
        const read = answers[LIST] as () => Response;
        answers[LIST] = fail(500, 'INTERNAL_ERROR');
        await renderPhotos();

        expect(
            await screen.findByText('No pudimos cargar las fotos.', undefined, { timeout: 5000 })
        ).toBeInTheDocument();
        expect(screen.queryByText(/al menos una foto/)).toBeNull();

        answers[LIST] = read;
        await userEvent.click(screen.getByRole('button', { name: /reintentar/i }));
        expect(await screen.findByText('3 de 5 fotos')).toBeInTheDocument();
    });

    it('asks to save a new group first', async () => {
        await renderPhotos({ groupId: null });

        expect(screen.getByText('Guardá primero para sumar fotos.')).toBeInTheDocument();
        expect(screen.getByRole('button', { name: 'Agregar fotos' })).toBeDisabled();
        expect(fetchMock).not.toHaveBeenCalled();
    });

    it('uses the word of the owner and its gender', async () => {
        await renderPhotos({ unitNoun: 'APARTMENT', groupId: null });

        expect(screen.getByText(/^Solo las de este departamento\./)).toBeInTheDocument();
        expect(screen.getByText(/Los iguales comparten/)).toBeInTheDocument();
    });
});

describe('uploading', () => {
    it('sends the photo for the group, and stops asking for one', async () => {
        rows = [];
        const onBusyChange = vi.fn();
        await renderPhotos({ onBusyChange });
        expect(
            await screen.findByText('Para publicar hace falta al menos una foto.')
        ).toBeInTheDocument();

        await pick('frente.jpg');

        await waitFor(() => expect(toasts()).toEqual(['Listo. Subimos la foto.']));
        expect(uploadEntityImage).toHaveBeenCalledExactlyOnceWith(
            expect.objectContaining({
                entityType: 'accommodation',
                entityId: LISTING,
                role: 'gallery',
                unitGroupId: GROUP
            })
        );
        expect(bodies(ADD)).toEqual([{ url: url('frente.jpg'), publicId: 'frente.jpg' }]);
        expect(screen.queryByText(/al menos una foto/)).toBeNull();
        expect(await screen.findByText('1 de 5 fotos')).toBeInTheDocument();
        await waitFor(() =>
            expect(onBusyChange.mock.calls.map(([busy]) => busy)).toEqual(
                expect.arrayContaining([true])
            )
        );
        expect(onBusyChange).toHaveBeenLastCalledWith(false);
    });

    it('says which ones got in when the limit is reached halfway (AC-3.2)', async () => {
        await renderPhotos();
        await screen.findByText('3 de 5 fotos');
        const add = answers[ADD] as () => Response;
        answers[ADD] = () => {
            if (bodies(ADD).length === 1) return add();
            // Another tab took the last place.
            rows = [...rows, photo(40)];
            return fail(403, 'LIMIT_REACHED', limit())();
        };

        await pick('uno.jpg', 'dos.jpg');

        expect(await screen.findByText('Ya en el grupo: uno.jpg.')).toBeInTheDocument();
        expect(screen.getByText('Sin subir: dos.jpg.')).toBeInTheDocument();
        expect(toasts().join()).toMatch(/límite de fotos/);
        expect(toasts().join()).not.toMatch(/raw english/);
        // It reads again, so the photos and the count are the ones of now.
        expect(await screen.findByText('5 de 5 fotos')).toBeInTheDocument();
        expect(
            screen.getByText('Llegaste al tope de tu plan: 5. Para subir otra foto, borrá una.')
        ).toBeInTheDocument();
        expect(screen.queryByRole('button', { name: 'Agregar fotos' })).toBeNull();
    });

    it('stops telling about a batch when the photos change after it', async () => {
        const add = answers[ADD] as () => Response;
        answers[ADD] = () => (bodies(ADD).length === 1 ? add() : fail(409, 'CONFLICT')());
        answers[`DELETE /media/${id(11)}`] = () => {
            rows = rows.slice(1);
            return ok({ success: true });
        };
        await renderPhotos();
        await pick('uno.jpg', 'dos.jpg');
        expect(await screen.findByText('Sin subir: dos.jpg.')).toBeInTheDocument();

        await remove(0);

        await waitFor(() => expect(screen.queryByText('Sin subir: dos.jpg.')).toBeNull());
    });

    it('explains the limit in full also when the upload itself is refused', async () => {
        uploadEntityImage.mockRejectedValue(
            new UploadEntityError({
                message: 'raw english',
                code: 'LIMIT_REACHED',
                status: 403,
                details: limit()
            })
        );
        await renderPhotos();

        await pick('uno.jpg', 'dos.jpg');

        expect(await screen.findByText('Sin subir: uno.jpg y dos.jpg.')).toBeInTheDocument();
        expect(uploadEntityImage).toHaveBeenCalledTimes(1);
        expect(bodies(ADD)).toEqual([]);
        await waitFor(() =>
            expect(addToast).toHaveBeenCalledWith(
                expect.objectContaining({
                    type: 'error',
                    action: expect.objectContaining({ href: expect.any(String) })
                })
            )
        );
    });

    it('finds the photo after a lost answer instead of sending it again', async () => {
        const add = answers[ADD] as () => Response;
        answers[ADD] = () => {
            add();
            return lost();
        };
        await renderPhotos();

        await pick('frente.jpg');

        await waitFor(() => expect(toasts()).toEqual(['Listo. Subimos la foto.']));
        expect(bodies(ADD)).toHaveLength(1);
        expect(await screen.findByText('4 de 5 fotos')).toBeInTheDocument();
    });

    it('says it does not know when the photo is not there after a lost answer', async () => {
        answers[ADD] = lost;
        await renderPhotos();

        await pick('uno.jpg', 'dos.jpg');

        expect(await screen.findByText('Sin confirmar: uno.jpg y dos.jpg.')).toBeInTheDocument();
        expect(bodies(ADD)).toHaveLength(2);
        expect(toasts()[0]).toMatch(/^No pudimos confirmar si la foto se subió\./);
    });
});

describe('changing them', () => {
    const DELETE = `DELETE /media/${id(11)}`;

    it('makes the next one the cover when the first is deleted', async () => {
        answers[DELETE] = () => {
            rows = rows.slice(1);
            return ok({ success: true });
        };
        await renderPhotos();

        await remove(0);

        await waitFor(() => expect(toasts()).toEqual(['Listo. Borramos la foto.']));
        expect(images()).toEqual(['Foto de prueba 12', 'Foto de prueba 13']);
        expect(screen.getAllByText('Portada')).toHaveLength(1);
        // The photo that took its place has the focus, not the top of the page.
        await waitFor(() =>
            expect(document.activeElement).toBe(
                screen.getAllByRole('button', { name: 'Eliminar' })[0]
            )
        );
    });

    it('leaves the focus on the button that adds photos after deleting the only one', async () => {
        rows = [photo(11)];
        answers[DELETE] = () => {
            rows = [];
            return ok({ success: true });
        };
        await renderPhotos();

        await remove(0);

        await waitFor(() =>
            expect(document.activeElement).toBe(
                screen.getByRole('button', { name: 'Agregar fotos' })
            )
        );
    });

    it('explains why the last photo of a published group stays', async () => {
        rows = [photo(11)];
        answers[DELETE] = fail(409, 'PUBLISHED_UNIT_REQUIREMENT', { missing: ['photo'] });
        await renderPhotos();

        await remove(0);

        expect(
            await screen.findByText(
                'Para seguir publicadas, tus cabañas necesitan al menos una foto. Subí otra antes de borrar esta.'
            )
        ).toBeInTheDocument();
        expect(images()).toEqual(['Foto de prueba 11']);
    });

    it('does not complain about a photo that was already gone', async () => {
        answers[DELETE] = () => {
            rows = rows.slice(1);
            return fail(404, 'NOT_FOUND')();
        };
        await renderPhotos();

        await remove(0);

        await waitFor(() => expect(toasts()).toEqual(['Listo. Borramos la foto.']));
        expect(images()).toHaveLength(2);
    });

    const moveFirstDown = async () => {
        const button = await screen.findByRole('button', { name: /Mover foto 1 .*abajo/ });
        await waitFor(() => expect(button).toBeEnabled());
        await userEvent.click(button);
    };
    const NEW_ORDER = [id(12), id(11), id(13)];

    it('changes the order with buttons, and the cover with it', async () => {
        answers[ORDER] = () => ok({ mediaIds: NEW_ORDER });
        await renderPhotos();

        await moveFirstDown();

        await waitFor(() => expect(toasts()).toEqual(['Listo. Guardamos el orden.']));
        expect(bodies(ORDER)).toEqual([{ mediaIds: NEW_ORDER }]);
        expect(images()).toEqual(['Foto de prueba 12', 'Foto de prueba 11', 'Foto de prueba 13']);
        // The same photo keeps the focus, to go on moving it.
        await waitFor(() =>
            expect(document.activeElement).toBe(
                screen.getByRole('button', { name: /Mover foto 2 .*abajo/ })
            )
        );
    });

    it('shows the photos of now when they changed in another tab', async () => {
        answers[ORDER] = () => {
            rows = [photo(11), photo(12), photo(14)];
            return fail(400, 'VALIDATION_ERROR')();
        };
        await renderPhotos();

        await moveFirstDown();

        await waitFor(() => expect(toasts()[0]).toMatch(/^Las fotos cambiaron en otra pestaña\./));
        await waitFor(() =>
            expect(images()).toEqual([
                'Foto de prueba 11',
                'Foto de prueba 12',
                'Foto de prueba 14'
            ])
        );
    });

    it('says it does not know after a lost answer, and does not send the order again', async () => {
        answers[ORDER] = lost;
        await renderPhotos();

        await moveFirstDown();

        await waitFor(() =>
            expect(toasts()).toEqual([
                'No pudimos confirmar si el cambio se guardó. Actualizá la página para ver cómo quedaron las fotos.'
            ])
        );
        expect(bodies(ORDER)).toHaveLength(1);
        await waitFor(() => expect(images()[0]).toBe('Foto de prueba 11'));
    });
});
