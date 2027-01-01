/**
 * HOS-4048: the common areas of a complex in the panel. What the API refuses is told with what to
 * do, and an answer that got lost never makes the change twice.
 */
import { PermissionEnum, PublicationStatusEnum } from '@repo/schemas';
import { QueryClientProvider } from '@tanstack/react-query';
import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { CommonAreasPanel } from '@/features/accommodations/components/units/CommonAreasPanel';
import { createTestQueryClient } from '../../../helpers/create-test-query-client';
import { onGet, onSend, readsOf, resetListingNetwork, sentWrites } from './listing-network.harness';
import { click, ID, inDialog, ok, refuse, submit, type, uuid } from './units-panel.harness';

const { addToast, granted } = vi.hoisted(() => ({
    addToast: vi.fn(),
    granted: new Set<string>()
}));
vi.mock('@/hooks/use-translations', async () => {
    const { useTranslations } = await vi.importActual<typeof import('@repo/i18n')>('@repo/i18n');
    return { useTranslations };
});
vi.mock('@/hooks/use-toast', () => ({ useToast: () => ({ addToast }) }));
vi.mock('@/hooks/use-user-permissions', () => ({
    useHasAllPermissions: (needed: readonly string[]) => needed.every((one) => granted.has(one))
}));

const POOL = uuid(30);
const pool = {
    id: POOL,
    kind: 'POOL',
    name: 'Pileta grande',
    description: null,
    schedule: 'De 9 a 21',
    isPaidExtra: false,
    sortOrder: 0,
    mediaIds: [uuid(40), uuid(41)]
};
const grill = {
    ...pool,
    id: uuid(31),
    kind: 'BARBECUE',
    name: 'Quincho',
    schedule: null,
    mediaIds: []
};
const listing =
    (...commonAreas: readonly unknown[]) =>
    () =>
        ok({ commonAreas });
const done = (message: string) =>
    waitFor(() => expect(addToast).toHaveBeenCalledWith({ message, variant: 'success' }));

async function open({
    family = 'COMPLEX',
    publicationStatus = PublicationStatusEnum.PUBLISHED
}: {
    readonly family?: 'SINGLE' | 'COMPLEX';
    readonly publicationStatus?: PublicationStatusEnum;
} = {}) {
    render(
        <QueryClientProvider client={createTestQueryClient()}>
            <CommonAreasPanel
                accommodationId={ID}
                family={family}
                publicationStatus={publicationStatus}
            />
        </QueryClientProvider>
    );
    if (family !== 'SINGLE') await screen.findByText('Áreas comunes');
}

/** Fills the form of a new area. */
function fillGrill(): void {
    fireEvent.change(inDialog().getByLabelText('Qué es'), { target: { value: 'BARBECUE' } });
    type('Nombre', 'Quincho');
}

beforeEach(() => {
    resetListingNetwork();
    addToast.mockReset();
    granted.clear();
    granted.add(PermissionEnum.ACCOMMODATION_UPDATE_ANY);
    granted.add(PermissionEnum.LISTING_FOREIGN_CONTENT_EDIT);
    onGet('/common-areas', listing(pool));
});
afterEach(() => vi.unstubAllGlobals());

describe('the list', () => {
    it('tells each area with its schedule, its price and its photos', async () => {
        await open();
        expect(screen.getByText('Pileta grande')).toBeInTheDocument();
        expect(screen.getByText('Incluida')).toBeInTheDocument();
        expect(screen.getByText('Horario: De 9 a 21 · 2 fotos')).toBeInTheDocument();
    });

    it('asks nothing for a common listing', async () => {
        await open({ family: 'SINGLE' });
        expect(screen.getByText(/no tiene áreas comunes/)).toBeInTheDocument();
        expect(fetch).not.toHaveBeenCalled();
    });

    it.each([
        PermissionEnum.ACCOMMODATION_UPDATE_ANY,
        PermissionEnum.LISTING_FOREIGN_CONTENT_EDIT
    ])('is read only without %s', async (missing) => {
        granted.delete(missing);
        await open();
        expect(screen.getByText(/no tenés permiso para cambiarlas/)).toBeInTheDocument();
        expect(screen.queryByRole('button', { name: 'Agregar área' })).toBeNull();
        expect(screen.queryByRole('button', { name: /Editar|Eliminar/ })).toBeNull();
    });

    it('offers to read it again when it fails', async () => {
        onGet('/common-areas', () => refuse(500, { code: 'INTERNAL_ERROR' }));
        render(
            <QueryClientProvider client={createTestQueryClient()}>
                <CommonAreasPanel
                    accommodationId={ID}
                    family="HOTEL"
                    publicationStatus={PublicationStatusEnum.PUBLISHED}
                />
            </QueryClientProvider>
        );
        expect(await screen.findByText('No pudimos cargar las áreas comunes.')).toBeInTheDocument();
    });
});

describe('a new area', () => {
    it('is sent once with the reason, whatever the clicks', async () => {
        onSend(() => {
            onGet('/common-areas', listing(pool, grill));
            return ok(grill);
        });
        await open();
        fireEvent.change(screen.getByLabelText(/motivo/i), {
            target: { value: 'Lo pidio el dueno' }
        });
        click('Agregar área');
        fillGrill();
        const form = screen.getByRole('dialog').querySelector('form');
        if (!form) throw new Error('Missing form');
        for (let click = 0; click < 3; click += 1) fireEvent.submit(form);

        await done('Creamos el área.');
        expect(sentWrites()).toHaveLength(1);
        expect(sentWrites()[0]).toMatchObject({
            call: 'POST /common-areas',
            body: { kind: 'BARBECUE', name: 'Quincho', isPaidExtra: false }
        });
        expect(sentWrites()[0]?.reason).toContain('pidio');
        expect(await screen.findByText('Quincho')).toBeInTheDocument();
    });

    it('is not sent with what is missing, which is told in its field', async () => {
        await open();
        click('Agregar área');
        submit();
        expect(await inDialog().findByText('Revisá los campos marcados.')).toBeInTheDocument();
        expect(inDialog().getByLabelText('Nombre')).toHaveAttribute('aria-invalid', 'true');
        expect(inDialog().getByLabelText('Qué es')).toHaveAttribute('aria-invalid', 'true');
        expect(sentWrites()).toHaveLength(0);
    });

    it('is told as created when its answer got lost but the list has it', async () => {
        onSend(() => {
            onGet('/common-areas', listing(pool, grill));
            return refuse(504, { code: 'SERVICE_UNAVAILABLE' });
        });
        await open();
        click('Agregar área');
        fillGrill();
        submit();
        await done('Creamos el área.');
        expect(sentWrites()).toHaveLength(1);
    });

    it('is looked for before trying again', async () => {
        onSend(() => refuse(504, { code: 'SERVICE_UNAVAILABLE' }));
        await open();
        click('Agregar área');
        fillGrill();
        submit();
        await inDialog().findByText(/No pudimos confirmar/);

        // It arrived late.
        onGet('/common-areas', listing(pool, grill));
        submit();
        await done('Creamos el área.');
        expect(sentWrites()).toHaveLength(1);
    });

    it('is not taken for an equal one that somebody added after the list was shown', async () => {
        onSend(
            () => refuse(500, { code: 'INTERNAL_ERROR' }),
            () => ok({ ...grill, id: uuid(32) })
        );
        await open();
        click('Agregar área');
        fillGrill();
        onGet('/common-areas', listing(pool, grill));
        submit();

        await inDialog().findByText(/no cambió nada/);
        submit();
        await done('Creamos el área.');
        expect(sentWrites()).toHaveLength(2);
    });
});

describe('an edit', () => {
    async function rename(name = 'Pileta chica') {
        await open();
        click('Editar Pileta grande');
        type('Nombre', name);
        submit();
    }

    it('sends only what changed', async () => {
        onSend(() => ok({ ...pool, name: 'Pileta chica' }));
        await rename();
        await done('Guardamos los cambios del área.');
        expect(sentWrites()[0]).toMatchObject({
            call: `PATCH /common-areas/${POOL}`,
            body: { name: 'Pileta chica' }
        });
    });

    it.each([
        [404, 'NOT_FOUND', /ya no existen/],
        [403, 'FORBIDDEN', /pedile el permiso/]
    ])('tells what to do about a %i', async (status, code, message) => {
        onSend(() => refuse(status, { code }));
        await rename();
        expect(await inDialog().findByText(message)).toBeInTheDocument();
        expect(addToast).not.toHaveBeenCalled();
    });

    it('marks the field of a 422', async () => {
        onSend(() =>
            refuse(422, {
                code: 'VALIDATION_ERROR',
                details: [{ field: 'name', messageKey: 'zodError.common.invalid' }]
            })
        );
        await rename();
        expect(await inDialog().findByRole('alert')).toBeInTheDocument();
        expect(inDialog().getByLabelText('Nombre')).toHaveValue('Pileta chica');
    });

    it('opens the last version after a 409', async () => {
        onSend(() => refuse(409, { code: 'STALE_VERSION', details: { currentVersion: 2 } }));
        await rename();
        await inDialog().findByText(/Alguien cambió esta área/);
        expect(inDialog().getByRole('button', { name: 'Guardar' })).toBeDisabled();

        onGet('/common-areas', listing({ ...pool, name: 'Pileta nueva' }));
        fireEvent.click(inDialog().getByRole('button', { name: 'Cargar la última versión' }));
        await waitFor(() =>
            expect(inDialog().getByLabelText('Nombre')).toHaveValue('Pileta nueva')
        );
    });

    it('cannot be cancelled while it is being saved', async () => {
        let finish: (response: Response) => void = () => undefined;
        onSend(() => new Promise<Response>((resolve) => (finish = resolve)));
        await rename();
        await waitFor(() =>
            expect(inDialog().getByRole('button', { name: 'Cancelar' })).toBeDisabled()
        );
        finish(ok({ ...pool, name: 'Pileta chica' }));
        await done('Guardamos los cambios del área.');
    });
});

describe('a deletion', () => {
    it('says before that the photos stay in the general gallery', async () => {
        onSend(() => {
            onGet('/common-areas', listing());
            return ok({ success: true, deletedAt: null });
        });
        await open();
        click('Eliminar Pileta grande');
        expect(
            inDialog().getByText(/Sus 2 fotos no se borran: quedan en la galería general/)
        ).toBeInTheDocument();
        const confirm = inDialog().getByRole('button', { name: 'Eliminar' });
        fireEvent.click(confirm);
        fireEvent.click(confirm);
        await done('Eliminamos el área.');
        expect(sentWrites().map(({ call }) => call)).toEqual([`DELETE /common-areas/${POOL}`]);
        expect(await screen.findByText(/todavía no tiene áreas comunes/)).toBeInTheDocument();
    });

    it('is told as made when its answer got lost but the area is gone', async () => {
        onSend(() => {
            onGet('/common-areas', listing());
            return refuse(502, { code: 'SERVICE_UNAVAILABLE' });
        });
        await open();
        click('Eliminar Pileta grande');
        const before = readsOf('/common-areas');
        submit('Eliminar');
        await done('Eliminamos el área.');
        expect(readsOf('/common-areas')).toBeGreaterThan(before);
    });
});
