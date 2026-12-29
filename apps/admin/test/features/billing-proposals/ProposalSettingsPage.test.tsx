/** The settings page of the proposals over a stubbed API, with the Spanish texts (HOS-3310). */

import { COMMERCIAL_PROPOSAL_DEFAULTS, PermissionEnum } from '@repo/schemas';
import { act, fireEvent, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { ProposalSettingsPage } from '@/features/billing-proposals/components/ProposalSettingsPage';
import { renderWithProviders } from '../../helpers/render-with-providers';

vi.unmock('@/hooks/use-translations');

const auth = vi.hoisted(() => ({ permissions: [] as string[] }));
vi.mock('@/hooks/use-user-permissions', () => ({
    useUserPermissions: () => auth.permissions
}));
const blocker = vi.hoisted(() => ({ isDirty: (): boolean => false }));
vi.mock('@/components/shared/UnsavedChangesGuard', () => ({
    UnsavedChangesGuard: ({ isDirty }: { readonly isDirty: () => boolean }) => {
        blocker.isDirty = isDirty;
        return null;
    }
}));

const addToast = vi.hoisted(() => vi.fn());
vi.mock('@/hooks/use-toast', () => ({ useToast: () => ({ addToast }) }));

const URL_SETTING = 'http://api.test/api/v1/admin/platform-settings/commercial.proposalDefaults';
const stored = {
    validityDays: 20,
    conditions: { es: 'Condiciones vigentes', en: 'Current conditions', pt: '' }
};

const fetchMock = vi.fn();
const reply = ({ status = 200, body }: { readonly status?: number; readonly body: unknown }) =>
    new Response(JSON.stringify(body), { status });

/** Answers the read with a row and each save with what `onSave` returns. */
function serve({
    value = stored as unknown,
    onSave
}: {
    readonly value?: unknown;
    readonly onSave?: () => Response;
} = {}) {
    let current = value;
    fetchMock.mockImplementation(async (_url: string, init?: RequestInit) => {
        if (init?.method === 'PATCH') {
            if (onSave) return onSave();
            current = JSON.parse(String(init.body)).value;
        }
        const row = current && {
            key: 'commercial.proposalDefaults',
            value: current,
            updatedAt: '2026-12-01T00:00:00.000Z',
            updatedBy: '11111111-1111-4111-8111-111111111111'
        };
        return reply({ body: { success: true, data: row } });
    });
}

const saves = () =>
    fetchMock.mock.calls
        .filter(([, init]) => (init as RequestInit | undefined)?.method === 'PATCH')
        .map(([url, init]) => ({ url, body: JSON.parse(String((init as RequestInit).body)) }));

const user = userEvent.setup({ delay: null });
const conditions = () => screen.getByRole('textbox', { name: /^Condiciones en/ });
const validity = () => screen.getByLabelText('Validez en días');
const tab = (name: RegExp) => screen.getByRole('tab', { name });
/** The test DOM does not turn a click on the submit button into a `submit` event. */
const save = async () => {
    const button = screen.getByRole('button', { name: 'Guardar ajustes' }) as HTMLButtonElement;
    expect(button).toHaveAttribute('type', 'submit');
    await act(async () => {
        fireEvent.submit(button.form as HTMLFormElement);
    });
};
const replaceText = async (element: HTMLElement, text: string) => {
    await user.clear(element);
    if (text) await user.click(element);
    if (text) await user.paste(text);
};
const open = async () => {
    renderWithProviders(<ProposalSettingsPage />);
    await screen.findByLabelText('Validez en días');
};

beforeEach(() => {
    auth.permissions = [PermissionEnum.COMMERCIAL_PROPOSAL_MANAGE];
    fetchMock.mockReset();
    addToast.mockReset();
    vi.stubGlobal('fetch', fetchMock);
    vi.stubEnv('VITE_API_URL', 'http://api.test');
});
afterEach(() => {
    vi.unstubAllGlobals();
    vi.unstubAllEnvs();
});

it('should save the validity and the conditions of the three languages', async () => {
    serve();
    await open();
    expect(validity()).toHaveValue(20);
    expect(conditions()).toHaveValue('Condiciones vigentes');
    expect(screen.getByText(/Los cambios valen para las propuestas nuevas/)).toBeInTheDocument();

    await replaceText(validity(), '30');
    await user.click(tab(/^Portugués/));
    await replaceText(conditions(), '  Condições novas  ');
    await save();

    await waitFor(() =>
        expect(saves()).toEqual([
            {
                url: URL_SETTING,
                body: {
                    value: {
                        validityDays: 30,
                        conditions: { ...stored.conditions, pt: 'Condições novas' }
                    }
                }
            }
        ])
    );
    await waitFor(() =>
        expect(addToast).toHaveBeenCalledWith({ message: 'Ajustes guardados.', variant: 'success' })
    );
    // What stays on screen is what was saved, so leaving asks nothing.
    expect(conditions()).toHaveValue('Condições novas');
    expect(blocker.isDirty()).toBe(false);
});

it('should start from the initial texts while the setting is missing', async () => {
    serve({ value: null });
    await open();
    expect(validity()).toHaveValue(COMMERCIAL_PROPOSAL_DEFAULTS.validityDays);
    expect(conditions()).toHaveValue(COMMERCIAL_PROPOSAL_DEFAULTS.conditions.es);
});

it('should require the Spanish text and take the person to its tab', async () => {
    serve();
    await open();
    await replaceText(conditions(), '');
    expect(screen.getByText('Completá este campo.')).toBeInTheDocument();
    expect(screen.queryByText('Se usará el texto en español.')).not.toBeInTheDocument();

    await user.click(tab(/^Inglés/));
    expect(within(tab(/^Español/)).getByText('(tiene un error)')).toBeInTheDocument();
    expect(within(tab(/^Inglés/)).queryByText('(tiene un error)')).not.toBeInTheDocument();
    await save();

    expect(tab(/^Español/)).toHaveAttribute('data-state', 'active');
    await waitFor(() => expect(conditions()).toHaveFocus());
    expect(conditions()).toBeInvalid();
    expect(screen.getByRole('alert')).toHaveTextContent('No se guardó');
    expect(saves()).toEqual([]);
});

it('should say that an empty translation uses the Spanish text', async () => {
    serve();
    await open();
    await user.click(tab(/^Portugués/));
    expect(screen.getByText('Se usará el texto en español.')).toBeInTheDocument();
    await user.click(tab(/^Inglés/));
    expect(screen.queryByText('Se usará el texto en español.')).not.toBeInTheDocument();
    await replaceText(conditions(), '');
    expect(screen.getByText('Se usará el texto en español.')).toBeInTheDocument();
    await save();
    await waitFor(() => expect(saves()[0]?.body.value.conditions.en).toBe(''));
});

it('should reject an emoji and mark its tab', async () => {
    serve();
    await open();
    await user.click(tab(/^Inglés/));
    await replaceText(conditions(), 'Welcome 🎉');
    expect(screen.getByText(/caracteres que no se pueden imprimir/)).toBeInTheDocument();
    expect(within(tab(/^Inglés/)).getByText('(tiene un error)')).toBeInTheDocument();
    await save();
    expect(saves()).toEqual([]);

    await replaceText(conditions(), 'Welcome');
    expect(screen.queryByText('(tiene un error)')).not.toBeInTheDocument();
    expect(screen.queryByRole('alert')).not.toBeInTheDocument();
    expect(conditions()).toBeValid();
});

it('should count the characters and stop at 5000', async () => {
    serve();
    await open();
    expect(screen.getByText('20 de 5000 caracteres')).toBeInTheDocument();
    await replaceText(conditions(), 'a'.repeat(5001));
    expect(screen.getByText('5001 de 5000 caracteres')).toBeInTheDocument();
    expect(screen.getByText('El texto es demasiado largo.')).toBeInTheDocument();
    await save();
    expect(saves()).toEqual([]);
});

it.each(['0', '366', ''])('should not save a validity of "%s" days', async (text) => {
    serve();
    await open();
    await replaceText(validity(), text);
    expect(validity()).toBeInvalid();
    expect(screen.queryByRole('alert')).not.toBeInTheDocument();
    await save();
    await waitFor(() => expect(validity()).toHaveFocus());
    expect(screen.getByRole('alert')).toHaveTextContent('No se guardó');
    // The second attempt takes the person back to the field.
    screen.getByRole('button', { name: 'Guardar ajustes' }).focus();
    await save();
    await waitFor(() => expect(validity()).toHaveFocus());
    expect(saves()).toEqual([]);
});

it('should keep what was typed when the tab changes', async () => {
    serve();
    await open();
    await replaceText(conditions(), 'Sin guardar');
    await user.click(tab(/^Inglés/));
    expect(conditions()).toHaveValue('Current conditions');
    await user.click(tab(/^Español/));
    expect(conditions()).toHaveValue('Sin guardar');
    expect(blocker.isDirty()).toBe(true);
});

it('should keep what was typed and say so when saving fails', async () => {
    serve({ onSave: () => reply({ status: 500, body: { success: false, error: {} } }) });
    await open();
    await replaceText(conditions(), 'Nuevas');
    await save();
    expect(await screen.findByRole('alert')).toHaveTextContent('No pudimos guardar los ajustes');
    await waitFor(() => expect(screen.getByRole('alert')).toHaveFocus());
    expect(conditions()).toHaveValue('Nuevas');
    expect(conditions()).toBeEnabled();
    expect(blocker.isDirty()).toBe(true);
    expect(addToast).not.toHaveBeenCalled();
});

it('should show no form when the read fails, and load it on retry', async () => {
    fetchMock.mockImplementation(async () => reply({ status: 500, body: { success: false } }));
    renderWithProviders(<ProposalSettingsPage />);
    expect(screen.getByRole('status')).toHaveTextContent('Cargando los ajustes');
    expect(await screen.findByRole('alert')).toHaveTextContent('No pudimos cargar los ajustes');
    expect(screen.queryByRole('button', { name: 'Guardar ajustes' })).not.toBeInTheDocument();

    serve();
    await user.click(within(screen.getByRole('alert')).getByRole('button'));
    expect(await screen.findByLabelText('Validez en días')).toHaveValue(20);
});

it('should not read the setting without the permission', () => {
    serve();
    auth.permissions = [PermissionEnum.BILLING_SETTINGS_VIEW];
    renderWithProviders(<ProposalSettingsPage />);
    expect(screen.getByRole('alert')).toHaveTextContent('No tenés permiso');
    expect(fetchMock).not.toHaveBeenCalled();
});
