import { AGREEMENT_DEFAULTS, PermissionEnum } from '@repo/schemas';
import { act, fireEvent, screen, waitFor } from '@testing-library/react';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { AgreementWizardScreen } from '@/features/billing-agreements/components/wizard/AgreementWizardScreen';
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
