import { AGREEMENT_DEFAULTS, PermissionEnum } from '@repo/schemas';
import { QueryClientProvider } from '@tanstack/react-query';
import { act, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { AgreementWizardScreen } from '@/features/billing-agreements/components/wizard/AgreementWizardScreen';
import { createTestQueryClient } from '../../helpers/create-test-query-client';
import { renderWithProviders } from '../../helpers/render-with-providers';
import { BASE, PLAN, VERSION } from './private-plan-fixture';
import { eligibility, next, wizardServer } from './wizard-harness';

vi.unmock('@/hooks/use-translations');
const state = vi.hoisted(() => ({
    permissions: [] as string[],
    dirty: (): boolean => false,
    http: vi.fn(),
    navigate: vi.fn(),
    preview: {
        valid: true,
        problems: [] as unknown[],
        blocking: [] as unknown[],
        warnings: [] as unknown[]
    },
    offerMode: 'success',
    eligibility: {} as Record<string, unknown>
}));
vi.mock('@/lib/api/admin-fetch', () => ({ adminFetch: state.http }));
vi.mock('@/components/entity-form/fields/entity-selects/utils/user-api.utils', () => ({
    searchUsers: async () => [{ value: BASE, label: 'Client', description: 'client' }]
}));
vi.mock('@/hooks/use-user-permissions', () => ({ useUserPermissions: () => state.permissions }));
vi.mock('@/hooks/use-auth-context', () => ({ useAuthContext: () => ({ user: { id: 'staff' } }) }));
vi.mock('@tanstack/react-router', async (importOriginal) => ({
    ...(await importOriginal<typeof import('@tanstack/react-router')>()),
    useNavigate: () => state.navigate,
    Link: ({ children }: { children: React.ReactNode }) => <span>{children}</span>
}));
vi.mock('@/components/shared/UnsavedChangesGuard', () => ({
    UnsavedChangesGuard: ({ isDirty }: { isDirty: () => boolean }) => {
        state.dirty = isDirty;
        return null;
    }
}));
vi.mock('@/hooks/use-platform-setting', () => ({
    usePlatformSetting: ({ key }: { key: string }) => ({
        data: {
            row: {
                value:
                    key === 'billing.agreementDefaults'
                        ? AGREEMENT_DEFAULTS
                        : { text: 'Test account 42' }
            }
        },
        refetch: vi.fn()
    })
}));
beforeEach(() => {
    vi.stubEnv('VITE_API_URL', 'https://api.example.test');
    state.permissions = [PermissionEnum.BILLING_MANAGE_AGREEMENTS];
    state.navigate.mockReset();
    state.http.mockReset();
    state.offerMode = 'success';
    state.eligibility = {};
    state.preview = { valid: true, problems: [], blocking: [], warnings: [] };
    state.http.mockImplementation(wizardServer(state));
});
const writes = () =>
    state.http.mock.calls.filter(
        ([input]) => input.url.endsWith('/agreements') && input.init.method === 'POST'
    );
describe('prefilled agreement wizard', () => {
    it('clears a prefilled private version absent from the current catalog', async () => {
        renderWithProviders(
            <AgreementWizardScreen
                initialDraft={{
                    customer: {
                        kind: 'NEW',
                        email: 'guest@example.com',
                        name: 'Guest Name',
                        customerAsked: true
                    },
                    tradeName: 'Prefilled',
                    lines: [{ vertical: 'partner', planVersionId: PLAN }]
                }}
            />
        );
        await next();
        await screen.findByText('El plan cambió. Elegí su versión vigente.');
        expect(screen.getByLabelText('Elegí un plan')).toHaveValue('');
        expect(screen.getByRole('button', { name: 'Siguiente' })).toBeDisabled();
    });
    it('opens an editable prefill, rereads eligibility and sends nothing until Offer', async () => {
        renderWithProviders(
            <AgreementWizardScreen
                initialDraft={{
                    customer: { kind: 'EXISTING', userId: BASE },
                    tradeName: 'Prefilled',
                    lines: [{ vertical: 'partner', planVersionId: VERSION }],
                    items: ['Photos'],
                    paymentMethod: 'CARD',
                    cycle: 'annual',
                    amountMinor: 100000,
                    graceDays: 5
                }}
            />
        );
        await screen.findByDisplayValue('Prefilled');
        expect(state.http.mock.calls.some(([input]) => input.url.endsWith('/eligibility'))).toBe(
            true
        );
        fireEvent.change(screen.getByLabelText('Nombre comercial'), {
            target: { value: 'Edited' }
        });
        await next();
        await screen.findByRole('option', { name: 'Plan negociado' });
        expect(screen.queryByText(/Partner sugerido/)).toBeNull();
        expect(screen.getByLabelText('Elegí un plan')).toHaveValue(VERSION);
        await next();
        expect(screen.getByLabelText('Beneficio 1')).toHaveValue('Photos');
        fireEvent.change(screen.getByLabelText('Beneficio 1'), {
            target: { value: 'Edited photos' }
        });
        await next();
        expect(screen.getByLabelText('Importe en pesos enteros')).toHaveValue('1000');
        fireEvent.change(screen.getByLabelText('Importe en pesos enteros'), {
            target: { value: '2000' }
        });
        await next();
        await screen.findByRole('button', { name: 'Ofrecer' });
        expect(writes()).toHaveLength(0);
        fireEvent.click(screen.getByLabelText(/Revisé las condiciones/));
        fireEvent.click(screen.getByRole('button', { name: 'Ofrecer' }));
        await waitFor(() => expect(writes()).toHaveLength(1));
        expect(JSON.parse(writes()[0]?.[0].init.body)).toMatchObject({
            tradeName: 'Edited',
            amountMinor: 200000,
            items: ['Edited photos']
        });
    });
    it('keeps the edited wizard mounted when a later eligibility reread fails', async () => {
        const { queryClient } = renderWithProviders(
            <AgreementWizardScreen
                initialDraft={{
                    customer: { kind: 'EXISTING', userId: BASE },
                    tradeName: 'Prefilled'
                }}
                initialCustomerName="Client label"
            />
        );
        await screen.findByText('Cliente elegido: Client label');
        fireEvent.change(screen.getByLabelText('Nombre comercial'), {
            target: { value: 'Edited' }
        });
        state.http.mockImplementation(async () => {
            throw new TypeError('offline');
        });
        await act(async () => {
            await queryClient.refetchQueries();
        });
        await waitFor(() =>
            expect(
                queryClient.getQueryState(['billing-agreements', 'eligibility', BASE])?.status
            ).toBe('error')
        );
        // The query notifies its observers on a timer.
        await act(async () => new Promise<void>((resolve) => setTimeout(resolve, 20)));
        expect(screen.getByLabelText('Nombre comercial')).toHaveValue('Edited');
    });
    it('opens no field until eligibility is read now, even over a cached answer', async () => {
        let release: () => void = () => {};
        const respond = state.http.getMockImplementation();
        state.http.mockImplementation(async (input: { url: string; init: RequestInit }) => {
            if (input.url.endsWith('/eligibility'))
                await new Promise<void>((resolve) => {
                    release = resolve;
                });
            return respond?.(input);
        });
        const client = createTestQueryClient();
        client.setQueryData(['billing-agreements', 'eligibility', BASE], eligibility);
        render(
            <QueryClientProvider client={client}>
                <AgreementWizardScreen
                    initialDraft={{ customer: { kind: 'EXISTING', userId: BASE } }}
                />
            </QueryClientProvider>
        );
        expect(screen.queryByLabelText('Nombre comercial')).toBeNull();
        await act(async () => release());
        expect(await screen.findByLabelText('Nombre comercial')).toBeVisible();
    });
    it('clears every unavailable prefilled plan, not only the last one', async () => {
        renderWithProviders(
            <AgreementWizardScreen
                initialDraft={{
                    customer: { kind: 'NEW', email: 'guest@example.com', name: 'Guest Name' },
                    tradeName: 'Prefilled',
                    lines: [
                        { vertical: 'partner', planVersionId: PLAN },
                        { vertical: 'venue', planVersionId: PLAN }
                    ]
                }}
            />
        );
        await waitFor(() =>
            expect(screen.getAllByText('El plan cambió. Elegí su versión vigente.')).toHaveLength(2)
        );
        for (const select of screen.getAllByLabelText('Elegí un plan'))
            expect(select).toHaveValue('');
    });
    it('keeps prefilled terms when the first customer is picked over an unusable one', async () => {
        renderWithProviders(
            <AgreementWizardScreen
                initialDraft={{
                    customer: { kind: 'NEW', email: 'not-an-email', name: 'Guest Name' },
                    tradeName: 'Prefilled',
                    items: ['Photos'],
                    lines: [{ vertical: 'partner', planVersionId: VERSION }]
                }}
            />
        );
        expect(screen.getByLabelText('Buscá por correo o nombre')).toHaveValue('');
        expect(screen.getByLabelText('Nombre comercial')).toHaveValue('Prefilled');
        fireEvent.change(screen.getByLabelText('Buscá por correo o nombre'), {
            target: { value: 'Client' }
        });
        fireEvent.click(screen.getByRole('button', { name: 'Buscar' }));
        fireEvent.click(await screen.findByRole('button', { name: /Client/ }));
        await screen.findByText('Cliente elegido: Client · client');
        expect(screen.getByLabelText('Nombre comercial')).toHaveValue('Prefilled');
        await next();
        expect(await screen.findByLabelText('Elegí un plan')).toHaveValue(VERSION);
        await waitFor(() =>
            expect(screen.getByRole('button', { name: 'Siguiente' })).toBeEnabled()
        );
        await next();
        expect(screen.getByLabelText('Beneficio 1')).toHaveValue('Photos');
    });
    it('does not inject Partner when a partial prefill has no lines', async () => {
        renderWithProviders(
            <AgreementWizardScreen
                initialDraft={{
                    customer: {
                        kind: 'NEW',
                        email: 'guest@example.com',
                        name: 'Guest Name',
                        customerAsked: true
                    },
                    tradeName: 'Prefilled'
                }}
            />
        );
        expect(screen.getByLabelText('Buscá por correo o nombre')).toHaveValue('guest@example.com');
        await next();
        expect(screen.queryByLabelText('Elegí un plan')).toBeNull();
        expect(screen.getByRole('button', { name: /Agregar Partner/ })).toBeEnabled();
        expect(writes()).toHaveLength(0);
    });
    const partnerLine = {
        customer: { kind: 'NEW', email: 'guest@example.com', name: 'Guest', customerAsked: true },
        tradeName: 'Prefilled',
        items: ['Photos'],
        lines: [{ vertical: 'partner', planVersionId: VERSION }],
        paymentMethod: 'MANUAL',
        cycle: 'monthly',
        amountMinor: 100000
    };
    it('suggests Partner again once the prefilled terms are discarded for another customer', async () => {
        renderWithProviders(<AgreementWizardScreen initialDraft={partnerLine} />);
        fireEvent.change(screen.getByLabelText('Buscá por correo o nombre'), {
            target: { value: 'new@example.com' }
        });
        fireEvent.click(screen.getByRole('button', { name: 'Buscar' }));
        await screen.findByText(/No hay una cuenta con ese correo/);
        fireEvent.change(screen.getByLabelText('Nombre del cliente'), {
            target: { value: 'New Customer' }
        });
        fireEvent.change(screen.getByLabelText('Nombre comercial'), {
            target: { value: 'New business' }
        });
        fireEvent.click(screen.getByLabelText('El cliente pidió que creemos su cuenta.'));
        await next();
        expect(await screen.findByText(/Partner sugerido/)).toBeVisible();
    });
    it('suggests Partner again after switching to the existing account of a taken email', async () => {
        state.offerMode = 'conflict';
        renderWithProviders(<AgreementWizardScreen initialDraft={partnerLine} />);
        await next();
        await screen.findByRole('option', { name: 'Plan negociado' });
        await next();
        await next();
        await next();
        await screen.findByRole('button', { name: 'Ofrecer' });
        fireEvent.click(screen.getByLabelText(/Revisé las condiciones/));
        fireEvent.click(screen.getByRole('button', { name: 'Ofrecer' }));
        fireEvent.click(await screen.findByRole('button', { name: 'Usar la cuenta existente' }));
        await waitFor(() =>
            expect(screen.getByLabelText('Buscá por correo o nombre')).toBeVisible()
        );
        await next();
        expect(await screen.findByText(/Partner sugerido/)).toBeVisible();
    });
});
