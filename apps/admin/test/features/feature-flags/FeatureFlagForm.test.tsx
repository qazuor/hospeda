import { FeatureFlagAdminSchema } from '@repo/schemas';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import { beforeEach, expect, it, vi } from 'vitest';
import type { UserSelectFieldProps } from '@/components/entity-form/fields/entity-selects/UserSelectField';
import { FeatureFlagForm } from '@/features/feature-flags/components/FeatureFlagForm';
import { adminFetch } from '@/lib/api/admin-fetch';
import { expectNoUnhandledRejection } from '../../helpers/unhandled-rejection';

vi.unmock('@/hooks/use-translations');
vi.mock('@/lib/api/admin-fetch', () => ({ adminFetch: vi.fn() }));
vi.mock('@/components/entity-form/fields/entity-selects/UserSelectField', () => ({
    UserSelectField: ({ config, onChange, error }: UserSelectFieldProps) => (
        <div>
            <button
                type="button"
                onClick={() => onChange([id])}
            >
                {config.label}
            </button>
            {error && <p role="alert">{error}</p>}
        </div>
    )
}));

const id = '10000000-0000-4000-8000-000000000001';
const flag = FeatureFlagAdminSchema.parse({
    id,
    key: 'example',
    description: 'Original',
    isActive: false,
    createdAt: new Date(),
    updatedAt: new Date(),
    createdById: null,
    updatedById: null
});
const client = new QueryClient();
const page = (existing?: typeof flag) => (
    <QueryClientProvider client={client}>
        <FeatureFlagForm flag={existing} />
    </QueryClientProvider>
);
const show = (existing?: typeof flag) => render(page(existing));
const change = (name: string, value: string) =>
    fireEvent.change(screen.getByLabelText(name), { target: { value } });
const save = () => fireEvent.click(screen.getByRole('button', { name: 'Guardar' }));

beforeEach(() => vi.mocked(adminFetch).mockReset());

it('shows the invalid-key error next to the key and does not submit', async () => {
    show();
    change('Clave', 'UPPER');
    change('Descripción', 'Draft');
    expect(screen.queryByRole('alert')).not.toBeInTheDocument();
    save();
    expect(await screen.findByRole('alert')).toHaveTextContent(
        'Usá minúsculas, números y guiones.'
    );
    expect(adminFetch).not.toHaveBeenCalled();
});

it('shows the duplicate key once and retains the draft', async () => {
    vi.mocked(adminFetch).mockResolvedValueOnce(
        Response.json(
            { success: false, error: { code: 'ALREADY_EXISTS', message: 'Raw API error' } },
            { status: 409 }
        )
    );
    show();
    change('Clave', 'example');
    change('Descripción', 'Draft');
    expect(screen.queryByRole('alert')).not.toBeInTheDocument();
    await expectNoUnhandledRejection(async () => {
        save();
        expect(await screen.findByRole('alert')).toHaveTextContent(
            'Ya existe una función con esa clave.'
        );
    });
    expect(screen.getByLabelText('Descripción')).toHaveValue('Draft');
    expect(screen.queryByText('Raw API error')).not.toBeInTheDocument();
});

it('does not let the same person be in both lists', async () => {
    show();
    change('Clave', 'example');
    change('Descripción', 'Draft');
    fireEvent.click(screen.getByRole('button', { name: 'Siempre prendida para' }));
    fireEvent.click(screen.getByRole('button', { name: 'Siempre apagada para' }));
    expect(screen.queryByRole('alert')).not.toBeInTheDocument();
    save();
    expect(await screen.findByRole('alert')).toHaveTextContent(
        'Esta persona ya está en la otra lista.'
    );
    expect(adminFetch).not.toHaveBeenCalled();
});

it('hides exceptions for registered global flags', () => {
    show({ ...flag, key: 'feedback-widget' });
    expect(screen.getByText('Esta función se prende o se apaga para todos.')).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'Siempre prendida para' })).not.toBeInTheDocument();
    expect(screen.queryByText('Prendida para roles')).not.toBeInTheDocument();
});

it('patches only the changed fields without submitting the key or the emergency cut', async () => {
    vi.mocked(adminFetch).mockResolvedValueOnce(Response.json({ success: true, data: flag }));
    show(flag);
    expect(screen.getByLabelText('Clave')).toHaveAttribute('readonly');
    change('Descripción', 'Nueva descripción');
    change('Motivo del cambio (opcional)', 'Corrección');
    save();
    await waitFor(() => expect(adminFetch).toHaveBeenCalledTimes(1));
    const request = vi.mocked(adminFetch).mock.calls[0]?.[0];
    expect(request?.init?.method).toBe('PATCH');
    expect(request?.init?.body).toBe(
        JSON.stringify({ description: 'Nueva descripción', reason: 'Corrección' })
    );
});

it('does not send back a field that someone else changed while the form was open', async () => {
    vi.mocked(adminFetch).mockResolvedValueOnce(Response.json({ success: true, data: flag }));
    const { rerender } = show(flag);
    change('Descripción', 'Nueva descripción');
    rerender(page({ ...flag, enabled: true }));
    save();
    await waitFor(() => expect(adminFetch).toHaveBeenCalledTimes(1));
    expect(vi.mocked(adminFetch).mock.calls[0]?.[0]?.init?.body).toBe(
        JSON.stringify({ description: 'Nueva descripción' })
    );
});

it('does not save an edit that changes nothing', async () => {
    show(flag);
    change('Motivo del cambio (opcional)', 'Sin cambios');
    expect(screen.queryByRole('alert')).not.toBeInTheDocument();
    save();
    expect(await screen.findByRole('alert')).toHaveTextContent('No hay cambios para guardar.');
    expect(adminFetch).not.toHaveBeenCalled();
});

it('says a refusal about a field that has no slot of its own', async () => {
    vi.mocked(adminFetch).mockResolvedValueOnce(
        Response.json(
            {
                success: false,
                error: {
                    code: 'VALIDATION_ERROR',
                    messageKey: 'zodError.common.required',
                    details: [
                        {
                            field: 'enabledForRoles',
                            messageKey: 'zodError.common.required',
                            code: 'INVALID_TYPE'
                        }
                    ]
                }
            },
            { status: 400 }
        )
    );
    show(flag);
    change('Descripción', 'Nueva descripción');
    save();
    expect(await screen.findByTestId('form-error-summary')).toBeInTheDocument();
});
