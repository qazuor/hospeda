/**
 * HOS-4048: the category in the form of a new accommodation. A complex or hotel is offered only for
 * an owner who is known to have them on, and a common listing sends exactly what it always did.
 */
import { PermissionEnum } from '@repo/schemas';
import { fireEvent, screen, waitFor, within } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { Route } from '@/routes/_authed/catalogo/alojamientos/new';
import { renderWithProviders } from '../helpers/render-with-providers';

vi.mock('@/hooks/use-translations', async () => {
    const { useTranslations } = await vi.importActual<typeof import('@repo/i18n')>('@repo/i18n');
    return { useTranslations };
});
vi.mock('@/hooks/use-user-permissions', async (original) => ({
    ...(await original<object>()),
    useUserPermissions: () => Object.values(PermissionEnum)
}));

/** The choices as plain controls: what matters here is which ones are offered. */
vi.mock('@/components/entity-form/fields', async (original) => {
    interface Props {
        readonly config: { readonly id: string; readonly description?: string };
        readonly value?: string;
        readonly onChange?: (value: unknown) => void;
        readonly errorMessage?: string;
        readonly options?: readonly { readonly value: string; readonly label: string }[];
    }
    const Plain = ({ config, value, onChange, errorMessage, options }: Props) => (
        <div data-testid={config.id}>
            <p>{config.description}</p>
            {options ? (
                <select
                    aria-label={config.id}
                    value={value ?? ''}
                    onChange={({ target }) => onChange?.(target.value)}
                >
                    <option value="" />
                    {options.map((option) => (
                        <option
                            key={option.value}
                            value={option.value}
                        >
                            {option.label}
                        </option>
                    ))}
                </select>
            ) : (
                <input
                    aria-label={config.id}
                    value={value ?? ''}
                    onChange={({ target }) => onChange?.(target.value)}
                />
            )}
            {errorMessage ? <p role="alert">{errorMessage}</p> : null}
        </div>
    );
    return {
        ...(await original<object>()),
        SelectField: Plain,
        UserSelectField: Plain,
        DestinationSelectField: Plain
    };
});

const WITH = '550e8400-e29b-41d4-a716-446655440001';
const ALSO_WITH = '550e8400-e29b-41d4-a716-446655440002';
const WITHOUT = '550e8400-e29b-41d4-a716-446655440003';
const DESTINATION = '550e8400-e29b-41d4-a716-446655440009';
const sent: Record<string, unknown>[] = [];
let askedOwners: string[] = [];
let availabilityOf: (ownerId: string) => Response | Promise<Response>;
let answerCreate: () => Response;

const available = (isAvailable: boolean) => Response.json({ success: true, data: { isAvailable } });
const refuse = (code: string) =>
    Response.json({ success: false, error: { code, message: 'refused' } }, { status: 422 });

beforeEach(() => {
    sent.length = 0;
    askedOwners = [];
    availabilityOf = (ownerId) => available(ownerId !== WITHOUT);
    answerCreate = () => Response.json({ success: true, data: { id: WITH } }, { status: 201 });
    vi.stubGlobal(
        'fetch',
        vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
            const url = new URL(String(input), 'http://localhost');
            if (url.pathname.endsWith('/family-availability')) {
                const ownerId = url.searchParams.get('ownerId') ?? '';
                askedOwners.push(ownerId);
                return availabilityOf(ownerId);
            }
            if (init?.method === 'POST' && url.pathname === '/api/v1/admin/accommodations') {
                sent.push(JSON.parse(String(init.body)));
                return answerCreate();
            }
            return Response.json({ success: true, data: {} });
        })
    );
});
afterEach(() => vi.unstubAllGlobals());

const set = (field: string, value: string) =>
    fireEvent.change(screen.getByLabelText(field), { target: { value } });
const optionsOf = (field: string) =>
    within(screen.getByLabelText(field))
        .getAllByRole('option')
        .map((option) => (option as HTMLOptionElement).value)
        .filter(Boolean);
const text = (id: string, value: string) => {
    const field = document.getElementById(`field-${id}`) as HTMLInputElement | null;
    if (!field) throw new Error(`Missing field ${id}`);
    fireEvent.change(field, { target: { value } });
};
const SUMMARY = 'Un lugar tranquilo cerca del río para descansar.';
const DESCRIPTION = 'Un lugar amplio, con parque y parrilla, a pocas cuadras del río Uruguay.';

async function openForm(ownerId?: string) {
    const Page = Route.options.component;
    if (!Page) throw new Error('The create route has no component');
    renderWithProviders(<Page />);
    await screen.findByLabelText('family');
    text('name', 'Los Aromos');
    text('summary', SUMMARY);
    text('description', DESCRIPTION);
    set('destinationId', DESTINATION);
    if (ownerId) set('ownerId', ownerId);
}
const offersEverything = () =>
    waitFor(() => expect(optionsOf('family')).toEqual(['SINGLE', 'COMPLEX', 'HOTEL']));
const create = () =>
    fireEvent.click(screen.getAllByRole('button', { name: /Crear/ }).at(-1) as HTMLElement);

describe('which categories are offered', () => {
    it('is only the common one until there is an owner', async () => {
        await openForm();
        expect(optionsOf('family')).toEqual(['SINGLE']);
        expect(askedOwners).toEqual([]);
        expect(screen.getByText(/primero elegí el propietario/)).toBeInTheDocument();
    });

    it('is only the common one while nobody knows, and then what the owner can have', async () => {
        let answer: (response: Response) => void = () => undefined;
        availabilityOf = () => new Promise((resolve) => (answer = resolve));
        await openForm(WITH);
        expect(await screen.findByText(/Estamos viendo/)).toBeInTheDocument();
        expect(optionsOf('family')).toEqual(['SINGLE']);
        await waitFor(() => expect(askedOwners).toEqual([WITH]));
        answer(available(true));
        await offersEverything();
    });

    it.each([
        ['the owner cannot have them', () => available(false), /solo puede tener/],
        [
            'the question fails',
            () => Response.json({ success: false, error: { code: 'X' } }, { status: 403 }),
            /No pudimos ver/
        ]
    ])('is only the common one when %s', async (_name, answer, message) => {
        availabilityOf = answer;
        await openForm(WITHOUT);
        expect(await screen.findByText(message)).toBeInTheDocument();
        expect(optionsOf('family')).toEqual(['SINGLE']);
        // As always, it can be of any class.
        expect(optionsOf('type')).toContain('HOTEL');
    });

    it('asks again for another owner and drops a category that one cannot have', async () => {
        await openForm(WITH);
        await offersEverything();
        set('family', 'COMPLEX');
        set('unitNoun', 'BUNGALOW');
        set('ownerId', WITHOUT);
        await screen.findByText(/solo puede tener/);
        expect(screen.getByLabelText('family')).toHaveValue('SINGLE');
        expect(screen.queryByLabelText('unitNoun')).toBeNull();
        expect(askedOwners).toEqual([WITH, WITHOUT]);
    });
});

describe('what the category decides', () => {
    it('is the classes and the words that are offered', async () => {
        await openForm(ALSO_WITH);
        await offersEverything();
        expect(optionsOf('type')).not.toContain('HOTEL');
        set('type', 'CAMPING');

        set('family', 'COMPLEX');
        await waitFor(() =>
            expect(optionsOf('type').sort()).toEqual(['APARTMENT', 'CABIN', 'HOUSE'])
        );
        expect(screen.getByLabelText('type')).toHaveValue('');
        expect(optionsOf('unitNoun')).toEqual(['CABIN', 'APARTMENT', 'BUNGALOW', 'HOUSE']);

        set('family', 'HOTEL');
        await waitFor(() => expect(optionsOf('unitNoun')).toEqual(['ROOM']));
        expect(screen.getByLabelText('unitNoun')).toHaveValue('ROOM');
        expect(optionsOf('type')).toContain('HOSTEL');
    });
});

describe('what is sent', () => {
    it('is exactly what it always was for a common listing', async () => {
        await openForm(WITH);
        await offersEverything();
        // Chosen and then taken back.
        set('family', 'COMPLEX');
        set('unitNoun', 'CABIN');
        set('family', 'SINGLE');
        set('type', 'CABIN');
        create();
        await waitFor(() => expect(sent).toHaveLength(1));
        expect(sent[0]).toEqual({
            name: 'Los Aromos',
            summary: SUMMARY,
            description: DESCRIPTION,
            type: 'CABIN',
            destinationId: DESTINATION,
            ownerId: WITH
        });
    });

    it('has the category and the word for a complex', async () => {
        await openForm(WITH);
        await offersEverything();
        set('family', 'COMPLEX');
        set('type', 'CABIN');
        create();
        // Without the word nothing travels.
        expect(await within(screen.getByTestId('unitNoun')).findByRole('alert')).toBeVisible();
        expect(sent).toHaveLength(0);

        set('unitNoun', 'BUNGALOW');
        create();
        await waitFor(() => expect(sent).toHaveLength(1));
        expect(sent[0]).toMatchObject({ family: 'COMPLEX', unitNoun: 'BUNGALOW', type: 'CABIN' });
    });
});

describe('a refused creation', () => {
    async function createComplex() {
        await openForm(WITH);
        await offersEverything();
        set('family', 'COMPLEX');
        set('unitNoun', 'CABIN');
        set('type', 'CABIN');
        create();
        await waitFor(() => expect(sent).toHaveLength(1));
    }

    it('tells next to the category that the owner cannot have it, and asks again', async () => {
        answerCreate = () => {
            availabilityOf = () => available(false);
            return refuse('FAMILY_NOT_AVAILABLE');
        };
        await createComplex();
        expect(
            await within(screen.getByTestId('family')).findByText(/no puede tener complejos/)
        ).toBeInTheDocument();
        await screen.findByText(/solo puede tener/);
        expect(optionsOf('family')).toEqual(['SINGLE']);
        // What was written stays.
        expect(document.getElementById('field-name')).toHaveValue('Los Aromos');
    });

    it('tells next to the class that it does not go with the category', async () => {
        answerCreate = () => refuse('TYPE_NOT_ALLOWED_FOR_FAMILY');
        await createComplex();
        expect(
            await within(screen.getByTestId('type')).findByText(/no va con la categoría/)
        ).toBeInTheDocument();
    });
});
