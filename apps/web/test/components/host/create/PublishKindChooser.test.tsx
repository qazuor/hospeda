/**
 * @file PublishKindChooser.test.tsx
 * @description HOS-55 U7.2: the publish form asks what is being published, only
 * for accounts with the function on, and creates a complex or hotel draft
 * without asking capacity nor price. Texts come from the real Spanish catalog.
 */

import { act, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { PublishKindChooser } from '../../../../src/components/host/create/PublishKindChooser.client';

const mocks = vi.hoisted(() => ({
    getMine: vi.fn(),
    start: vi.fn(),
    subscribeDestination: vi.fn(),
    addToast: vi.fn(),
    refresh: vi.fn()
}));

vi.mock('../../../../src/lib/api/endpoints-feature-flags', () => ({
    featureFlagsApi: { getMine: mocks.getMine }
}));
vi.mock('../../../../src/lib/api/endpoints-host-onboarding', () => ({
    hostOnboardingDraftApi: { start: mocks.start }
}));
vi.mock('../../../../src/lib/api/endpoints-protected', () => ({
    publishApi: { subscribeDestination: mocks.subscribeDestination }
}));
vi.mock('../../../../src/lib/host/refresh-session-from-database', () => ({
    refreshSessionFromDatabase: mocks.refresh
}));
vi.mock('../../../../src/store/toast-store', () => ({ addToast: mocks.addToast }));
vi.mock('../../../../src/lib/billing/limit-addon-offer', () => ({
    withLimitAddonOffer: async ({ payload }: { payload: unknown }) => payload
}));
vi.mock('../../../../src/components/host/ImportFromUrl.client', () => ({
    ImportFromUrl: ({ onImported }: { onImported: (response: unknown) => void }) => (
        <button
            type="button"
            onClick={() =>
                onImported({
                    draft: { type: { value: 'HOTEL', confidence: 90, source: 'jsonld' } },
                    source: 'generic',
                    methodsUsed: [],
                    partial: false
                })
            }
        >
            import a hotel
        </button>
    )
}));

const CITY_ID = '11111111-1111-4111-8111-111111111111';
const DRAFT_ID = '22222222-2222-4222-8222-222222222222';
const HOTEL_LABELS = ['Hotel', 'Hostel', 'Apart Hotel', 'Motel', 'Resort'];

/** The class list is the real one; only the city search is replaced. */
vi.mock('../../../../src/components/form/SearchableSelect.client', async (importOriginal) => {
    const original =
        await importOriginal<
            typeof import('../../../../src/components/form/SearchableSelect.client')
        >();
    return {
        SearchableSelect: (props: Parameters<typeof original.SearchableSelect>[0]) =>
            props.items ? (
                <original.SearchableSelect {...props} />
            ) : (
                <button
                    type="button"
                    data-testid={props.testId}
                    onClick={() => props.onChange({ id: CITY_ID, label: 'Colón' })}
                >
                    {props.value?.label ?? 'no city'}
                </button>
            )
    };
});

const question = () => screen.findByRole('group', { name: '¿Qué querés publicar?' });
const typeInput = () => screen.queryByRole('combobox', { name: /Tipo de alojamiento/ });

// By role: the common form stays mounted, hidden, with labels of its own.
const nameInput = () => screen.getByRole('textbox', { name: /^Nombre/ });
const summaryInput = () => screen.getByRole('textbox', { name: /^Descripción corta/ });

function renderChooser() {
    return render(
        <PublishKindChooser
            locale="es"
            apiUrl="http://api.test"
            trialDays={30}
        />
    );
}

async function choose(name: RegExp): Promise<void> {
    await userEvent.click(within(await question()).getByRole('radio', { name }));
    await userEvent.click(screen.getByRole('button', { name: 'Seguir' }));
}

async function offeredTypes(): Promise<string[]> {
    fireEvent.focus(typeInput() as HTMLElement);
    return (await screen.findAllByRole('option')).map((option) => option.textContent ?? '');
}

async function fillComplex(): Promise<void> {
    await userEvent.type(nameInput(), 'Cabañas Los Talas');
    await userEvent.click(screen.getByRole('radio', { name: 'Bungalows' }));
    await userEvent.click(screen.getByTestId('unit-listing-city'));
    await userEvent.type(screen.getByLabelText(/¿Cuántas unidades tenés\?/), '6');
    await userEvent.type(summaryInput(), 'Seis bungalows al río');
}

const submit = () =>
    userEvent.click(screen.getByRole('button', { name: 'Crear borrador y seguir' }));

beforeEach(() => {
    vi.clearAllMocks();
    mocks.getMine.mockResolvedValue({ ok: true, data: { 'accommodation-families': true } });
    mocks.subscribeDestination.mockResolvedValue({ ok: false, error: { status: 401 } });
    mocks.refresh.mockResolvedValue(undefined);
    mocks.start.mockResolvedValue({
        ok: true,
        data: { status: 'created', accommodationId: DRAFT_ID, accommodationSlug: 'x' }
    });
});

describe('without the function (AC-22.1)', () => {
    it.each([
        ['off', { ok: true, data: { 'accommodation-families': false } }],
        ['absent', { ok: true, data: {} }],
        ['signed out', { ok: false, error: { status: 401, message: 'x' } }],
        ['read failed', { ok: false, error: { status: 0, message: 'x' } }]
    ])('shows today form with every class, %s', async (_name, answer) => {
        // Arrange
        mocks.getMine.mockResolvedValue(answer);

        // Act
        renderChooser();
        await act(async () => {});

        // Assert
        expect(screen.queryByText('¿Qué querés publicar?')).toBeNull();
        expect(typeInput()).not.toBeNull();
        const types = await offeredTypes();
        expect(types).toHaveLength(13);
        expect(types).toEqual(expect.arrayContaining(HOTEL_LABELS));
    });

    it('keeps the form usable while the answer is pending', () => {
        // Arrange
        mocks.getMine.mockReturnValue(new Promise(() => {}));

        // Act
        renderChooser();

        // Assert
        expect(screen.queryByText('¿Qué querés publicar?')).toBeNull();
        expect(typeInput()).not.toBeNull();
    });
});

describe('the question (AC-1.1)', () => {
    it('offers three options, none selected, and no form yet', async () => {
        // Arrange / Act
        renderChooser();
        const radios = within(await question()).getAllByRole('radio');

        // Assert
        expect(radios).toHaveLength(3);
        for (const radio of radios) expect(radio).not.toBeChecked();
        expect(typeInput()).toBeNull();
        expect(screen.queryByRole('textbox')).toBeNull();
    });

    it('asks for a choice, describes the group with the error and focuses it', async () => {
        // Arrange
        renderChooser();
        const group = await question();

        // Act
        await userEvent.click(screen.getByRole('button', { name: 'Seguir' }));

        // Assert
        expect(group).toHaveAccessibleDescription(/Elegí una opción para seguir/);
        expect(within(group).getAllByRole('radio')[0]).toHaveFocus();
    });

    it('keeps a form the owner was already filling in', async () => {
        // Arrange
        let answer: (value: unknown) => void = () => {};
        mocks.getMine.mockReturnValue(
            new Promise((resolve) => {
                answer = resolve;
            })
        );
        renderChooser();
        await userEvent.type(screen.getByLabelText(/Nombre del alojamiento/), 'Casa del Río');

        // Act
        await act(async () => answer({ ok: true, data: { 'accommodation-families': true } }));

        // Assert
        expect(
            within(await question()).getByRole('radio', { name: /Un alojamiento/ })
        ).toBeChecked();
        expect(screen.getByLabelText(/Nombre del alojamiento/)).toHaveValue('Casa del Río');
        expect(screen.getByLabelText(/Nombre del alojamiento/)).toHaveFocus();
    });
});

describe('one accommodation (AC-1.4)', () => {
    it('shows the common form without the hotel classes and moves the focus to it', async () => {
        // Arrange
        renderChooser();

        // Act
        await choose(/Un alojamiento/);

        // Assert
        expect(screen.getByRole('region', { name: 'Datos de tu alojamiento' })).toHaveFocus();
        const types = await offeredTypes();
        expect(types).toHaveLength(8);
        expect(types).toEqual(expect.arrayContaining(['Bed & Breakfast', 'Habitación']));
        for (const label of HOTEL_LABELS) expect(types).not.toContain(label);
    });

    it('does not fill in a hotel class that came from an import', async () => {
        // Arrange
        renderChooser();
        await choose(/Un alojamiento/);

        // Act
        await userEvent.click(screen.getByTestId('import-toggle'));
        await userEvent.click(screen.getByRole('button', { name: 'import a hotel' }));

        // Assert
        expect(typeInput()).toHaveValue('');
    });

    it('drops a hotel class picked before the answer arrived', async () => {
        // Arrange
        let answer: (value: unknown) => void = () => {};
        mocks.getMine.mockReturnValue(
            new Promise((resolve) => {
                answer = resolve;
            })
        );
        renderChooser();
        await offeredTypes();
        await userEvent.click(screen.getByRole('option', { name: 'Hotel' }));
        expect(typeInput()).toHaveValue('Hotel');

        // Act
        await act(async () => answer({ ok: true, data: { 'accommodation-families': true } }));

        // Assert
        expect(typeInput()).toHaveValue('');
    });
});

describe('a complex (AC-1.2)', () => {
    it('asks what is rented and how many, never capacity, rooms nor price', async () => {
        // Arrange
        renderChooser();

        // Act
        await choose(/Un complejo/);

        // Assert
        const step = screen.getByRole('region', { name: 'Datos de tu complejo' });
        expect(step).toHaveFocus();
        const options = within(step)
            .getAllByRole('radio')
            .map((radio) => (radio as HTMLInputElement).value);
        expect(options).toEqual(['CABIN', 'APARTMENT', 'BUNGALOW', 'HOUSE']);
        expect(within(step).getByRole('spinbutton')).toHaveAccessibleDescription(
            /Contá todas, también las que son iguales/
        );
        expect(step.textContent).not.toMatch(/capacidad|huéspedes|dormitorio|baño|precio/i);
    });

    it('creates the draft and shows what follows', async () => {
        // Arrange
        renderChooser();
        await choose(/Un complejo/);
        await fillComplex();

        // Act
        await submit();

        // Assert
        const title = await screen.findByRole('heading', { name: 'Cabañas Los Talas' });
        expect(mocks.start).toHaveBeenCalledExactlyOnceWith({
            draft: {
                family: 'COMPLEX',
                type: 'CABIN',
                unitNoun: 'BUNGALOW',
                plannedUnitCount: 6,
                name: 'Cabañas Los Talas',
                summary: 'Seis bungalows al río',
                destinationId: CITY_ID
            }
        });
        expect(mocks.refresh).toHaveBeenCalledExactlyOnceWith({ apiUrl: 'http://api.test' });
        expect(title).toHaveFocus();
        expect(screen.getByText('Cargás tus unidades')).toBeInTheDocument();
        expect(await screen.findByText(/arrancan tus 30 días gratis/)).toBeInTheDocument();
        // `editar/unidades/` does not exist yet: the link opens the editor, not a 404.
        expect(screen.getByRole('link', { name: 'Cargar los bungalows' })).toHaveAttribute(
            'href',
            `/es/mi-cuenta/propiedades/${DRAFT_ID}/editar/`
        );
    });

    it('does not promise the trial to an owner who would not get it', async () => {
        // Arrange
        mocks.subscribeDestination.mockResolvedValue({
            ok: true,
            data: { destination: 'CHECKOUT' }
        });
        renderChooser();
        await choose(/Un complejo/);
        await fillComplex();

        // Act
        await submit();
        await screen.findByRole('heading', { name: 'Cabañas Los Talas' });
        await act(async () => {});

        // Assert
        expect(screen.queryByText(/días gratis/)).toBeNull();
        expect(screen.getByText('Publicás tu ficha')).toBeInTheDocument();
    });

    it.each(['', '0', '301', '2.5'])('rejects the count "%s" and focuses it', async (count) => {
        // Arrange
        renderChooser();
        await choose(/Un complejo/);
        await fillComplex();
        const input = screen.getByRole('spinbutton');
        fireEvent.change(input, { target: { value: count } });

        // Act
        await submit();

        // Assert
        expect(mocks.start).not.toHaveBeenCalled();
        expect(input).toBeInvalid();
        expect(input).toHaveAccessibleDescription(/entre 1 y 300/);
        expect(input).toHaveFocus();
    });

    it('sends one request for two submits in a row', async () => {
        // Arrange
        mocks.start.mockReturnValue(new Promise(() => {}));
        renderChooser();
        await choose(/Un complejo/);
        await fillComplex();
        const form = nameInput().closest('form') as HTMLFormElement;

        // Act
        act(() => {
            fireEvent.submit(form);
            fireEvent.submit(form);
        });

        // Assert
        await waitFor(() => expect(mocks.start).toHaveBeenCalledTimes(1));
    });

    it.each([
        ['network', { status: 0, message: 'x' }, /No pudimos conectar con el servidor/],
        ['503', { status: 503, message: 'x' }, /servicio de facturación/],
        [
            'function turned off',
            { status: 422, code: 'FAMILY_NOT_AVAILABLE', message: 'x' },
            /todavía no está disponible para tu cuenta/
        ]
    ])('announces a failure and keeps what was written: %s', async (_name, error, message) => {
        // Arrange
        mocks.start.mockResolvedValueOnce({ ok: false, error });
        renderChooser();
        await choose(/Un complejo/);
        await fillComplex();

        // Act
        await submit();

        // Assert
        expect(await screen.findByRole('alert')).toHaveTextContent(message);
        expect(nameInput()).toHaveValue('Cabañas Los Talas');
        expect(screen.getByRole('radio', { name: 'Bungalows' })).toBeChecked();
        expect(screen.getByRole('spinbutton')).toHaveValue(6);
        expect(summaryInput()).toHaveValue('Seis bungalows al río');
        expect(screen.getByTestId('unit-listing-city')).toHaveTextContent('Colón');

        // Act: the same form can be sent again
        await submit();

        // Assert
        expect(await screen.findByRole('heading', { name: 'Cabañas Los Talas' })).toBeVisible();
    });

    it('offers a way out at the plan limit', async () => {
        // Arrange
        mocks.start.mockResolvedValueOnce({
            ok: false,
            error: { status: 403, code: 'LIMIT_REACHED', message: 'x', details: {} }
        });
        renderChooser();
        await choose(/Un complejo/);
        await fillComplex();

        // Act
        await submit();

        // Assert
        await waitFor(() =>
            expect(mocks.addToast).toHaveBeenCalledWith(expect.objectContaining({ type: 'error' }))
        );
    });
});

describe('a hotel (AC-1.3)', () => {
    it('offers the five classes, explains the dorm and creates the draft', async () => {
        // Arrange
        renderChooser();
        await choose(/Un hotel o hostel/);
        const step = screen.getByRole('region', { name: 'Datos de tu hotel o hostel' });
        const classes = within(step)
            .getAllByRole('radio')
            .map((radio) => (radio as HTMLInputElement).value);
        expect(classes).toEqual(['HOTEL', 'HOSTEL', 'APART_HOTEL', 'MOTEL', 'RESORT']);
        const count = within(step).getByLabelText(/¿Cuántas habitaciones tenés\?/);
        expect(count).toHaveAccessibleDescription(/Un dormi cuenta como una habitación/);

        // Act
        await userEvent.type(nameInput(), 'Hostel La Ribera');
        await userEvent.click(screen.getByRole('radio', { name: 'Hostel' }));
        await userEvent.click(screen.getByTestId('unit-listing-city'));
        await userEvent.type(count, '12');
        await userEvent.type(summaryInput(), 'Frente a la costanera');
        await submit();

        // Assert
        expect(await screen.findByText('Cargás tus habitaciones')).toBeInTheDocument();
        expect(mocks.start).toHaveBeenCalledExactlyOnceWith({
            draft: expect.objectContaining({
                family: 'HOTEL',
                type: 'HOSTEL',
                unitNoun: 'ROOM',
                plannedUnitCount: 12
            })
        });
        expect(screen.getByRole('link', { name: 'Cargar las habitaciones' })).toBeInTheDocument();
    });

    it('asks for the class and focuses it', async () => {
        // Arrange
        renderChooser();
        await choose(/Un hotel o hostel/);
        await userEvent.type(nameInput(), 'Hostel La Ribera');

        // Act
        await submit();

        // Assert
        expect(screen.getByRole('group', { name: '¿Qué es?' })).toHaveAccessibleDescription(
            /Elegí una opción para seguir/
        );
        expect(screen.getByRole('radio', { name: 'Hotel' })).toHaveFocus();
    });
});

it('changing the choice loses nothing that was written', async () => {
    // Arrange
    renderChooser();
    await choose(/Un complejo/);
    await userEvent.type(nameInput(), 'Los Talas');

    // Act
    await userEvent.click(screen.getByRole('radio', { name: /Un alojamiento/ }));
    await userEvent.click(screen.getByRole('radio', { name: /Un hotel o hostel/ }));

    // Assert
    expect(screen.getByRole('region', { name: 'Datos de tu hotel o hostel' })).toBeVisible();
    expect(nameInput()).toHaveValue('Los Talas');
});
