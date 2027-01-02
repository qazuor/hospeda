/**
 * What happens to a plan when its conversion or its listings change while somebody edits it
 * (HOS-55, U13.14).
 */
import { type ConversionPlan, ConversionPlanSchema } from '@repo/schemas';
import { onlineManager } from '@tanstack/react-query';
import { fireEvent, screen, waitFor, within } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { accommodationUnitsQueryKeys } from '@/features/accommodations/hooks/useAccommodationUnits';
import { createTestQueryClient } from '../../helpers/create-test-query-client';
import {
    conversion,
    EXISTING_GROUP,
    groupId,
    photoId,
    proposal,
    proposalToExisting,
    SECOND,
    TARGET,
    THIRD,
    uuid
} from './conversion.fixtures';
import {
    change,
    click,
    network,
    open,
    refuse,
    resetNetwork,
    saves,
    units
} from './conversion.harness';

vi.unmock('@/hooks/use-translations');

const addToast = vi.hoisted(() => vi.fn());
vi.mock('@/hooks/use-toast', () => ({ useToast: () => ({ addToast }) }));

const SAVE = 'Guardar plan';
const RELOAD = 'Cargar la última versión';
const UNIT = 'Nombre de la unidad de Cabaña Timbó';
const THEIRS = '2026-12-21T10:00:00.000Z';
const NEW_PHOTO = photoId(2, 2);
const NEW_GROUP = uuid(45);

beforeEach(() => {
    addToast.mockReset();
    resetNetwork();
});
afterEach(() => onlineManager.setOnline(true));

const isSaved = () =>
    waitFor(() =>
        expect(addToast).toHaveBeenCalledWith({ message: 'Plan guardado.', variant: 'success' })
    );
const sentPlan = (): ConversionPlan =>
    ConversionPlanSchema.parse((network.sent.at(-1)?.body as { plan: unknown }).plan);
const refuseWith = (...reasons: readonly string[]) =>
    refuse(422, {
        code: 'CONVERSION_PLAN_INVALID',
        reason: 'CONVERSION_PLAN_INVALID',
        details: { problems: reasons.map((reason) => ({ reason, ids: [] })) }
    });
const withPhoto = (): ConversionPlan =>
    ConversionPlanSchema.parse({
        ...proposal(),
        photos: [
            ...proposal().photos,
            { destination: 'GROUP', photoId: NEW_PHOTO, groupId: groupId(2) }
        ]
    });
const existing = (overrides: object = {}) => {
    const { listings } = conversion();
    return conversion({
        listings: listings.map((one) => (one.isTarget ? { ...one, family: 'COMPLEX' } : one)),
        proposal: proposalToExisting(),
        ...overrides
    });
};
/** Somebody uploads a photo to the second listing. */
const upload = () => {
    network.uploads = { [SECOND]: [NEW_PHOTO] };
    network.details = [conversion({ proposal: withPhoto() })];
};

describe('loading the last version', () => {
    it('keeps the cover another person chose, which was not approved when this one opened', async () => {
        network.photos = { [photoId(1, 2)]: { moderationState: 'PENDING' } };
        await open();
        const theirs = { ...proposal(), coverPhotoId: photoId(1, 2) };
        network.photos = {};
        network.details = [conversion({ status: 'PREPARED', preparedAt: THEIRS, plan: theirs })];
        click(SAVE);
        fireEvent.click(await screen.findByRole('button', { name: RELOAD }));
        expect(await screen.findByLabelText('Portada: Foto 2 de Cabaña Ceibo')).toBeChecked();
        network.writes.push(saves());
        click(SAVE);
        await isSaved();
        expect(sentPlan()).toEqual(theirs);
    });

    it('keeps an origin in the group another person made in the complex', async () => {
        network.details = [existing()];
        await open();
        const [first] = units.groups;
        network.units = {
            ...units,
            groups: [
                ...units.groups,
                { ...first, id: NEW_GROUP, name: 'Cabañas nuevas', units: [] }
            ]
        };
        const base = proposalToExisting();
        const theirs = {
            ...base,
            groups: base.groups.slice(0, 1),
            units: base.units.map((one) =>
                one.sourceListingId === THIRD ? { ...one, groupId: NEW_GROUP } : one
            ),
            amenities: base.amenities.slice(0, 1),
            photos: [base.photos[0], { destination: 'GENERAL', photoId: photoId(3, 1) }],
            existingGroupIds: [NEW_GROUP]
        };
        network.details = [existing({ status: 'PREPARED', preparedAt: THEIRS, plan: theirs })];
        click(SAVE);
        fireEvent.click(await screen.findByRole('button', { name: RELOAD }));
        expect(await screen.findByRole('article', { name: 'Cabañas nuevas' })).toBeVisible();
        expect(screen.getByLabelText('Grupo de Cabaña Sauce')).toHaveValue(NEW_GROUP);
    });

    it.each([
        ['the conversion', /\/conversions\/[^/]+$/],
        ['a listing', new RegExp(`${THIRD}$`)],
        ['the units of the target', /\/units$/]
    ])('keeps what was written when %s cannot be read, and tries again', async (_name, path) => {
        network.details = [existing()];
        await open();
        change(UNIT, 'Timbó');
        network.details = [
            existing({ status: 'PREPARED', preparedAt: THEIRS, plan: proposalToExisting() })
        ];
        click(SAVE);
        const reload = await screen.findByRole('button', { name: RELOAD });
        network.onRead = (pathname) => (path.test(pathname) ? refuse(500, {}) : null);
        fireEvent.click(reload);
        expect(await screen.findByText(/No se pudo leer/)).toBeVisible();
        expect(screen.getByLabelText(UNIT)).toHaveValue('Timbó');
        expect(screen.getByRole('button', { name: SAVE })).toBeDisabled();

        network.onRead = () => null;
        network.reads = [];
        click(RELOAD);
        await waitFor(() => expect(screen.getByLabelText(UNIT)).toHaveValue('Cabaña Timbó'));
        expect(await screen.findByRole('button', { name: SAVE })).toBeEnabled();
        // What the first attempt read is not asked again.
        if (_name === 'the units of the target') {
            expect(network.reads.filter((read) => read.endsWith('/media'))).toEqual([]);
        }
    });

    it('does not wait for a connection that is not there', async () => {
        await open();
        network.details = [
            conversion({ status: 'PREPARED', preparedAt: THEIRS, plan: withPhoto() })
        ];
        click(SAVE);
        const reload = await screen.findByRole('button', { name: RELOAD });
        onlineManager.setOnline(false);
        fireEvent.click(reload);
        expect(await screen.findByText(/No se pudo leer/)).toBeVisible();
    });
});

describe('opening it again', () => {
    it('says that it cannot be prepared when nobody can read the proposal', async () => {
        network.details = [conversion({ proposal: { family: 'COMPLEX' } })];
        await open({ hasEditor: false });
        expect(await screen.findByText(/no permiten preparar un plan/)).toBeVisible();
        expect(screen.queryByText(/^Cargando/)).toBeNull();
    });

    it('does not use what was read on another visit', async () => {
        network.photos = { [photoId(1, 2)]: { moderationState: 'PENDING' } };
        const { client, unmount } = await open();
        unmount();
        network.photos = {};
        network.details = [
            conversion({
                status: 'PREPARED',
                preparedAt: THEIRS,
                plan: { ...proposal(), coverPhotoId: photoId(1, 2) }
            })
        ];
        await open({ client });
        expect(screen.getByLabelText('Portada: Foto 2 de Cabaña Ceibo')).toBeChecked();
    });

    it('opens nothing old when the conversion cannot be read', async () => {
        const { client, unmount } = await open();
        unmount();
        network.onRead = () => refuse(500, {});
        await open({ client, hasEditor: false });
        expect(await screen.findByRole('alert')).toHaveTextContent('No se pudo leer');
        expect(screen.queryByRole('button', { name: SAVE })).toBeNull();
    });

    it('reads the units again although another screen had just read them', async () => {
        network.details = [existing()];
        const client = createTestQueryClient();
        client.setDefaultOptions({ queries: { retry: false, staleTime: 300_000 } });
        client.setQueryData(accommodationUnitsQueryKeys.all(TARGET), { ...units, groups: [] });
        await open({ client });
        expect(screen.getByRole('article', { name: 'Cabañas grandes' })).toBeVisible();
    });
});

describe('a listing that changes while the plan is written', () => {
    it.each([
        'PHOTO_WITHOUT_DESTINATION',
        'A_REASON_NOBODY_KNOWS'
    ])('shows the new photo and keeps what was written after %s', async (reason) => {
        await open();
        change('Grupo de Cabaña Sauce', groupId(2));
        change(UNIT, 'Timbó');
        network.writes.push(() => {
            upload();
            return refuseWith(reason);
        });
        click(SAVE);
        expect(await screen.findByText(/sin perder lo que escribiste/)).toBeVisible();
        const photo = screen.getByText(/Foto 2 de Cabaña Timbó/);
        expect(within(photo).getByText('Cambió')).toBeVisible();
        expect(screen.getAllByText('Cambió')).toHaveLength(1);
        expect(screen.getByLabelText(UNIT)).toHaveValue('Timbó');

        change('Destino de: Foto 2 de Cabaña Timbó', 'GENERAL');
        network.writes.push(saves());
        click(SAVE);
        await isSaved();
        const plan = sentPlan();
        expect(plan.groups.map(({ id }) => id)).toEqual([groupId(1), groupId(2)]);
        expect(plan.units[1]?.name).toBe('Timbó');
        expect(plan.photos).toContainEqual({ destination: 'GENERAL', photoId: NEW_PHOTO });
        expect(screen.queryByText('Cambió')).toBeNull();
    });

    it('offers to read them again when that fails, without losing anything', async () => {
        await open();
        change(UNIT, 'Timbó');
        network.writes.push(() => {
            upload();
            network.onRead = (pathname) =>
                pathname.endsWith('/media') ? refuse(429, { code: 'X' }) : null;
            return refuseWith('PHOTO_WITHOUT_DESTINATION');
        });
        click(SAVE);
        const again = await screen.findByRole('button', { name: 'Volver a leer las fichas' });
        expect(screen.getByText(/demasiados pedidos seguidos/)).toBeVisible();
        expect(screen.getByLabelText(UNIT)).toHaveValue('Timbó');
        network.onRead = () => null;
        fireEvent.click(again);
        expect(await screen.findByText(/Foto 2 de Cabaña Timbó/)).toBeVisible();
        expect(screen.getByLabelText(UNIT)).toHaveValue('Timbó');
    });

    it('lets save the plan as it is when what was in the way is gone', async () => {
        await open();
        change(UNIT, 'Timbó');
        network.writes.push(() => {
            network.onRead = (pathname) => (pathname.endsWith('/media') ? refuse(500, {}) : null);
            return refuseWith('PHOTO_WITHOUT_DESTINATION');
        });
        click(SAVE);
        const again = await screen.findByRole('button', { name: 'Volver a leer las fichas' });
        network.onRead = () => null;
        fireEvent.click(again);
        expect(await screen.findByText(/sin perder lo que escribiste/)).toBeVisible();
        expect(screen.queryByRole('button', { name: RELOAD })).toBeNull();
        network.writes.push(saves());
        click(SAVE);
        await isSaved();
        expect(sentPlan().units[1]?.name).toBe('Timbó');
    });

    it('tells that the chosen cover cannot be used any more', async () => {
        await open();
        fireEvent.click(screen.getByLabelText('Portada: Foto 2 de Cabaña Ceibo'));
        network.writes.push(() => {
            network.photos = { [photoId(1, 2)]: { moderationState: 'REJECTED' } };
            return refuseWith('COVER_NOT_APPROVED');
        });
        click(SAVE);
        expect(await screen.findByText(/La portada que habías elegido ya no/)).toBeVisible();
    });

    it('takes an origin out of a group of the complex that was deleted', async () => {
        network.details = [existing()];
        await open();
        change('Grupo de Cabaña Sauce', EXISTING_GROUP);
        network.writes.push(() => {
            network.units = { ...units, groups: [] };
            return refuseWith('UNKNOWN_GROUP');
        });
        click(SAVE);
        expect(await screen.findByText(/sin perder lo que escribiste/)).toBeVisible();
        network.writes.push(saves());
        click(SAVE);
        await isSaved();
        expect(sentPlan().existingGroupIds).toBeUndefined();
        expect(sentPlan().groups).toHaveLength(2);
    });

    it.each([
        ['the target became a complex', () => existing()],
        ['the listings allow no plan', () => conversion({ proposal: null })],
        ['nothing changed', () => conversion()]
    ])('offers the last version when %s', async (_name, next) => {
        await open();
        change(UNIT, 'Timbó');
        network.writes.push(() => {
            network.details = [next()];
            return refuseWith('TARGET_CHANGED');
        });
        click(SAVE);
        expect(await screen.findByRole('button', { name: RELOAD })).toBeVisible();
        expect(screen.getByText(/sigue acá para que lo copies/)).toBeVisible();
        expect(screen.getByLabelText(UNIT)).toHaveValue('Timbó');
    });

    it('does not save over the plan somebody else saved meanwhile', async () => {
        await open();
        network.writes.push(() => {
            upload();
            network.details = [
                conversion({
                    status: 'PREPARED',
                    preparedAt: THEIRS,
                    plan: withPhoto(),
                    proposal: withPhoto()
                })
            ];
            return refuseWith('PHOTO_WITHOUT_DESTINATION');
        });
        click(SAVE);
        await screen.findByText(/sin perder lo que escribiste/);
        change(UNIT, 'Timbó');
        click(SAVE);
        expect(await screen.findByText(/Otra persona guardó un plan/)).toBeVisible();
        expect(network.sent).toHaveLength(1);
    });

    it('asks to correct the plan, reading nothing, when that is enough', async () => {
        await open();
        network.writes.push(() => {
            network.reads = [];
            return refuseWith('TOO_MANY_UNITS', 'REPEATED_UNIT_NAME');
        });
        click(SAVE);
        expect(await screen.findByText(/máximo de unidades/)).toBeVisible();
        expect(screen.getByRole('button', { name: SAVE })).toBeEnabled();
        expect(network.reads.some((read) => read.endsWith('/media'))).toBe(false);
    });
});

describe('an answer that was lost', () => {
    const lose = () =>
        network.writes.push((body) => {
            const { plan } = body as { plan: unknown };
            network.details = [conversion({ status: 'PREPARED', preparedAt: THEIRS, plan })];
            return refuse(504, {});
        });

    it('saves a later correction over the own plan', async () => {
        await open();
        change(UNIT, 'Timbo');
        lose();
        click(SAVE);
        expect(await screen.findByText(/No pudimos confirmar/)).toBeVisible();
        change(UNIT, 'Timbó');
        network.writes.push(saves());
        click(SAVE);
        await isSaved();
        expect(sentPlan().units[1]?.name).toBe('Timbó');
    });

    it('still respects what somebody else saved after it', async () => {
        await open();
        lose();
        click(SAVE);
        await screen.findByText(/No pudimos confirmar/);
        network.details = [
            conversion({
                status: 'PREPARED',
                preparedAt: '2026-12-21T11:00:00.000Z',
                plan: { ...proposal(), coverPhotoId: photoId(1, 2) }
            })
        ];
        change(UNIT, 'Timbó');
        click(SAVE);
        expect(await screen.findByText(/Otra persona guardó un plan/)).toBeVisible();
        expect(network.sent).toHaveLength(1);
    });
});

describe('a read that fails', () => {
    it('says that a permission is missing, without offering to try again', async () => {
        network.onRead = (pathname) =>
            pathname.endsWith('/media') ? refuse(403, { code: 'FORBIDDEN' }) : null;
        await open({ hasEditor: false });
        expect(await screen.findByText(/Te falta permiso para ver estas fichas/)).toBeVisible();
        expect(screen.queryByRole('button', { name: 'Reintentar' })).toBeNull();
    });

    it('says that it could not read before saving, not that it may have saved', async () => {
        await open();
        network.onRead = () => refuse(500, {});
        click(SAVE);
        expect(await screen.findByText(/No se pudo leer/)).toBeVisible();
        expect(screen.queryByText(/No pudimos confirmar/)).toBeNull();
        expect(network.sent).toEqual([]);
        expect(screen.getByRole('button', { name: SAVE })).toBeEnabled();
    });
});
