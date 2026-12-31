/** The two agreement settings over a stubbed API, with the Spanish texts (HOS-3471). */
import { AGREEMENT_DEFAULTS, PermissionEnum } from '@repo/schemas';
import { act, fireEvent, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { AgreementSettingsPage } from '@/features/billing-agreements/components/AgreementSettingsPage';
import { renderWithProviders } from '../../helpers/render-with-providers';

vi.unmock('@/hooks/use-translations');

const auth = vi.hoisted(() => ({ permissions: [] as string[] }));
vi.mock('@/hooks/use-user-permissions', () => ({
    useUserPermissions: () => auth.permissions
}));
const blocker = vi.hoisted(() => ({ isDirty: (): boolean => false, mounted: 0 }));
vi.mock('@/components/shared/UnsavedChangesGuard', () => ({
    UnsavedChangesGuard: ({ isDirty }: { readonly isDirty: () => boolean }) => {
        blocker.isDirty = isDirty;
        return <span data-testid="dirty-guard" />;
    }
}));
const addToast = vi.hoisted(() => vi.fn());
vi.mock('@/hooks/use-toast', () => ({ useToast: () => ({ addToast }) }));

const BASE = 'http://api.test/api/v1/admin/platform-settings/';
const DEFAULTS = 'billing.agreementDefaults';
const INSTRUCTIONS = 'billing.manualPaymentInstructions';
const fetchMock = vi.fn();

/** Answers reads with the stored rows; each save echoes, or returns `saveStatus`. */
function serve({ rows = {} as Record<string, unknown>, readStatus = 200, saveStatus = 200 } = {}) {
    const stored = { ...rows };
    fetchMock.mockImplementation(async (url: string, init?: RequestInit) => {
        const key = url.slice(BASE.length);
        const isSave = init?.method === 'PATCH';
        const status = isSave ? saveStatus : readStatus;
        if (status !== 200)
            return new Response(
                JSON.stringify({ success: false, error: { code: 'X', message: 'raw' } }),
                { status }
            );
        if (isSave) stored[key] = JSON.parse(String(init.body)).value;
        const data = stored[key]
            ? {
                  key,
                  value: stored[key],
                  updatedAt: '2026-12-01T00:00:00.000Z',
                  updatedBy: '11111111-1111-4111-8111-111111111111'
              }
            : null;
        return new Response(JSON.stringify({ success: true, data }), { status: 200 });
    });
}

const saves = () =>
    fetchMock.mock.calls
        .filter(([, init]) => (init as RequestInit | undefined)?.method === 'PATCH')
        .map(([url, init]) => ({ url, body: JSON.parse(String((init as RequestInit).body)) }));

const user = userEvent.setup({ delay: null });
const howTo = () => screen.getByRole('textbox', { name: 'Texto de cómo pagar' });
const saveText = () => screen.getByRole('button', { name: 'Guardar texto' });
/** The test DOM does not turn a click on the submit button into a `submit` event. */
const submit = async (button: HTMLElement) => {
    await act(async () => {
        fireEvent.submit(button.closest('form') as HTMLFormElement);
    });
};

async function open() {
    renderWithProviders(<AgreementSettingsPage />);
    await screen.findByRole('textbox', { name: 'Texto de cómo pagar' });
    await screen.findByRole('button', { name: 'Guardar valores' });
}

beforeEach(() => {
    vi.stubEnv('VITE_API_URL', 'http://api.test');
    vi.stubGlobal('fetch', fetchMock);
    auth.permissions = [PermissionEnum.BILLING_MANAGE_AGREEMENTS];
});
afterEach(() => {
    fetchMock.mockReset();
    addToast.mockReset();
    vi.unstubAllGlobals();
    vi.unstubAllEnvs();
});

describe('how to pay text', () => {
    it('saves what was typed, with its line breaks and markup as plain text', async () => {
        serve();
        await open();
        const text = 'CBU 123\n<b>alias</b> hospeda';
        fireEvent.change(howTo(), { target: { value: text } });
        await submit(saveText());
        await waitFor(() => expect(addToast).toHaveBeenCalled());
        expect(saves()).toEqual([{ url: `${BASE}${INSTRUCTIONS}`, body: { value: { text } } }]);
        expect(howTo()).toHaveValue(text);
        expect(blocker.isDirty()).toBe(false);
    });

    it('accepts an empty text', async () => {
        serve({ rows: { [INSTRUCTIONS]: { text: 'Old' } } });
        await open();
        await user.clear(howTo());
        await submit(saveText());
        await waitFor(() => expect(addToast).toHaveBeenCalled());
        expect(saves()[0]?.body).toEqual({ value: { text: '' } });
    });

    it('takes 2000 characters and refuses 2001 without calling the API', async () => {
        serve();
        await open();
        fireEvent.change(howTo(), { target: { value: 'a'.repeat(2001) } });
        expect(screen.getByRole('alert')).toHaveTextContent('no puede superar los 2000');
        expect(howTo()).toHaveAccessibleDescription(/no puede superar los 2000/);
        expect(saveText()).toBeDisabled();
        await submit(saveText());
        expect(saves()).toEqual([]);
        fireEvent.change(howTo(), { target: { value: 'a'.repeat(2000) } });
        expect(screen.queryByRole('alert')).not.toBeInTheDocument();
        await submit(saveText());
        await waitFor(() => expect(saves()).toHaveLength(1));
    });

    it.each([
        [403, 'No tenés permiso para ver ni cambiar esta configuración.'],
        [400, 'La API rechazó los valores.'],
        [500, 'No pudimos completar la operación.']
    ])('explains a %s on save and keeps what was typed', async (saveStatus, message) => {
        serve({ saveStatus });
        await open();
        fireEvent.change(howTo(), { target: { value: 'Pending' } });
        await submit(saveText());
        expect(await screen.findByRole('alert')).toHaveTextContent(message);
        expect(howTo()).toHaveValue('Pending');
        expect(addToast).not.toHaveBeenCalled();
        expect(blocker.isDirty()).toBe(true);
    });
});

describe('agreement defaults', () => {
    const card = () => screen.getByRole('region', { name: 'Valores por defecto de los acuerdos' });
    const save = () => screen.getByRole('button', { name: 'Guardar valores' });
    const field = (name: RegExp) => within(card()).getByLabelText(name);

    it('starts from the values in force when nothing was saved, in pesos', async () => {
        serve();
        await open();
        expect(field(/Días de gracia/)).toHaveValue(String(AGREEMENT_DEFAULTS.defaultGraceDays));
        expect(field(/Cobro máximo/)).toHaveValue('2000000');
        expect(blocker.isDirty()).toBe(false);
    });

    it('sends the whole value, with the amount in centavos', async () => {
        serve();
        await open();
        fireEvent.change(field(/Cobro máximo/), { target: { value: '1.500,50' } });
        fireEvent.change(field(/Días de gracia/), { target: { value: '0' } });
        expect(blocker.isDirty()).toBe(true);
        await submit(save());
        await waitFor(() => expect(addToast).toHaveBeenCalled());
        expect(saves()).toEqual([
            {
                url: `${BASE}${DEFAULTS}`,
                body: {
                    value: { ...AGREEMENT_DEFAULTS, defaultGraceDays: 0, maxChargeMinor: 150_050 }
                }
            }
        ]);
        expect(field(/Cobro máximo/)).toHaveValue('1500,50');
        expect(blocker.isDirty()).toBe(false);
    });

    it('names each wrong field and saves nothing', async () => {
        serve();
        await open();
        fireEvent.change(field(/Días de gracia/), { target: { value: '1,5' } });
        fireEvent.change(field(/Cobro máximo/), { target: { value: '14,99' } });
        fireEvent.change(field(/Vigencia del enlace y de la oferta/), { target: { value: '61' } });
        fireEvent.change(field(/trabado/), { target: { value: '' } });
        await submit(save());
        const alerts = within(card()).getAllByRole('alert');
        expect(alerts).toHaveLength(4);
        expect(alerts.map((alert) => alert.textContent?.replace(/\s/g, ' '))).toEqual([
            'Ingresá un número entero, de 0 en adelante.',
            'Ingresá un importe entre $ 15,00 ARS y $ 2.000.000,00 ARS.',
            'Ingresá un número entero entre 1 y 60.',
            'Ingresá un número entero entre 1 y 168.'
        ]);
        expect(field(/Vigencia del enlace y de la oferta/)).toHaveAttribute('aria-invalid', 'true');
        expect(saves()).toEqual([]);
    });
});

describe('access', () => {
    it('guards both cards with one dirty check', async () => {
        serve();
        await open();
        expect(screen.getAllByTestId('dirty-guard')).toHaveLength(1);
        fireEvent.change(howTo(), { target: { value: 'x' } });
        expect(blocker.isDirty()).toBe(true);
    });

    it('asks nothing of the API without BILLING_MANAGE_AGREEMENTS', () => {
        serve();
        auth.permissions = Object.values(PermissionEnum).filter(
            (permission) => permission !== PermissionEnum.BILLING_MANAGE_AGREEMENTS
        );
        renderWithProviders(<AgreementSettingsPage />);
        expect(screen.getByRole('alert')).toHaveTextContent('No tenés permiso');
        expect(screen.queryByRole('textbox')).not.toBeInTheDocument();
        expect(fetchMock).not.toHaveBeenCalled();
    });

    it('shows a refused read without any form to save over the stored value', async () => {
        serve({ readStatus: 403 });
        renderWithProviders(<AgreementSettingsPage />);
        await waitFor(() => expect(screen.getAllByRole('alert')).toHaveLength(2), {
            timeout: 5000
        });
        for (const alert of screen.getAllByRole('alert')) {
            expect(alert).toHaveTextContent('No tenés permiso');
        }
        expect(screen.queryByRole('textbox')).not.toBeInTheDocument();
    });
});
