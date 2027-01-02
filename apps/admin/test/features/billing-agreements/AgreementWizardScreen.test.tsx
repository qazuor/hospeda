import { AGREEMENT_DEFAULTS, PermissionEnum } from '@repo/schemas';
import { QueryClientProvider } from '@tanstack/react-query';
import { act, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { AgreementWizardScreen } from '@/features/billing-agreements/components/wizard/AgreementWizardScreen';
import { createTestQueryClient } from '../../helpers/create-test-query-client';
import { renderWithProviders } from '../../helpers/render-with-providers';
import { BASE, PLAN, privatePlan, VERSION } from './private-plan-fixture';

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
const eligibility = {
    accountLocale: 'es',
    claimed: true,
    hasPartnerProfile: false,
    warnings: [],
    blocking: [],
    currentAgreement: null
};
const response = (data: unknown) => new Response(JSON.stringify({ success: true, data }));
beforeEach(() => {
    vi.stubEnv('VITE_API_URL', 'https://api.example.test');
    state.permissions = [PermissionEnum.BILLING_MANAGE_AGREEMENTS];
    state.navigate.mockReset();
    state.http.mockReset();
    state.offerMode = 'success';
    state.eligibility = {};
    state.preview = { valid: true, problems: [], blocking: [], warnings: [] };
    state.http.mockImplementation(async ({ url, init }: { url: string; init: RequestInit }) => {
        if (url.endsWith('/customers/lookup'))
            return response(
                state.offerMode === 'recover'
                    ? {
                          found: true,
                          userId: BASE,
                          displayName: 'Guest Name',
                          claimed: false,
                          available: true
                      }
                    : { found: false }
            );
        if (url.endsWith('/eligibility'))
            return response(
                state.offerMode === 'recover'
                    ? {
                          ...eligibility,
                          currentAgreement: {
                              agreementId: PLAN,
                              status: 'OFFERED',
                              payerStatus: null,
                              serviceEndsAt: null
                          }
                      }
                    : { ...eligibility, ...state.eligibility }
            );
        if (url.includes('/private-plans'))
            return response({ plans: [{ ...privatePlan, vertical: 'partner' }] });
        if (url.endsWith('/preview')) return response(state.preview);
        if (url.endsWith('/agreements') && init.method === 'POST') {
            if (state.offerMode === 'lost') throw new TypeError('Response lost');
            if (state.offerMode === 'conflict')
                return new Response(
                    JSON.stringify({
                        error: { reason: 'AGREEMENT_CUSTOMER_EXISTS', details: { userId: BASE } }
                    }),
                    { status: 409 }
                );
            if (state.offerMode === 'refused')
                return new Response(
                    JSON.stringify({ error: { reason: 'AGREEMENT_ALREADY_OFFERED' } }),
                    { status: 409 }
                );
            return response({ agreementId: PLAN, versionId: VERSION });
        }
        throw new Error(`Unexpected request: ${url}`);
    });
});
const next = async () => {
    const button = screen.getByRole('button', { name: 'Siguiente' });
    await act(async () => {
        const form = button.closest('form');
        if (form) fireEvent.submit(form);
        else fireEvent.click(button);
    });
};
async function customer(kind: 'NEW' | 'EXISTING' = 'NEW') {
    renderWithProviders(<AgreementWizardScreen />);
    fireEvent.change(screen.getByLabelText('Buscá por correo o nombre'), {
        target: { value: kind === 'NEW' ? 'guest@example.com' : 'Client' }
    });
    fireEvent.click(screen.getByRole('button', { name: 'Buscar' }));
    if (kind === 'NEW') {
        await screen.findByText(/No hay una cuenta con ese correo/);
        fireEvent.change(screen.getByLabelText('Nombre del cliente'), {
            target: { value: 'Guest Name' }
        });
        fireEvent.click(screen.getByLabelText('El cliente pidió que creemos su cuenta.'));
    } else {
        fireEvent.click(await screen.findByRole('button', { name: 'Client · client' }));
        await screen.findByText('Cliente elegido: Client · client');
    }
    fireEvent.change(screen.getByLabelText('Nombre comercial'), { target: { value: 'Business' } });
    await next();
}
async function review(method: 'CARD' | 'MANUAL') {
    await customer(method === 'CARD' ? 'EXISTING' : 'NEW');
    await screen.findByRole('option', { name: 'Plan negociado' });
    expect(screen.getByRole('button', { name: 'Siguiente' })).toBeDisabled();
    fireEvent.change(screen.getByLabelText('Elegí un plan'), { target: { value: VERSION } });
    await next();
    fireEvent.click(screen.getByRole('button', { name: 'Agregar beneficio' }));
    fireEvent.change(screen.getByLabelText('Beneficio 1'), { target: { value: 'Photo session' } });
    await next();
    fireEvent.click(
        screen.getByLabelText(
            method === 'CARD' ? 'Tarjeta (Mercado Pago)' : 'Manual (transferencia o efectivo)'
        )
    );
    fireEvent.change(screen.getByLabelText('Importe en pesos enteros'), {
        target: { value: '1000' }
    });
    await next();
    await screen.findByRole('button', { name: 'Ofrecer' });
}
const writes = () =>
    state.http.mock.calls.filter(
        ([input]) => input.url.endsWith('/agreements') && input.init.method === 'POST'
    );
describe('complete agreement wizard', () => {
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
    it('clears the prior customer terms with a visible notice', async () => {
        await review('CARD');
        for (let index = 0; index < 4; index++)
            fireEvent.click(screen.getByRole('button', { name: 'Anterior' }));
        fireEvent.change(screen.getByLabelText('Buscá por correo o nombre'), {
            target: { value: 'new@example.com' }
        });
        expect(screen.getByText(/Cambiaste el cliente/)).toBeVisible();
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
        expect(screen.getByLabelText('Elegí un plan')).toHaveValue('');
        fireEvent.change(screen.getByLabelText('Elegí un plan'), { target: { value: VERSION } });
        await next();
        expect(screen.queryByLabelText('Beneficio 1')).toBeNull();
        await next();
        expect(screen.getByLabelText('Importe en pesos enteros')).toHaveValue('');
        expect(screen.getByLabelText('Tarjeta (Mercado Pago)')).not.toBeChecked();
    });
    it('never takes the agreement that is ending for the one just offered, and lets the team offer again', async () => {
        state.eligibility = {
            currentAgreement: {
                agreementId: VERSION,
                status: 'ACTIVE',
                payerStatus: 'CANCEL_SCHEDULED',
                serviceEndsAt: '2027-02-01T03:00:00.000Z'
            }
        };
        state.offerMode = 'lost';
        await review('CARD');
        fireEvent.click(screen.getByLabelText(/Revisé las condiciones/));
        fireEvent.click(screen.getByRole('button', { name: 'Ofrecer' }));
        fireEvent.click(await screen.findByRole('button', { name: 'Consultar el resultado' }));
        await screen.findByText(/No encontramos un acuerdo nuevo/);
        expect(state.navigate).not.toHaveBeenCalled();
        expect(state.dirty()).toBe(true);
        expect(screen.getByRole('button', { name: 'Anterior' })).toBeEnabled();
        state.offerMode = 'success';
        fireEvent.click(screen.getByRole('button', { name: 'Ofrecer' }));
        await waitFor(() => expect(state.navigate).toHaveBeenCalledOnce());
        expect(writes()).toHaveLength(2);
    });
    it('keeps the terms when only the name of a new customer is corrected', async () => {
        await review('MANUAL');
        for (let index = 0; index < 4; index++)
            fireEvent.click(screen.getByRole('button', { name: 'Anterior' }));
        fireEvent.change(screen.getByLabelText('Nombre del cliente'), {
            target: { value: 'Right Name' }
        });
        await next();
        expect(screen.queryByText(/Cambiaste el cliente/)).toBeNull();
        expect(screen.getByLabelText('Elegí un plan')).toHaveValue(VERSION);
        await next();
        expect(screen.getByLabelText('Beneficio 1')).toHaveValue('Photo session');
        await next();
        await next();
        expect(await screen.findByText('Right Name · guest@example.com')).toBeVisible();
    });
    it('asks for the review again after a refusal and drops the error on going back', async () => {
        state.offerMode = 'refused';
        await review('CARD');
        // Once in the hidden first step, once in the review.
        expect(screen.getAllByText('Cliente elegido: Client · client').at(-1)).toBeVisible();
        fireEvent.click(screen.getByLabelText(/Revisé las condiciones/));
        fireEvent.click(screen.getByRole('button', { name: 'Ofrecer' }));
        await screen.findByRole('button', { name: 'Reintentar' });
        expect(screen.getByRole('alert')).toBeVisible();
        expect(screen.queryByRole('button', { name: 'Ofrecer' })).toBeNull();
        fireEvent.click(screen.getByRole('button', { name: 'Anterior' }));
        expect(screen.queryByRole('alert')).toBeNull();
    });
    it('offers the existing account when the preview is what finds the taken email', async () => {
        state.preview = {
            valid: false,
            problems: [
                { code: 'AGREEMENT_CUSTOMER_EXISTS', vertical: null, params: { userId: BASE } }
            ],
            blocking: [],
            warnings: []
        };
        await review('MANUAL');
        expect(screen.getByRole('button', { name: 'Usar la cuenta existente' })).toBeEnabled();
    });
    it('recovers a committed offer by rereading and navigates without a second write', async () => {
        state.offerMode = 'lost';
        await review('MANUAL');
        fireEvent.click(screen.getByLabelText(/Revisé las condiciones/));
        fireEvent.click(screen.getByRole('button', { name: 'Ofrecer' }));
        await screen.findByRole('button', { name: 'Consultar el resultado' });
        state.offerMode = 'recover';
        fireEvent.click(screen.getByRole('button', { name: 'Consultar el resultado' }));
        const open = await screen.findByRole('button', { name: 'Abrir el acuerdo' });
        expect(state.navigate).not.toHaveBeenCalled();
        expect(screen.getByRole('button', { name: 'Ofrecer' })).toBeDisabled();
        fireEvent.click(open);
        await waitFor(() =>
            expect(state.navigate).toHaveBeenCalledWith({
                to: '/clientes/acuerdos/$agreementId',
                params: { agreementId: PLAN }
            })
        );
        expect(writes()).toHaveLength(1);
        expect(state.dirty()).toBe(false);
    });
    it('does not mount customer controls without permission', () => {
        state.permissions = [];
        renderWithProviders(<AgreementWizardScreen />);
        expect(screen.queryByLabelText('Buscá por correo o nombre')).toBeNull();
    });
    it.each([
        'CARD',
        'MANUAL'
    ] as const)('offers %s once after review with exact terms and leaves without the dirty warning', async (method) => {
        await review(method);
        expect(writes()).toHaveLength(0);
        expect(screen.getByText('Photo session')).toBeVisible();
        expect(screen.getByText(/Veinte fotos × 2/)).toBeVisible();
        expect(
            screen.getByText(
                new RegExp(`^${method === 'CARD' ? 'Tarjeta' : 'Pago manual'}.*1\\.000`)
            )
        ).toBeVisible();
        if (method === 'MANUAL')
            expect(screen.getByText(/Al ofrecer se abre la primera cuota/)).toBeVisible();
        expect(screen.getByRole('button', { name: 'Ofrecer' })).toBeDisabled();
        fireEvent.click(screen.getByLabelText(/Revisé las condiciones/));
        const button = screen.getByRole('button', { name: 'Ofrecer' });
        fireEvent.click(button);
        fireEvent.click(button);
        await waitFor(() => expect(state.navigate).toHaveBeenCalledOnce());
        expect(writes()).toHaveLength(1);
        expect(JSON.parse(writes()[0]![0].init.body)).toMatchObject({
            paymentMethod: method,
            amountMinor: 100000,
            lines: [{ vertical: 'partner', planVersionId: VERSION }],
            items: ['Photo session'],
            customer:
                method === 'CARD'
                    ? { kind: 'EXISTING', userId: BASE }
                    : {
                          kind: 'NEW',
                          email: 'guest@example.com',
                          name: 'Guest Name',
                          customerAsked: true
                      }
        });
        expect(state.dirty()).toBe(false);
    });
    it('shows every problem and blocks offering, while warnings alone permit offering', async () => {
        state.preview = {
            valid: false,
            problems: [
                { code: 'AGREEMENT_TOURIST_VIP_REDUNDANT', vertical: 'tourist' },
                { code: 'AGREEMENT_LINE_NOT_CURRENT', vertical: 'venue' },
                { code: 'AGREEMENT_NO_LINES', vertical: null }
            ],
            blocking: [],
            warnings: []
        };
        await review('CARD');
        expect(screen.getByText(/Turista VIP/)).toBeVisible();
        expect(screen.getByText(/Agregá al menos/)).toBeVisible();
        expect(screen.getByText(/^Comer y salir: /)).toBeVisible();
        fireEvent.click(screen.getByLabelText(/Revisé las condiciones/));
        expect(screen.getByRole('button', { name: 'Ofrecer' })).toBeDisabled();
    });
    it('shows manual warning-only terms as deferred, without blocking the offer', async () => {
        state.preview.warnings = [
            {
                reason: 'AGREEMENT_VERTICAL_HAS_LIVE_SUBSCRIPTION',
                row: {
                    kind: 'SUBSCRIPTION',
                    id: BASE,
                    vertical: 'partner',
                    status: 'ACTIVE',
                    paymentMethod: 'CARD'
                },
                serviceEndsAt: null
            }
        ];
        await review('MANUAL');
        expect(screen.getByText(/La primera cuota espera/)).toBeVisible();
        fireEvent.click(screen.getByLabelText(/Revisé las condiciones/));
        expect(screen.getByRole('button', { name: 'Ofrecer' })).toBeEnabled();
    });
    it('recovers a taken email through the existing account and rereads its eligibility', async () => {
        state.offerMode = 'conflict';
        state.eligibility = {
            blocking: [
                {
                    kind: 'SUBSCRIPTION',
                    id: PLAN,
                    vertical: 'partner',
                    status: 'ACTIVE',
                    paymentMethod: 'CARD'
                }
            ]
        };
        await review('MANUAL');
        fireEvent.click(screen.getByLabelText(/Revisé las condiciones/));
        fireEvent.click(screen.getByRole('button', { name: 'Ofrecer' }));
        fireEvent.click(await screen.findByRole('button', { name: 'Usar la cuenta existente' }));
        await waitFor(() =>
            expect(screen.getByLabelText('Buscá por correo o nombre')).toBeVisible()
        );
        expect(
            state.http.mock.calls.some(([input]) =>
                input.url.includes(`/customers/${BASE}/eligibility`)
            )
        ).toBe(true);
        expect(screen.queryByLabelText('Nombre del cliente')).toBeNull();
        expect(screen.getByText('Cliente elegido: guest@example.com')).toBeVisible();
        expect(screen.getByLabelText('Nombre comercial')).toHaveValue('Business');
        expect(screen.getByRole('button', { name: 'Siguiente' })).toBeDisabled();
        expect(screen.getByText(/Cambiaste el cliente/)).toBeVisible();
    });
    it('never repeats a write on its own after a lost response', async () => {
        state.offerMode = 'lost';
        await review('MANUAL');
        fireEvent.click(screen.getByLabelText(/Revisé las condiciones/));
        fireEvent.click(screen.getByRole('button', { name: 'Ofrecer' }));
        fireEvent.click(await screen.findByRole('button', { name: 'Consultar el resultado' }));
        await screen.findByText(/No encontramos un acuerdo nuevo/);
        expect(writes()).toHaveLength(1);
    });
});
