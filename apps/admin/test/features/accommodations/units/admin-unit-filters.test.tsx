/**
 * HOS-4048: what the panel shows of a complex or hotel by unit group, common area and unit. The
 * gallery filtered by its owner, the occupied days by unit and the category, which is only read.
 */
import {
    type AccommodationFamily,
    AccommodationTypeEnum,
    PermissionEnum,
    PublicationStatusEnum
} from '@repo/schemas';
import { getLocalMonthWindow } from '@repo/utils';
import { fireEvent, screen, waitFor, within } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { filterSectionsByMode } from '@/components/entity-form/utils/section-filter.utils';
import { buildEntityUpdatePayload } from '@/components/entity-pages/utils/build-update-payload';
import { AccommodationFamilyFacts } from '@/features/accommodations/components/AccommodationFamilyFacts';
import { AccommodationOccupancyList } from '@/features/accommodations/components/AccommodationOccupancyList';
import { AccommodationGallery } from '@/features/accommodations/components/gallery/AccommodationGallery';
import { createAccommodationConsolidatedConfig } from '@/features/accommodations/config';
import { renderWithProviders } from '../../../helpers/render-with-providers';
import {
    calls,
    onGet,
    onSend,
    readsOf,
    resetListingNetwork,
    sentWrites
} from './listing-network.harness';
import { buildPhoto } from './photo.fixtures';
import {
    click,
    DRAFT,
    GROUP,
    group,
    ID,
    listed,
    ok,
    PUBLISHED,
    refuse,
    uuid
} from './units-panel.harness';

const { addToast, granted, upload } = vi.hoisted(() => ({
    addToast: vi.fn(),
    granted: new Set<string>(),
    upload: vi.fn()
}));
vi.mock('@/hooks/use-translations', async () => {
    const { useTranslations } = await vi.importActual<typeof import('@repo/i18n')>('@repo/i18n');
    return { useTranslations };
});
vi.mock('@/hooks/use-user-permissions', () => ({
    useHasAllPermissions: (needed: readonly string[]) => needed.every((one) => granted.has(one)),
    useHasPermission: (needed: string) => granted.has(needed)
}));
vi.mock('@/hooks/use-toast', () => ({ useToast: () => ({ addToast }) }));
vi.mock('@/hooks/use-media-upload', () => ({
    useMediaUpload: () => ({ uploadEntityImage: { mutateAsync: upload, isPending: false } })
}));

const POOL = uuid(30);
const pool = {
    id: POOL,
    kind: 'POOL',
    name: 'Pileta',
    description: null,
    schedule: null,
    isPaidExtra: false,
    sortOrder: 0,
    mediaIds: [uuid(41), uuid(43)]
};
const photo = (id: string, alt: string, sortOrder = 0) =>
    buildPhoto({ id, accommodationId: ID, alt, sortOrder });
const general = [
    photo(uuid(40), 'frente', 0),
    photo(uuid(41), 'pileta-dia', 1),
    photo(uuid(42), 'jardin', 2),
    photo(uuid(43), 'pileta-noche', 3)
];
const ofGroup = [photo(uuid(50), 'cama', 0), photo(uuid(51), 'cocina', 1)].map((one) => ({
    ...one,
    unitGroupId: GROUP
}));
const shownPhotos = () =>
    screen
        .getAllByRole('img')
        .map((image) => image.getAttribute('alt'))
        .filter(Boolean);
const done = (message: string) =>
    waitFor(() => expect(addToast).toHaveBeenCalledWith({ message, variant: 'success' }));
const filter = () => screen.getByLabelText('Ver fotos de');
const choose = (id: string) => fireEvent.change(filter(), { target: { value: id } });

beforeEach(() => {
    resetListingNetwork();
    upload.mockReset();
    addToast.mockReset();
    granted.clear();
    for (const one of Object.values(PermissionEnum)) granted.add(one);
    onGet('/units', () => ok(listed));
    onGet('/common-areas', () => ok({ commonAreas: [pool] }));
    onGet('/media', () => ok({ media: general }));
    onGet(`/unit-groups/${GROUP}/media`, () => ok({ media: ofGroup, maxPhotos: 10 }));
});
afterEach(() => vi.unstubAllGlobals());

describe('the gallery by owner', () => {
    async function openGallery(family: AccommodationFamily = 'COMPLEX') {
        const view = renderWithProviders(
            <AccommodationGallery
                accommodationId={ID}
                entityName="Complejo del río"
                family={family}
            />
        );
        await screen.findByAltText('frente');
        return view;
    }

    it('shows only the photos of the group and never offers one as the cover', async () => {
        await openGallery();
        await screen.findByRole('option', { name: 'Cabaña del río' });
        choose(GROUP);

        await screen.findByAltText('cama');
        expect(shownPhotos()).toEqual(['cama', 'cocina']);
        expect(screen.queryByRole('button', { name: 'Hacer portada' })).toBeNull();
        expect(screen.queryByText('Portada')).toBeNull();
        expect(screen.getByText(/todavía no se pueden subir fotos de un grupo/)).toBeVisible();
        expect(document.querySelector('input[type="file"]')).toBeNull();
    });

    it('offers as the cover only the photos that belong to no area', async () => {
        await openGallery();
        await screen.findAllByText('Área: Pileta');
        expect(shownPhotos()).toHaveLength(4);
        expect(screen.getAllByText('Área: Pileta')).toHaveLength(2);
        expect(screen.getAllByRole('button', { name: 'Hacer portada' })).toHaveLength(2);

        choose(POOL);
        await waitFor(() => expect(shownPhotos()).toEqual(['pileta-dia', 'pileta-noche']));
        expect(screen.queryByRole('button', { name: 'Hacer portada' })).toBeNull();
    });

    it('saves the order of a group by its route, and nothing else can be chosen meanwhile', async () => {
        onSend(() => {
            onGet(`/unit-groups/${GROUP}/media`, () =>
                ok({ media: [...ofGroup].reverse(), maxPhotos: 10 })
            );
            return ok({ mediaIds: [uuid(51), uuid(50)] });
        });
        await openGallery();
        await screen.findByRole('option', { name: 'Cabaña del río' });
        choose(GROUP);
        await screen.findByAltText('cama');
        click('Mover después la foto 1');
        expect(filter()).toBeDisabled();
        expect(screen.getByText(/antes de ver otras fotos/)).toBeVisible();

        click('Guardar orden');
        await waitFor(() => expect(filter()).toBeEnabled());
        expect(sentWrites()).toHaveLength(1);
        expect(sentWrites()[0]).toMatchObject({
            call: `PUT /unit-groups/${GROUP}/media/order`,
            body: { mediaIds: [uuid(51), uuid(50)] }
        });
        expect(shownPhotos()).toEqual(['cocina', 'cama']);
    });

    it('saves the order of an area without moving the other photos', async () => {
        onSend(() => ok({ media: general }));
        await openGallery();
        await screen.findByRole('option', { name: 'Pileta' });
        choose(POOL);
        await waitFor(() => expect(shownPhotos()).toHaveLength(2));
        click('Mover antes la foto 2');
        click('Guardar orden');
        await waitFor(() => expect(sentWrites()).toHaveLength(1));
        expect(sentWrites()[0]).toMatchObject({
            call: 'PATCH /media/reorder',
            body: { orderedIds: [uuid(40), uuid(43), uuid(42), uuid(41)] }
        });
    });

    it('saves no order when a photo left the area meanwhile', async () => {
        await openGallery();
        await screen.findByRole('option', { name: 'Pileta' });
        choose(POOL);
        await waitFor(() => expect(shownPhotos()).toHaveLength(2));
        click('Mover antes la foto 2');
        // Somebody else takes one of them out of the area. It is still in the gallery.
        onGet('/common-areas', () => ok({ commonAreas: [{ ...pool, mediaIds: [uuid(43)] }] }));

        click('Guardar orden');

        await waitFor(() => expect(shownPhotos()).toEqual(['pileta-noche']));
        expect(sentWrites()).toHaveLength(0);
    });

    it('reads the order before telling that a lost answer failed', async () => {
        onSend(() => {
            onGet(`/unit-groups/${GROUP}/media`, () =>
                ok({ media: [...ofGroup].reverse(), maxPhotos: 10 })
            );
            return refuse(504, { code: 'SERVICE_UNAVAILABLE' });
        });
        await openGallery();
        await screen.findByRole('option', { name: 'Cabaña del río' });
        choose(GROUP);
        await screen.findByAltText('cama');
        click('Mover después la foto 1');
        click('Guardar orden');
        await done('Guardamos el orden.');
        expect(sentWrites()).toHaveLength(1);
    });

    it('uploads to the area that was chosen, which cannot change until it ends', async () => {
        let finish: (photo: { url: string; publicId: string }) => void = () => undefined;
        upload.mockReturnValue(new Promise((resolve) => (finish = resolve)));
        onSend(() => ok({ media: photo(uuid(44), 'nueva', 4) }));
        const { container } = await openGallery();
        await screen.findByRole('option', { name: 'Pileta' });
        choose(POOL);
        await waitFor(() => expect(shownPhotos()).toHaveLength(2));
        const input = container.querySelector('input[type="file"]');
        if (!input) throw new Error('Missing file input');
        fireEvent.change(input, {
            target: { files: [new File(['x'], 'p.jpg', { type: 'image/jpeg' })] }
        });
        await waitFor(() => expect(upload).toHaveBeenCalledTimes(1));
        expect(filter()).toBeDisabled();

        finish({ url: 'https://res.cloudinary.com/demo/image/upload/n.jpg', publicId: 'n' });
        await waitFor(() => expect(sentWrites()).toHaveLength(1));
        expect(sentWrites()[0]).toMatchObject({
            call: 'POST /media',
            body: { commonAreaId: POOL, publicId: 'n' }
        });
        await waitFor(() => expect(filter()).toBeEnabled());
    });

    it('only shows the photos of a group to who cannot change them', async () => {
        granted.delete(PermissionEnum.ACCOMMODATION_GALLERY_MANAGE);
        await openGallery();
        await screen.findByRole('option', { name: 'Cabaña del río' });
        choose(GROUP);
        await screen.findByAltText('cama');
        expect(screen.queryByRole('button', { name: /Mover|Quitar|Editar/ })).toBeNull();
        expect(screen.getByText(/no tenés permiso para cambiarlas/)).toBeVisible();
    });

    it('is the usual one for a common listing', async () => {
        await openGallery('SINGLE');
        expect(screen.queryByLabelText('Ver fotos de')).toBeNull();
        expect(screen.getAllByRole('button', { name: 'Hacer portada' })).toHaveLength(4);
        expect(calls.map(({ call }) => call)).toEqual(['GET /media?state=visible']);
    });
});

describe('the occupied days by unit', () => {
    const month = getLocalMonthWindow({ instant: new Date() }).monthLabel;
    const day = `${month.slice(0, 8)}10`;
    const occupied = (id: string, unitId: string | null, note: string) => ({
        id,
        accommodationId: ID,
        unitId,
        date: day,
        isBlocked: true,
        source: 'MANUAL',
        externalEventId: null,
        note,
        createdById: null,
        createdAt: '2026-12-01T00:00:00.000Z',
        updatedAt: '2026-12-01T00:00:00.000Z'
    });
    const rowsOf = async () => (await screen.findAllByRole('row')).slice(1);

    beforeEach(() => {
        onGet('/occupancy', () =>
            ok({
                occupancy: [
                    occupied(uuid(60), DRAFT, 'de Uno'),
                    occupied(uuid(61), PUBLISHED, 'de Dos'),
                    occupied(uuid(62), null, 'suelta')
                ]
            })
        );
    });

    it('has a row for each unit of the same day, and keeps the one without a unit', async () => {
        renderWithProviders(
            <AccommodationOccupancyList
                accommodationId={ID}
                family="COMPLEX"
            />
        );
        const rows = await rowsOf();
        expect(rows).toHaveLength(3);
        expect(within(rows[0] as HTMLElement).getByText('Uno (Cabaña del río)')).toBeVisible();
        expect(within(rows[1] as HTMLElement).getByText('Dos (Cabaña del río)')).toBeVisible();
        const loose = within(rows[2] as HTMLElement);
        expect(loose.getByText('suelta')).toBeVisible();
        expect(loose.getByText('Sin unidad asignada')).toBeVisible();

        const [request] = calls.filter(({ call }) => call.includes('/occupancy'));
        expect(request?.call).toMatch(
            new RegExp(`^GET /occupancy\\?from=${month}&to=\\d{4}-\\d{2}-01$`)
        );
    });

    it('shows one unit at a time, and another month', async () => {
        renderWithProviders(
            <AccommodationOccupancyList
                accommodationId={ID}
                family="HOTEL"
            />
        );
        await rowsOf();
        fireEvent.change(screen.getByLabelText('Unidad'), { target: { value: PUBLISHED } });
        expect(await rowsOf()).toHaveLength(1);
        expect(screen.getByText('de Dos')).toBeVisible();

        const before = readsOf('/occupancy');
        click('Mes siguiente');
        await waitFor(() => expect(readsOf('/occupancy')).toBe(before + 1));
    });

    it('never shows the id of a unit that is not listed', async () => {
        onGet('/units', () => ok({ ...listed, groups: [{ ...group, units: [] }] }));
        renderWithProviders(
            <AccommodationOccupancyList
                accommodationId={ID}
                family="COMPLEX"
            />
        );
        await rowsOf();
        expect(screen.getAllByText('Unidad que ya no está en la ficha')).toHaveLength(2);
        expect(document.body.textContent).not.toContain(DRAFT);
    });

    it('asks for a common listing what it always did', async () => {
        renderWithProviders(
            <AccommodationOccupancyList
                accommodationId={ID}
                family="SINGLE"
            />
        );
        expect(await rowsOf()).toHaveLength(3);
        expect(screen.queryByRole('columnheader', { name: 'Unidad' })).toBeNull();
        expect(calls.map(({ call }) => call)).toEqual(['GET /occupancy']);
    });
});

describe('the category of a listing that exists', () => {
    const openFacts = (family: AccommodationFamily, unitNoun: 'CABIN' | 'ROOM' | null) =>
        renderWithProviders(
            <AccommodationFamilyFacts
                accommodationId={ID}
                family={family}
                unitNoun={unitNoun}
                publicationStatus={PublicationStatusEnum.PUBLISHED}
            />
        );

    it('is read only and explains that changing it is a conversion', () => {
        granted.delete(PermissionEnum.ACCOMMODATION_CONVERT);
        openFacts('COMPLEX', 'CABIN');
        const facts = within(screen.getByTestId('accommodation-family'));
        expect(facts.getByText('Complejo')).toBeVisible();
        expect(facts.getByText(/es una conversión/)).toBeVisible();
        expect(facts.queryByRole('link')).toBeNull();
        // The only thing to choose is the word.
        expect(facts.getAllByRole('combobox')).toHaveLength(1);
        expect(facts.queryByRole('option', { name: /Hotel/ })).toBeNull();
    });

    it('links to the conversions only for who can convert', () => {
        openFacts('SINGLE', null);
        expect(screen.getByRole('link', { name: 'Ver las conversiones' })).toHaveAttribute(
            'href',
            '/pendientes/conversiones'
        );
    });

    it('has nothing to choose in a common listing', () => {
        openFacts('SINGLE', null);
        const facts = within(screen.getByTestId('accommodation-family'));
        expect(facts.getByText('Alojamiento')).toBeVisible();
        expect(facts.queryByRole('combobox')).toBeNull();
        expect(facts.queryByRole('button')).toBeNull();
    });

    it('changes the word for the units by its own route', async () => {
        onSend(() => ok({ unitNoun: 'BUNGALOW' }));
        openFacts('COMPLEX', 'CABIN');
        const save = screen.getByRole('button', { name: 'Guardar palabra' });
        expect(save).toBeDisabled();
        fireEvent.change(screen.getByRole('combobox'), { target: { value: 'BUNGALOW' } });
        fireEvent.click(save);
        await done('Guardamos la palabra de las unidades.');
        expect(sentWrites()).toHaveLength(1);
        expect(sentWrites()[0]).toMatchObject({
            call: 'PUT /unit-noun',
            body: { unitNoun: 'BUNGALOW' }
        });
        expect(screen.getByRole('combobox')).toHaveValue('BUNGALOW');
        expect(screen.getByRole('button', { name: 'Guardar palabra' })).toBeDisabled();
    });

    it('only shows the word to who cannot change it', () => {
        granted.delete(PermissionEnum.LISTING_FOREIGN_CONTENT_EDIT);
        openFacts('COMPLEX', 'CABIN');
        expect(screen.queryByRole('combobox')).toBeNull();
        expect(screen.getByText('cabañas')).toBeVisible();
    });

    it('is not a field of the edit, so it never travels', () => {
        const { sections } = createAccommodationConsolidatedConfig((key) => key, [], ID);
        const fieldIds = (mode: 'view' | 'edit') =>
            filterSectionsByMode(sections, mode).flatMap(({ fields }) =>
                fields.map(({ id }) => id)
            );
        expect(fieldIds('view')).toContain('family');
        expect(fieldIds('edit')).not.toContain('family');
        expect(fieldIds('edit')).not.toContain('unitNoun');

        const saved = { name: 'Antes', type: AccommodationTypeEnum.CABIN, family: 'COMPLEX' };
        const { payload } = buildEntityUpdatePayload({
            fieldIds: fieldIds('edit'),
            values: { ...saved, name: 'Después', family: 'SINGLE' },
            initialValues: saved
        });
        expect(payload).toEqual({ name: 'Después' });
    });
});
