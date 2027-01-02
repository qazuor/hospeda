/**
 * The preview of a conversion in its six blocks, and what stops sending and applying it
 * (HOS-55, U13.15, AC 18.1 and 18.13).
 */
import { PermissionEnum } from '@repo/schemas';
import { screen, within } from '@testing-library/react';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { merge, paidAddon, prepare, saved } from './conversion.actions.fixtures';
import { CITY, GRILL, groupId, SECOND, TARGET, VIEW } from './conversion.fixtures';
import { network, ok, open, refuse, resetNetwork } from './conversion.harness';

vi.unmock('@/hooks/use-translations');
vi.mock('@/hooks/use-auth-context', () => ({
    useAuthContext: () => ({ user: { permissions: [PermissionEnum.ACCOMMODATION_CONVERT] } })
}));

const BLOCKS = ['Queda', 'Se mueve', 'No se conserva', 'Plan', 'Avisos', 'Impedimentos'];
const block = async (name: string) => within(await screen.findByRole('region', { name }));

beforeEach(() => resetNetwork());

describe('the six blocks', () => {
    it('are shown in order, each saying when it has nothing', async () => {
        prepare(
            'PREPARED',
            merge({ lost: { listings: [], items: [], featureIds: [], amenityIds: [] } })
        );
        await open();
        await screen.findByRole('region', { name: 'Impedimentos' });
        const preview = screen.getByRole('region', { name: 'Vista previa del plan guardado' });
        const titles = within(preview)
            .getAllByRole('heading', { level: 2 })
            .map(({ textContent }) => textContent);
        expect(titles.slice(1)).toEqual(BLOCKS);
        expect((await block('Queda')).getByText('No hay grupos.')).toBeVisible();
        expect((await block('Se mueve')).getByText('No se mueve nada entre fichas.')).toBeVisible();
        expect((await block('No se conserva')).getByText(/No se pierde nada/)).toBeVisible();
        expect((await block('Plan')).getByText('No se crean unidades nuevas.')).toBeVisible();
        expect((await block('Avisos')).getByText('No hay avisos.')).toBeVisible();
        expect((await block('Impedimentos')).getByText('No hay impedimentos.')).toBeVisible();
    });

    it('tells a corrected address with its reason', async () => {
        prepare(
            'PREPARED',
            merge({
                notices: [
                    {
                        code: 'ADDRESS_CORRECTED',
                        listingId: SECOND,
                        street: 'Urquiza',
                        number: '45',
                        destinationId: CITY,
                        reason: 'Error de carga'
                    }
                ]
            })
        );
        await open();
        expect((await block('Avisos')).getByText(/Urquiza 45/)).toHaveTextContent(
            /Dirección verificada de Cabaña Timbó: Urquiza 45.*Motivo: Error de carga/
        );
    });

    it('show what the API answers, without working anything out', async () => {
        const group = groupId(2);
        prepare(
            'PREPARED',
            merge({
                stays: {
                    ...merge().preview.stays,
                    name: 'El Bosque',
                    priceFrom: { price: 12345, currency: 'ARS' },
                    groups: [
                        {
                            id: group,
                            name: 'Chicas',
                            priceMinor: null,
                            currency: 'ARS',
                            capacity: 2,
                            unitCount: 7
                        }
                    ]
                },
                moves: {
                    reviews: 4,
                    conversations: 0,
                    photos: 9,
                    favorites: 0,
                    calendars: 0,
                    calendarExports: 0
                },
                lost: {
                    ...merge().preview.lost,
                    featureIds: [VIEW],
                    amenityIds: [GRILL]
                },
                plan: {
                    maxUnits: 3,
                    unitsInUse: 2,
                    planRequired: true,
                    units: [{ id: TARGET, groupId: group, name: 'La Loma', status: 'STORED' }],
                    storedUnitIds: [TARGET]
                },
                notices: [
                    { code: 'PRICE_CORRECTED', listingId: SECOND },
                    { code: 'PHOTOS_ARCHIVED', count: 5 },
                    { code: 'GROUP_INCOMPLETE', groupId: group, missing: ['price', 'photo'] },
                    {
                        code: 'GROUP_PHOTOS_DEPEND_ON_PLAN',
                        groups: [{ groupId: group, photos: 6 }]
                    },
                    { code: 'NO_COVER' }
                ]
            })
        );
        await open();
        const stays = await block('Queda');
        expect(stays.getByText('El Bosque')).toBeVisible();
        expect(stays.getByText(/12\.345/)).toBeVisible();
        expect(
            stays.getByText(/Chicas\. Unidades: 7\. Personas: 2\. Precio: sin precio/)
        ).toBeVisible();
        const moves = await block('Se mueve');
        expect(moves.getByText('Reseñas: 4')).toBeVisible();
        expect(moves.getByText('Fotos: 9')).toBeVisible();
        expect(moves.queryByText(/Favoritos/)).toBeNull();
        const lost = await block('No se conserva');
        expect(lost.getByText('Cabaña Timbó (/cabin-2)')).toBeVisible();
        expect(lost.getByText('Textos')).toBeVisible();
        expect(lost.getByText(/no se conservan/)).toBeVisible();
        const plan = await block('Plan');
        expect(plan.getByText(/tiene que cambiar de plan/)).toBeVisible();
        expect(plan.getByText('La Loma, en Chicas: Guardada por el plan')).toBeVisible();
        expect(plan.getByText(/superan el tope del plan: La Loma/)).toBeVisible();
        const notices = await block('Avisos');
        expect(notices.getByText(/precio de Cabaña Timbó está corregido/)).toBeVisible();
        expect(notices.getByText('Fotos que se archivan: 5')).toBeVisible();
        expect(notices.getByText(/Al grupo Chicas le falta/)).toBeVisible();
        expect(notices.getByText(/Chicas \(fotos: 6\)/)).toBeVisible();
        expect(notices.getByText(/sin portada/)).toBeVisible();
    });
});

describe('what stops it', () => {
    it.each([
        ['PREPARED', 'Enviar al dueño'],
        ['ACCEPTED', 'Aplicar conversión']
    ])('a paid add-on keeps %s from going on, and says why', async (status, name) => {
        prepare(status, merge({ impediments: [paidAddon] }));
        await open();
        const button = await screen.findByRole('button', { name });
        const impediments = await block('Impedimentos');
        expect(impediments.getByText(/complemento pago/)).toHaveTextContent(
            'Fichas: Cabaña Timbó.'
        );
        expect(button).toBeDisabled();
        expect(button).toHaveAccessibleDescription(/Resolvé el complemento pago/);
        expect(screen.getByRole('button', { name: 'Cancelar conversión' })).toBeEnabled();
    });

    it('stops it too for a code nobody knows', async () => {
        prepare(
            'PREPARED',
            merge({
                impediments: [{ code: 'NEW_ONE', listingIds: [], details: { listingIds: [] } }]
            })
        );
        await open();
        const button = await screen.findByRole('button', { name: 'Enviar al dueño' });
        expect((await block('Impedimentos')).getByText(/el panel no conoce/)).toBeVisible();
        expect(button).toBeDisabled();
        expect(button).toHaveAccessibleDescription(/NEW_ONE/);
    });

    it('does not let a plan that no longer fits be sent, and asks to prepare it again', async () => {
        network.details = [saved()];
        network.preview = () =>
            refuse(409, { code: 'CONVERSION_STALE', reason: 'CONVERSION_STALE' });
        await open();
        const button = await screen.findByRole('button', { name: 'Enviar al dueño' });
        await screen.findAllByText(/ya no coincide con las fichas/);
        expect(button).toBeDisabled();
        expect(screen.queryByRole('region', { name: 'Queda' })).toBeNull();
    });

    it('asks to send again when the listings changed after it was sent', async () => {
        network.details = [saved('SENT')];
        network.preview = () => ok(merge({}));
        network.preview = () => ok({ ...merge(), planHash: 'hash-2' });
        await open();
        expect(await screen.findByText(/guardarlo y enviarlo de nuevo/)).toBeVisible();
    });
});
