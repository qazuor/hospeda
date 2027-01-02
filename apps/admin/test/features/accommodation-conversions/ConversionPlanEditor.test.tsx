import { SaveConversionPlanInputSchema } from '@repo/schemas';
import { fireEvent, screen, waitFor, within } from '@testing-library/react';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import {
    conversion,
    EXISTING_GROUP,
    GRILL,
    groupId,
    POOL,
    photoId,
    proposal,
    proposalToExisting,
    SECOND,
    TARGET,
    THIRD,
    VIEW
} from './conversion.fixtures';
import {
    change,
    click,
    clickTwice,
    confirm,
    inDialog,
    network,
    ok,
    open,
    preview,
    refuse,
    resetNetwork,
    saves,
    write
} from './conversion.harness';

vi.unmock('@/hooks/use-translations');

const addToast = vi.hoisted(() => vi.fn());
vi.mock('@/hooks/use-toast', () => ({ useToast: () => ({ addToast }) }));

const SAVE = 'Guardar plan';
const PREPARED = '2026-12-21T10:00:00.000Z';

beforeEach(() => {
    addToast.mockReset();
    resetNetwork();
});

const isSaved = () =>
    waitFor(() =>
        expect(addToast).toHaveBeenCalledWith({ message: 'Plan guardado.', variant: 'success' })
    );

/** Saves and returns the plan that was sent, which the API has to take. */
async function save() {
    network.writes.push(saves());
    click(SAVE);
    await isSaved();
    expect(network.sent).toHaveLength(1);
    expect(network.sent[0]?.call).toMatch(/^PUT \/conversions\/[\d-]+\/plan$/);
    const parsed = SaveConversionPlanInputSchema.safeParse(network.sent[0]?.body);
    expect(parsed.error?.issues).toBeUndefined();
    if (!parsed.success) throw new Error('Invalid plan');
    // Nothing the schema does not know travels.
    expect(network.sent[0]?.body).toEqual(JSON.parse(JSON.stringify(parsed.data)));
    return parsed.data.plan;
}

describe('preparing a plan (AC 18.1)', () => {
    it('opens with the proposal and sends it as it is, without touching a listing', async () => {
        await open();
        expect(screen.getByText(/Esta es la propuesta inicial/)).toBeVisible();
        expect(screen.getAllByTestId('conversion-unit')).toHaveLength(3);
        expect(await save()).toEqual(proposal());
        expect(screen.queryByText(/Esta es la propuesta inicial/)).toBeNull();
    });

    it('joins two listings in one group and separates them', async () => {
        await open();
        change('Grupo de Cabaña Sauce', groupId(2));
        const joined = screen.getByRole('article', { name: 'Cabaña Timbó' });
        expect(within(joined).getAllByTestId('conversion-unit')).toHaveLength(2);
        expect(screen.queryByRole('article', { name: 'Cabaña Sauce' })).toBeNull();

        change('Grupo de Cabaña Sauce', 'own');
        expect(screen.getByRole('article', { name: 'Cabaña Sauce' })).toBeVisible();
        change('Grupo de Cabaña Sauce', groupId(2));

        const plan = await save();
        expect(plan.groups).toHaveLength(2);
        expect(plan.units.map(({ name }) => name)).toEqual(
            proposal().units.map(({ name }) => name)
        );
        expect(plan.photos).toHaveLength(5);
        expect(plan.amenities).toHaveLength(3);
    });

    it('changes amenities, photos, the cover and the added features', async () => {
        await open();
        const pool = screen.getByRole('group', { name: 'Pileta' });
        fireEvent.click(within(pool).getByLabelText('De todo el lugar'));
        fireEvent.click(screen.getByLabelText('Portada: Foto 2 de Cabaña Ceibo'));
        change('Destino de: Foto 1 de Cabaña Timbó', 'ARCHIVED');
        fireEvent.click(screen.getByRole('checkbox', { name: /de Cabaña Timbó/ }));

        const plan = await save();
        expect(plan.amenities.find(({ amenityId }) => amenityId === POOL)?.scope).toBe('ALL');
        expect(plan.coverPhotoId).toBe(photoId(1, 2));
        expect(plan.photos.filter((photo) => photo.photoId === photoId(2, 1))).toEqual([
            { destination: 'ARCHIVED', photoId: photoId(2, 1) }
        ]);
        expect(plan.addedFeatureIds).toEqual([VIEW]);
    });

    it('offers as cover only the general photos that are approved', async () => {
        network.photos = { [photoId(1, 2)]: { moderationState: 'PENDING' } };
        await open();
        expect(screen.getAllByRole('radio')).toHaveLength(1);
        expect(screen.getByText(/No puede ser portada/)).toBeVisible();
        change('Destino de: Foto 1 de Cabaña Ceibo', groupId(1));
        expect(screen.queryByRole('radio')).toBeNull();
        expect(screen.getByText('Todavía no elegiste la portada.')).toBeVisible();
        expect((await save()).coverPhotoId).toBeNull();
    });

    it('edits the data of a group', async () => {
        await open();
        click('Editar los datos de Cabaña Timbó');
        write('Nombre', 'Cabañas chicas');
        confirm('Usar estos datos');
        await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull());
        const plan = await save();
        expect(plan.groups[1]).toEqual({ ...proposal().groups[1], name: 'Cabañas chicas' });
    });

    it('does not send a plan the schema refuses and says which unit is wrong', async () => {
        await open();
        change('Nombre de la unidad de Cabaña Timbó', 'Cabaña Sauce');
        click(SAVE);
        expect(await screen.findByRole('alert')).toHaveTextContent(
            'Hay dos unidades con el mismo nombre.'
        );
        expect(screen.getByLabelText('Nombre de la unidad de Cabaña Sauce')).toBeInvalid();
        expect(network.sent).toEqual([]);
    });

    it('sends once when it is pressed twice', async () => {
        await open();
        network.writes.push(saves());
        clickTwice(screen.getByRole('button', { name: SAVE }));
        await isSaved();
        expect(network.sent).toHaveLength(1);
    });
});

describe('a verified address (AC 18.17)', () => {
    it('needs a reason, and takes it to the plan', async () => {
        network.listings = { [SECOND]: { location: { street: 'Urquiza', number: '9' } } };
        await open();
        expect(screen.getByText(/No coincide con la dirección/)).toBeVisible();
        click('Registrar la dirección verificada de Cabaña Timbó');
        expect(
            inDialog().getByText(/No modifica la ficha de origen.*El dueño va a ver/)
        ).toBeVisible();
        write('Calle', 'San Martín');
        write('Número', '123');
        confirm('Usar esta dirección');
        expect(await inDialog().findByText('Escribí el motivo.')).toBeVisible();
        expect(inDialog().getByLabelText('Motivo')).toBeInvalid();

        write('Motivo', 'Lo confirmó el dueño por teléfono');
        confirm('Usar esta dirección');
        await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull());
        expect(screen.queryByText(/No coincide con la dirección/)).toBeNull();
        expect(screen.getByText(/San Martín 123, Colón\. Motivo: Lo confirmó/)).toBeVisible();
        expect((await save()).verifiedAddresses).toMatchObject([
            {
                listingId: SECOND,
                street: 'San Martín',
                number: '123',
                reason: 'Lo confirmó el dueño por teléfono'
            }
        ]);
    });

    it('leaves the plan as it was when it is removed', async () => {
        const verified = {
            listingId: SECOND,
            street: 'San Martín',
            number: '123',
            destinationId: '00000000-0000-4000-8000-000000000800',
            reason: 'Visita'
        };
        network.details = [
            conversion({
                status: 'PREPARED',
                preparedAt: PREPARED,
                plan: { ...proposal(), verifiedAddresses: [verified] }
            })
        ];
        await open();
        click('Quitar la dirección verificada de Cabaña Timbó');
        expect(
            screen.getByRole('button', {
                name: 'Registrar la dirección verificada de Cabaña Timbó'
            })
        ).toHaveFocus();
        expect(await save()).toEqual(proposal());
    });
});

describe('a price in another currency (AC 18.18)', () => {
    it('asks for it and keeps it in centavos of the common currency', async () => {
        network.details = [
            conversion({ proposal: proposal({ currency: 'USD', priceMinor: 9000 }) })
        ];
        await open();
        expect(screen.getByText(/Está en otra moneda.*ARS/)).toBeVisible();
        click('Corregir el precio de Cabaña Sauce');
        write('Precio por noche (ARS)', '0');
        confirm('Usar este precio');
        expect(
            await inDialog().findByText('El precio tiene que ser mayor que cero.')
        ).toBeVisible();
        expect(inDialog().getByText('Escribí el motivo.')).toBeVisible();
        write('Precio por noche (ARS)', '15.000,50');
        write('Motivo', 'Lo pasó a pesos el dueño');
        confirm('Usar este precio');
        await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull());
        expect(screen.queryByText(/Está en otra moneda/)).toBeNull();
        expect((await save()).priceCorrections).toEqual([
            {
                listingId: THIRD,
                priceMinor: 1_500_050,
                currency: 'ARS',
                reason: 'Lo pasó a pesos el dueño'
            }
        ]);
    });
});

describe('a conversion the owner already has', () => {
    it.each([
        ['SENT', /El dueño ya tiene este plan/, /vas a tener que enviársela/],
        ['ACCEPTED', /la aceptación se anula/, /su aceptación se anula/]
    ])('warns before saving one that is %s', async (status, warning, question) => {
        network.details = [
            conversion({ status, preparedAt: PREPARED, planHash: 'hash-1', plan: proposal() })
        ];
        await open();
        expect(screen.getByText(warning)).toBeVisible();
        change('Nombre de la unidad de Cabaña Timbó', 'Timbó');
        click(SAVE);
        const dialog = await screen.findByRole('alertdialog');
        expect(dialog).toHaveTextContent(question);
        fireEvent.click(within(dialog).getByRole('button', { name: 'Volver' }));
        expect(network.sent).toEqual([]);

        click(SAVE);
        network.writes.push(saves());
        const accept = await screen.findByRole('button', { name: 'Guardar igual' });
        clickTwice(accept);
        await isSaved();
        expect(network.sent).toHaveLength(1);
        expect(screen.queryByText(warning)).toBeNull();
    });

    it('asks when it was accepted while the plan was being edited', async () => {
        const one = { preparedAt: PREPARED, planHash: 'hash-1', plan: proposal() };
        network.details = [
            conversion({ ...one, status: 'PREPARED' }),
            conversion({ ...one, status: 'ACCEPTED' })
        ];
        await open();
        click(SAVE);
        expect(await screen.findByRole('alertdialog')).toHaveTextContent(/su aceptación se anula/);
        expect(network.sent).toEqual([]);
    });
});

describe('a plan that is not the last one', () => {
    it('does not replace what somebody else saved and keeps what was written', async () => {
        network.details = [
            conversion(),
            conversion({ status: 'PREPARED', preparedAt: PREPARED, plan: proposal() })
        ];
        await open();
        change('Nombre de la unidad de Cabaña Timbó', 'Timbó');
        click(SAVE);
        const alert = await screen.findByText(/Otra persona guardó un plan/);
        expect(alert).toBeVisible();
        expect(network.sent).toEqual([]);
        expect(screen.getByDisplayValue('Timbó')).toBeVisible();
        expect(screen.getByRole('button', { name: SAVE })).toBeDisabled();

        click('Cargar la última versión');
        await waitFor(() => expect(screen.queryByDisplayValue('Timbó')).toBeNull());
        expect(await screen.findByRole('button', { name: SAVE })).toBeEnabled();
    });

    it('offers the last version when the API says it is stale', async () => {
        await open();
        network.writes.push(() =>
            refuse(409, { code: 'CONVERSION_STALE', reason: 'CONVERSION_STALE' })
        );
        click(SAVE);
        expect(
            await screen.findByRole('button', { name: 'Cargar la última versión' })
        ).toBeVisible();
        expect(addToast).not.toHaveBeenCalled();
    });

    it('does not save over one that was closed', async () => {
        network.details = [conversion(), conversion({ status: 'CANCELLED', proposal: null })];
        await open();
        click(SAVE);
        expect(await screen.findByText(/se cerró mientras editabas/)).toBeVisible();
        expect(network.sent).toEqual([]);
    });
});

describe('what the API says (AC 18.16)', () => {
    const prepared = (overrides: object = {}) =>
        conversion({
            status: 'PREPARED',
            preparedAt: PREPARED,
            planHash: 'hash-1',
            plan: proposal(),
            ...overrides
        });

    it('shows what stops the saved plan, with its listings, and what is lost', async () => {
        network.details = [prepared()];
        network.preview = () =>
            ok(
                preview({
                    lost: { listings: [], items: [], featureIds: [], amenityIds: [GRILL] },
                    impediments: [
                        {
                            code: 'CONVERSION_ADDRESS_MISMATCH',
                            listingIds: [SECOND],
                            details: { listingIds: [SECOND] }
                        },
                        {
                            code: 'CONVERSION_CURRENCY_MISMATCH',
                            listingIds: [THIRD],
                            details: { listingIds: [THIRD] }
                        }
                    ]
                })
            );
        await open();
        const list = await screen.findByText(/la misma dirección para convertirse/);
        expect(list).toHaveTextContent('Fichas: Cabaña Timbó.');
        expect(screen.getByText(/la misma moneda para convertirse/)).toHaveTextContent(
            'Fichas: Cabaña Sauce.'
        );
        expect(screen.getByText(/no se conservan/)).toBeVisible();
        expect(screen.queryByText(/Las fichas cambiaron/)).toBeNull();
    });

    it('asks to prepare and send again when the listings changed', async () => {
        network.details = [prepared({ status: 'SENT' })];
        network.preview = () => ok(preview({}, 'hash-2'));
        await open();
        expect(await screen.findByText(/guardarlo y enviarlo de nuevo/)).toBeVisible();
    });

    it('warns when a published listing joins a draft', async () => {
        const base = conversion();
        network.details = [
            {
                ...base,
                listings: base.listings.map((one) =>
                    one.isTarget ? { ...one, publicationStatus: 'DRAFT' } : one
                )
            }
        ];
        await open();
        expect(screen.getByText(/está en borrador/)).toHaveTextContent('Cabaña Ceibo');
    });

    it('shows the reason of a refusal and keeps the plan', async () => {
        await open();
        network.writes.push(() =>
            refuse(409, {
                code: 'CONVERSION_ADDRESS_MISMATCH',
                reason: 'CONVERSION_ADDRESS_MISMATCH'
            })
        );
        change('Nombre de la unidad de Cabaña Timbó', 'Timbó');
        click(SAVE);
        expect(await screen.findByText(/la misma dirección para convertirse/)).toBeVisible();
        expect(screen.getByDisplayValue('Timbó')).toBeVisible();
        expect(screen.getByRole('button', { name: SAVE })).toBeEnabled();
    });
});

describe('a target that already has units', () => {
    const base = conversion();
    const existing = () =>
        conversion({
            listings: base.listings.map((one) =>
                one.isTarget ? { ...one, family: 'COMPLEX' } : one
            ),
            proposal: proposalToExisting()
        });

    it('shows its groups without editing them and sends nothing about them', async () => {
        network.details = [existing()];
        await open();
        const group = screen.getByRole('article', { name: 'Cabañas grandes' });
        expect(group).toHaveTextContent('Unidades actuales: La Loma');
        expect(within(group).queryAllByRole('button')).toEqual([]);
        expect(within(group).queryAllByRole('textbox')).toEqual([]);
        expect(screen.queryByLabelText('Clase')).toBeNull();
        expect(screen.queryByRole('radio')).toBeNull();
        expect(await save()).toEqual(proposalToExisting());
    });

    it('takes an origin to one of its groups', async () => {
        network.details = [existing()];
        await open();
        change('Grupo de Cabaña Sauce', EXISTING_GROUP);
        const plan = await save();
        expect(plan.existingGroupIds).toEqual([EXISTING_GROUP]);
        expect(plan.units.find(({ sourceListingId }) => sourceListingId === THIRD)?.groupId).toBe(
            EXISTING_GROUP
        );
        expect(plan.groups.map(({ id }) => id)).toEqual([groupId(2)]);
        expect(JSON.stringify(plan.photos)).not.toContain(photoId(1, 1));
    });
});

describe('a conversion that cannot be edited', () => {
    it.each(['APPLIED', 'CANCELLED', 'DECLINED'])('only shows the plan when %s', async (status) => {
        network.details = [conversion({ status, plan: proposal(), proposal: null })];
        await open({ hasEditor: false });
        expect(await screen.findByText(/está cerrada/)).toBeVisible();
        expect(
            screen.getByText('Cabaña Sauce, en Cabaña Sauce (ficha Cabaña Sauce)')
        ).toBeVisible();
        expect(screen.queryByRole('button')).toBeNull();
        expect(screen.queryByRole('textbox')).toBeNull();
    });

    it('explains why an open one has no proposal', async () => {
        network.details = [conversion({ proposal: null })];
        await open({ hasEditor: false });
        expect(await screen.findByText(/no permiten preparar un plan/)).toBeVisible();
    });

    it('shows that it was not found', async () => {
        network.details = [refuse(404, { code: 'NOT_FOUND' })];
        await open({ hasEditor: false });
        expect(await screen.findByRole('alert')).toBeVisible();
        expect(screen.queryByText(TARGET)).toBeNull();
    });
});
