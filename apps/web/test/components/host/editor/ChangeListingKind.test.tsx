/**
 * @file ChangeListingKind.test.tsx
 * @description HOS-55 U7.3: while a listing was never published its owner can
 * turn it into a common one, a complex or a hotel. Units are only deleted after
 * the owner confirms the count. Texts come from the real catalog.
 */

import { ACCOMMODATION_FAMILIES_FLAG_KEY } from '@repo/schemas';
import { act, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { UnitDraftCreated } from '../../../../src/components/host/create/UnitDraftCreated';
import {
    ChangeListingKind,
    type ChangeListingKindProps
} from '../../../../src/components/host/editor/ChangeListingKind.client';

const mocks = vi.hoisted(() => ({
    getMine: vi.fn(),
    changeFamily: vi.fn(),
    confirmLeavingPage: vi.fn(),
    allowConfirmedUnload: vi.fn(),
    reload: vi.fn(),
    assign: vi.fn()
}));

vi.mock('../../../../src/components/host/use-publish-trial-eligibility', () => ({
    usePublishTrialEligibility: () => false
}));
vi.mock('../../../../src/lib/api/endpoints-feature-flags', () => ({
    featureFlagsApi: { getMine: mocks.getMine }
}));
vi.mock('../../../../src/lib/api/unit-endpoints', () => ({
    unitsApi: { changeFamily: mocks.changeFamily }
}));
vi.mock('../../../../src/lib/forms/leave-confirmation', () => ({
    confirmLeavingPage: mocks.confirmLeavingPage,
    allowConfirmedUnload: mocks.allowConfirmedUnload,
    setLeaveConfirmer: vi.fn(),
    isUnloadConfirmed: () => false
}));

const ID = '22222222-2222-4222-8222-222222222222';
const originalLocation = window.location;

const refusal = (reason: string, details?: Record<string, unknown>, status = 409) => ({
    ok: false as const,
    error: { status, code: reason, reason, message: 'API text', details }
});
const done = { ok: true as const, data: {} };
const units = (unitCount: number) => refusal('UNITS_WOULD_BE_DISCARDED', { unitCount });

function renderKind(props: Partial<ChangeListingKindProps> = {}) {
    return render(
        <ChangeListingKind
            locale="es"
            accommodationId={ID}
            family="COMPLEX"
            unitNoun="CABIN"
            type="CABIN"
            publicationStatus="DRAFT"
            {...props}
        />
    );
}

const setFlag = (on: boolean) =>
    mocks.getMine.mockResolvedValue({
        ok: true,
        data: { [ACCOMMODATION_FAMILIES_FLAG_KEY]: on }
    });
const settle = () => act(async () => {});
const openButton = () => screen.queryByRole('button', { name: 'Cambiar lo que elegí' });
const card = (name: RegExp) => screen.getByRole('radio', { name });
const save = () => screen.getByRole('button', { name: /Guardar el cambio|Guardando/ });
const dialog = () => screen.findByRole('alertdialog');
const sent = () => mocks.changeFamily.mock.calls.map(([input]) => input.change);

async function open(props: Partial<ChangeListingKindProps> = {}) {
    const user = userEvent.setup({ delay: null });
    renderKind(props);
    await settle();
    await user.click(openButton() as HTMLElement);
    // The form is downloaded on demand.
    await screen.findByRole('form');
    return user;
}

async function chooseSingle(props: Partial<ChangeListingKindProps> = {}) {
    const user = await open(props);
    await user.click(card(/Un alojamiento/));
    await user.selectOptions(screen.getByRole('combobox'), 'CABIN');
    await user.click(save());
    return user;
}

beforeEach(() => {
    vi.clearAllMocks();
    setFlag(true);
    mocks.confirmLeavingPage.mockResolvedValue(true);
    mocks.changeFamily.mockResolvedValue(done);
    Object.defineProperty(window, 'location', {
        configurable: true,
        value: { pathname: '/es/x/', reload: mocks.reload, assign: mocks.assign }
    });
});

afterEach(() => {
    Object.defineProperty(window, 'location', { configurable: true, value: originalLocation });
});

describe('ChangeListingKind: what is offered', () => {
    it('renders nothing for a common listing with the function off', async () => {
        setFlag(false);

        const { container } = renderKind({ family: undefined, type: 'CABIN' });
        await settle();

        expect(container.innerHTML).toBe('');
    });

    it('renders nothing for a published common listing with the function off', async () => {
        setFlag(false);

        const { container } = renderKind({ family: undefined, publicationStatus: 'PUBLISHED' });
        await settle();

        expect(container.innerHTML).toBe('');
    });

    it('lets a complex stop being one with the function off, and nothing else', async () => {
        setFlag(false);

        await open();

        const names = screen.getAllByRole('radio').map((radio) => radio.getAttribute('value'));
        expect(names).toEqual(['SINGLE', 'COMPLEX']);
    });

    it('offers the three choices with the function on, none chosen', async () => {
        await open({ family: undefined });

        const radios = screen.getAllByRole('radio') as HTMLInputElement[];
        expect(radios.map((radio) => radio.value)).toEqual(['SINGLE', 'COMPLEX', 'HOTEL']);
        expect(radios.some((radio) => radio.checked)).toBe(false);
    });

    it('offers no hotel class to a common listing', async () => {
        const user = await open();

        await user.click(card(/Un alojamiento/));

        const values = [...screen.getByRole('combobox').querySelectorAll('option')].map(
            (option) => option.value
        );
        expect(values).toContain('BED_AND_BREAKFAST');
        expect(values).not.toContain('HOTEL');
        expect(values).not.toContain('HOSTEL');
    });

    it('offers the conversion request to a listing published once', async () => {
        renderKind({ family: undefined, publicationStatus: 'PUBLISHED' });

        expect(
            await screen.findByText('Para pasar esta ficha a complejo, pedinos el cambio.')
        ).toBeInTheDocument();
        expect(openButton()).not.toBeInTheDocument();
    });

    it('shows nothing on a complex that is already published', async () => {
        const { container } = renderKind({ publicationStatus: 'PUBLISHED' });
        await settle();

        expect(container.innerHTML).toBe('');
    });

    it('moves the focus into the choice and back to the button', async () => {
        const user = await open();

        expect(card(/Un alojamiento/)).toHaveFocus();
        await user.click(screen.getByRole('button', { name: 'Cancelar' }));

        expect(openButton()).toHaveFocus();
        expect(mocks.changeFamily).not.toHaveBeenCalled();
    });
});

describe('ChangeListingKind: what is lost without being asked', () => {
    const WARNING =
        'Al pasar a un solo alojamiento se borran las áreas comunes y los grupos que hayas cargado.';

    it('warns a complex before it saves as one accommodation', async () => {
        const user = await open();
        expect(screen.queryByText(WARNING)).not.toBeInTheDocument();

        await user.click(card(/Un alojamiento/));

        expect(screen.getByText(WARNING)).toBeInTheDocument();
        expect(save()).toHaveAccessibleDescription(WARNING);
        expect(mocks.changeFamily).not.toHaveBeenCalled();

        await user.click(card(/Un hotel/));
        expect(screen.queryByText(WARNING)).not.toBeInTheDocument();
        expect(save()).not.toHaveAccessibleDescription();
    });

    it('does not warn a common listing, which has none', async () => {
        const user = await open({ family: undefined });

        await user.click(card(/Un alojamiento/));

        expect(screen.queryByText(WARNING)).not.toBeInTheDocument();
    });
});

describe('ChangeListingKind: what it sends', () => {
    it('asks for a choice before saving', async () => {
        const user = await open();

        await user.click(save());

        expect(screen.getByText('Elegí una opción para seguir')).toBeInTheDocument();
        expect(card(/Un alojamiento/)).toHaveFocus();
        expect(mocks.changeFamily).not.toHaveBeenCalled();
    });

    it('turns a common listing into a complex with its word and count, then reloads', async () => {
        const user = await open({ family: undefined, unitNoun: undefined });

        await user.click(card(/Un complejo/));
        await user.click(screen.getByRole('radio', { name: 'Departamentos' }));
        await user.type(screen.getByRole('spinbutton'), '4');
        await user.click(save());

        await waitFor(() => expect(mocks.reload).toHaveBeenCalledTimes(1));
        expect(mocks.changeFamily).toHaveBeenCalledWith({
            accommodationId: ID,
            change: {
                family: 'COMPLEX',
                type: 'APARTMENT',
                unitNoun: 'APARTMENT',
                plannedUnitCount: 4
            }
        });
        expect(mocks.allowConfirmedUnload).toHaveBeenCalledTimes(1);
    });

    it('asks a common listing how many units it has', async () => {
        const user = await open({ family: undefined, unitNoun: undefined });

        await user.click(card(/Un complejo/));
        await user.click(screen.getByRole('radio', { name: 'Casas' }));
        await user.click(save());

        expect(screen.getByRole('spinbutton')).toHaveAttribute('aria-invalid', 'true');
        expect(mocks.changeFamily).not.toHaveBeenCalled();
    });

    it('always sends the word between a complex and a hotel, and keeps the saved count', async () => {
        const user = await open();

        await user.click(card(/Un hotel/));
        await user.click(screen.getByRole('radio', { name: 'Hostel' }));
        await user.click(save());

        await waitFor(() => expect(mocks.reload).toHaveBeenCalled());
        expect(sent()).toEqual([{ family: 'HOTEL', type: 'HOSTEL', unitNoun: 'ROOM' }]);
    });

    it('sends nothing when the owner stays to keep unsaved edits', async () => {
        mocks.confirmLeavingPage.mockResolvedValue(false);

        await chooseSingle();
        await settle();

        expect(mocks.confirmLeavingPage).toHaveBeenCalledTimes(1);
        expect(mocks.changeFamily).not.toHaveBeenCalled();
        expect(mocks.reload).not.toHaveBeenCalled();
    });

    it('sends one request for a double submit', async () => {
        mocks.changeFamily.mockReturnValue(new Promise(() => {}));
        await open();
        fireEvent.click(card(/Un alojamiento/));
        const form = screen.getByRole('form', { name: 'Cambiar lo que elegiste' });

        fireEvent.submit(form);
        fireEvent.submit(form);
        await settle();
        fireEvent.submit(form);
        await settle();

        expect(mocks.changeFamily).toHaveBeenCalledTimes(1);
    });
});

describe('ChangeListingKind: units that would be deleted', () => {
    const FIRST =
        'Vas a borrar las 6 cabañas que cargaste. Los textos y las fotos generales quedan. Se pierden las fotos, las fechas bloqueadas y los calendarios de cada cabaña, y las áreas comunes. Después tenés que volver a cargar precio, capacidad, dormitorios y baños.';

    it('says how many and deletes only after the owner confirms', async () => {
        mocks.changeFamily.mockResolvedValueOnce(units(6)).mockResolvedValueOnce(units(6));

        const user = await chooseSingle();
        const alert = await dialog();

        expect(alert).toHaveTextContent(FIRST);
        expect(sent()).toEqual([{ family: 'SINGLE', type: 'CABIN' }]);
        await user.click(within(alert).getByRole('button', { name: 'Borrar las cabañas' }));

        await waitFor(() => expect(mocks.reload).toHaveBeenCalled());
        expect(sent().at(-1)).toEqual({ family: 'SINGLE', type: 'CABIN', confirmDiscard: true });
        expect(sent().filter((change) => change.confirmDiscard)).toHaveLength(1);
    });

    it('speaks of one unit in singular and agrees the gender', async () => {
        mocks.changeFamily.mockResolvedValue(units(1));

        await chooseSingle({ unitNoun: 'BUNGALOW' });

        const alert = await dialog();
        expect(alert).toHaveTextContent('Vas a borrar el bungalow que cargaste.');
        expect(within(alert).getByRole('button', { name: 'Borrar el bungalow' })).toBeVisible();
    });

    it('does not call again when the owner cancels', async () => {
        mocks.changeFamily.mockResolvedValue(units(6));

        const user = await chooseSingle();
        await user.click(within(await dialog()).getByRole('button', { name: 'Cancelar' }));

        expect(screen.queryByRole('alertdialog')).not.toBeInTheDocument();
        expect(mocks.changeFamily).toHaveBeenCalledTimes(1);
        expect(mocks.reload).not.toHaveBeenCalled();
    });

    it('asks again when there are more units than it said', async () => {
        mocks.changeFamily
            .mockResolvedValueOnce(units(6))
            .mockResolvedValueOnce(units(7))
            .mockResolvedValueOnce(units(7));

        const user = await chooseSingle();
        await user.click(
            within(await dialog()).getByRole('button', { name: 'Borrar las cabañas' })
        );

        const alert = await dialog();
        expect(alert).toHaveTextContent('La cantidad cambió desde que te avisamos.');
        expect(alert).toHaveTextContent('Vas a borrar las 7 cabañas');
        expect(sent().some((change) => change.confirmDiscard)).toBe(false);

        await user.click(within(alert).getByRole('button', { name: 'Borrar las cabañas' }));

        await waitFor(() => expect(mocks.reload).toHaveBeenCalled());
        expect(sent().at(-1)?.confirmDiscard).toBe(true);
    });

    it('asks again when there are fewer units than it said', async () => {
        mocks.changeFamily
            .mockResolvedValueOnce(units(6))
            .mockResolvedValueOnce(units(5))
            .mockResolvedValueOnce(units(5));

        const user = await chooseSingle();
        await user.click(
            within(await dialog()).getByRole('button', { name: 'Borrar las cabañas' })
        );

        const alert = await dialog();
        expect(alert).toHaveTextContent('La cantidad cambió desde que te avisamos.');
        expect(alert).toHaveTextContent('Vas a borrar las 5 cabañas');
        expect(sent().some((change) => change.confirmDiscard)).toBe(false);

        await user.click(within(alert).getByRole('button', { name: 'Borrar las cabañas' }));

        await waitFor(() => expect(mocks.reload).toHaveBeenCalled());
        expect(sent().at(-1)?.confirmDiscard).toBe(true);
    });

    it('confirms nothing when the units are already gone', async () => {
        mocks.changeFamily.mockResolvedValueOnce(units(6)).mockResolvedValueOnce(done);

        const user = await chooseSingle();
        await user.click(
            within(await dialog()).getByRole('button', { name: 'Borrar las cabañas' })
        );

        await waitFor(() => expect(mocks.reload).toHaveBeenCalled());
        expect(sent().some((change) => change.confirmDiscard)).toBe(false);
    });
});

describe('ChangeListingKind: refusals', () => {
    it('names the groups sold by the bed and changes nothing', async () => {
        mocks.changeFamily.mockResolvedValue(
            refusal('FAMILY_INCOMPATIBLE_GROUPS', { groupNames: ['Dormi', 'Dormi chico'] })
        );
        const user = await open({ family: 'HOTEL', unitNoun: 'ROOM', type: 'HOSTEL' });

        await user.click(card(/Un complejo/));
        await user.click(screen.getByRole('radio', { name: 'Cabañas' }));
        await user.click(save());

        expect(await screen.findByRole('alert')).toHaveTextContent(
            'estos grupos se venden así: Dormi, Dormi chico. No cambiamos nada.'
        );
        expect(mocks.reload).not.toHaveBeenCalled();
    });

    it('replaces the button with the request when the listing was published before', async () => {
        mocks.changeFamily.mockResolvedValue(refusal('FAMILY_LOCKED'));

        await chooseSingle({ family: undefined });

        const note = await screen.findByText(
            'Esta ficha ya se publicó o tiene un cambio en curso, así que no se puede cambiar desde acá. Si todavía no pediste pasarla a complejo, pedinos el cambio.'
        );
        expect(note).toHaveFocus();
        expect(openButton()).not.toBeInTheDocument();
    });

    it('does not offer the request to a locked complex', async () => {
        mocks.changeFamily.mockResolvedValue(refusal('FAMILY_LOCKED'));

        await chooseSingle();

        expect(
            await screen.findByText(/Esta ficha ya se publicó o tiene un cambio en curso/)
        ).toBeInTheDocument();
        expect(screen.queryByText(/pedinos el cambio/)).not.toBeInTheDocument();
    });

    it('says a lost answer is unconfirmed, offers a reload and allows a retry', async () => {
        mocks.changeFamily.mockResolvedValueOnce({
            ok: false,
            error: { status: 408, message: 'timeout' }
        });

        const user = await chooseSingle({ family: undefined });

        const alert = await screen.findByRole('alert');
        expect(alert).toHaveTextContent('No pudimos confirmar si el cambio se hizo.');
        await user.click(within(alert).getByRole('button', { name: 'Actualizar la página' }));
        expect(mocks.reload).toHaveBeenCalledTimes(1);

        await user.click(save());
        await waitFor(() => expect(mocks.changeFamily).toHaveBeenCalledTimes(2));
    });

    it.each([
        ['FAMILY_NOT_AVAILABLE', 422, 'no puede publicar complejos ni hoteles'],
        ['TYPE_NOT_ALLOWED_FOR_FAMILY', 422, 'Esa clase no corresponde'],
        ['CALENDAR_ALREADY_CONNECTED', 409, 'ficha «Los Talas»'],
        ['VALIDATION_ERROR', 400, 'no entra en una unidad'],
        ['ALREADY_EXISTS', 409, 'La ficha cambió mientras tanto'],
        ['STALE_VERSION', 409, 'La ficha cambió mientras tanto'],
        ['UNAUTHORIZED', 401, 'Se cerró tu sesión'],
        ['FORBIDDEN', 403, 'No tenés permiso'],
        ['NOT_FOUND', 404, 'Esta ficha ya no existe'],
        ['RATE_LIMIT_EXCEEDED', 429, 'muchos intentos'],
        ['INTERNAL_ERROR', 500, 'No pudimos confirmar'],
        ['SOMETHING_ELSE', 418, 'No pudimos cambiar lo que elegiste']
    ])('explains %s in the owner words, never with the API text', async (code, status, text) => {
        mocks.changeFamily.mockResolvedValue(refusal(code, { listingName: 'Los Talas' }, status));

        await chooseSingle();

        const alert = await screen.findByRole('alert');
        expect(alert).toHaveTextContent(text);
        expect(alert).not.toHaveTextContent('API text');
    });
});

describe('ChangeListingKind on "draft created"', () => {
    it('takes the owner to the editor of the draft after the change', async () => {
        const user = userEvent.setup({ delay: null });
        render(
            <UnitDraftCreated
                locale="es"
                trialDays={14}
                draft={{
                    accommodationId: ID,
                    family: 'COMPLEX',
                    type: 'CABIN',
                    unitNoun: 'CABIN',
                    name: 'Los Talas'
                }}
            />
        );
        await settle();

        await user.click(openButton() as HTMLElement);
        await screen.findByRole('form');
        await user.click(card(/Un alojamiento/));
        await user.click(save());

        await waitFor(() => expect(mocks.assign).toHaveBeenCalledTimes(1));
        expect(mocks.assign).toHaveBeenCalledWith(`/es/mi-cuenta/propiedades/${ID}/editar/datos/`);
        expect(sent()).toEqual([{ family: 'SINGLE', type: 'CABIN' }]);
        expect(mocks.reload).not.toHaveBeenCalled();
    });
});
