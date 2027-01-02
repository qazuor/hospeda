/** The agreement wizard opened from an accepted proposal (HOS-3331). */

import { PermissionEnum } from '@repo/schemas';
import { act, fireEvent, screen } from '@testing-library/react';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { ProposalConversionPage } from '@/features/billing-proposals/components/convert/ProposalConversionPage';
import { Route } from '@/routes/_authed/clientes/propuestas/$id_.convert';
import { renderWithProviders } from '../../helpers/render-with-providers';
import {
    conversionApi,
    conversionState,
    equalPlan,
    PRIVATE_VERSION,
    PROPOSAL,
    refusal,
    USER
} from './conversion-fixtures';

vi.unmock('@/hooks/use-translations');
const api = vi.hoisted(() => ({
    http: vi.fn(),
    permissions: [] as string[],
    navigate: vi.fn()
}));
vi.mock('@/lib/api/admin-fetch', () => ({ adminFetch: api.http }));
vi.mock('@/hooks/use-user-permissions', () => ({ useUserPermissions: () => api.permissions }));
vi.mock('@/hooks/use-auth-context', () => ({ useAuthContext: () => ({ user: { id: 'staff' } }) }));
vi.mock('@/components/shared/UnsavedChangesGuard', () => ({
    UnsavedChangesGuard: () => null
}));
vi.mock('@tanstack/react-router', async (importOriginal) => ({
    ...(await importOriginal<typeof import('@tanstack/react-router')>()),
    useNavigate: () => api.navigate,
    Link: ({ children }: { children: React.ReactNode }) => <span>{children}</span>
}));
vi.mock('@/hooks/use-platform-setting', async () => {
    const { AGREEMENT_DEFAULTS } = await import('@repo/schemas');
    return {
        usePlatformSetting: ({ key }: { key: string }) => ({
            data: {
                row: {
                    value: key === 'billing.agreementDefaults' ? AGREEMENT_DEFAULTS : { text: '' }
                }
            },
            refetch: vi.fn()
        })
    };
});

let state = conversionState();
beforeEach(() => {
    vi.stubEnv('VITE_API_URL', 'https://api.example.test');
    state = conversionState();
    api.permissions = [
        PermissionEnum.COMMERCIAL_PROPOSAL_MANAGE,
        PermissionEnum.BILLING_MANAGE_AGREEMENTS
    ];
    api.navigate.mockReset();
    api.http.mockReset();
    api.http.mockImplementation(conversionApi(state));
});

const open = () => renderWithProviders(<ProposalConversionPage id={PROPOSAL} />);
const writes = () =>
    api.http.mock.calls.filter(
        ([input]) => input.init.method === 'POST' && !/lookup|preview/.test(input.url)
    );
const next = async () => {
    const button = screen.getByRole('button', { name: 'Siguiente' });
    await act(async () => {
        const form = button.closest('form');
        if (form) fireEvent.submit(form);
        else fireEvent.click(button);
    });
};

const click = async (element: HTMLElement) => {
    await act(async () => {
        fireEvent.click(element);
    });
};
const offered = () => {
    const call = api.http.mock.calls.find(([input]) => input.url.endsWith('/agreements'));
    return JSON.parse(call?.[0].init.body);
};
/** Looks an email up on the customer step and fills in the account to create. */
const newCustomer = async (email: string) => {
    fireEvent.change(screen.getByLabelText('Buscá por correo o nombre'), {
        target: { value: email }
    });
    await click(screen.getByRole('button', { name: 'Buscar' }));
    fireEvent.change(screen.getByLabelText('Nombre del cliente'), { target: { value: 'Otra' } });
    fireEvent.click(screen.getByLabelText('El cliente pidió que creemos su cuenta.'));
    fireEvent.change(screen.getByLabelText('Nombre comercial'), { target: { value: 'Otro' } });
    await next();
};
const DETACHED = /ya no queda vinculado a la propuesta/;

describe('ProposalConversionPage', () => {
    it('should keep every term and the proposal when the customer turns out to exist', async () => {
        const respond = conversionApi(state);
        let previews = 0;
        api.http.mockImplementation(async (input) => {
            if (input.url.endsWith('/preview') && previews++ === 0)
                return new Response(
                    JSON.stringify({
                        success: true,
                        data: {
                            valid: false,
                            blocking: [],
                            warnings: [],
                            problems: [
                                {
                                    code: 'AGREEMENT_CUSTOMER_EXISTS',
                                    vertical: null,
                                    params: { userId: USER }
                                }
                            ]
                        }
                    })
                );
            return respond(input);
        });
        open();
        await screen.findByLabelText('Nombre del cliente');
        fireEvent.click(screen.getByLabelText('El cliente pidió que creemos su cuenta.'));
        await next();
        await click(await screen.findByRole('button', { name: 'Crear y usar este plan' }));
        await screen.findByText('El plan de esta línea ya está elegido.');
        await next();
        await next();
        await next();
        await click(await screen.findByRole('button', { name: 'Usar la cuenta existente' }));
        await act(async () => {});
        expect(screen.queryByText(DETACHED)).toBeNull();
        for (let step = 0; step < 4; step++) await next();
        await click(await screen.findByLabelText(/Revisé las condiciones/));
        await click(screen.getByRole('button', { name: 'Ofrecer' }));
        expect(offered()).toMatchObject({
            proposalId: PROPOSAL,
            customer: { kind: 'EXISTING', userId: USER },
            lines: [{ vertical: 'accommodation', planVersionId: PRIVATE_VERSION }],
            items: ['Fotos profesionales'],
            amountMinor: 150000,
            cycle: 'annual',
            paymentMethod: 'CARD'
        });
    });

    it('should stop being the conversion when another person is chosen', async () => {
        state.plans = [{ ...equalPlan, vertical: 'partner' as typeof equalPlan.vertical }];
        open();
        await screen.findByLabelText('Nombre del cliente');
        await newCustomer('otro@example.com');
        // It asks for something the panel offers, never to link from the proposal.
        expect(await screen.findByText(DETACHED)).toHaveTextContent(
            'volvé a elegir al cliente de la propuesta'
        );
        await screen.findByText(/Partner sugerido/);
        await screen.findByRole('option', { name: 'Plan igual' });
        fireEvent.change(screen.getByLabelText('Elegí un plan'), {
            target: { value: PRIVATE_VERSION }
        });
        expect(screen.queryByText('Plan privado de esta línea')).toBeNull();
        await next();
        await next();
        fireEvent.click(screen.getByLabelText('Tarjeta (Mercado Pago)'));
        fireEvent.change(screen.getByLabelText('Importe en pesos enteros'), {
            target: { value: '1500' }
        });
        await next();
        await click(await screen.findByLabelText(/Revisé las condiciones/));
        await click(screen.getByRole('button', { name: 'Ofrecer' }));
        expect(offered()).toMatchObject({ customer: { email: 'otro@example.com' } });
        expect(offered()).not.toHaveProperty('proposalId');
    });

    it('should stay the conversion when the same person is looked up again', async () => {
        open();
        await screen.findByLabelText('Nombre del cliente');
        await newCustomer('ANA@example.com');
        expect(screen.queryByText(DETACHED)).toBeNull();
        expect(await screen.findByText('Plan privado de esta línea')).toBeVisible();
    });

    const ana = { found: true, userId: USER, displayName: 'Ana P', claimed: true, available: true };
    const OTHER = '88888888-8888-4888-8888-888888888888';
    const search = async (email: string) => {
        fireEvent.change(screen.getByLabelText('Buscá por correo o nombre'), {
            target: { value: email }
        });
        await click(screen.getByRole('button', { name: 'Buscar' }));
    };
    const choose = async (email: string) => {
        await search(email);
        await click(screen.getByRole('button', { name: 'Usar la cuenta existente' }));
    };
    /** From the customer step to the offer, touching no term. */
    const offerAsPrefilled = async () => {
        await next();
        expect(screen.queryByText(/Partner sugerido/)).toBeNull();
        await next();
        expect(screen.getByLabelText('Beneficio 1')).toHaveValue('Fotos profesionales');
        await next();
        await next();
        await click(await screen.findByLabelText(/Revisé las condiciones/));
        await click(screen.getByRole('button', { name: 'Ofrecer' }));
    };
    const TERMS = {
        proposalId: PROPOSAL,
        lines: [{ vertical: 'accommodation', planVersionId: PRIVATE_VERSION }],
        items: ['Fotos profesionales'],
        amountMinor: 150000,
        cycle: 'annual',
        paymentMethod: 'CARD'
    };
    const confirmPlan = async () => {
        const asked = screen.queryByLabelText('El cliente pidió que creemos su cuenta.');
        if (asked) fireEvent.click(asked);
        await next();
        await click(await screen.findByRole('button', { name: 'Crear y usar este plan' }));
        await screen.findByText('El plan de esta línea ya está elegido.');
        await click(screen.getByRole('button', { name: 'Anterior' }));
    };

    it.each([
        ['the same account', false],
        ['another person and then the original', true]
    ])('should give every term back after choosing %s', async (_, throughAnother) => {
        state.lookup = ana;
        open();
        await screen.findByText(/Cliente elegido/);
        fireEvent.change(screen.getByLabelText('Nombre comercial'), {
            target: { value: 'Del equipo' }
        });
        await confirmPlan();
        if (throughAnother) {
            state.lookup = { ...ana, userId: OTHER, displayName: 'Beto' };
            await choose('beto@example.com');
            expect(screen.getByText(DETACHED)).toBeVisible();
            state.lookup = ana;
        }
        await choose('ana@example.com');
        expect(screen.queryByText(DETACHED)).toBeNull();
        expect(screen.queryByText(/Cambiaste el cliente/)).toBeNull();
        expect(screen.getByLabelText('Nombre comercial')).toHaveValue('Del equipo');
        await offerAsPrefilled();
        expect(offered()).toMatchObject({
            ...TERMS,
            customer: { kind: 'EXISTING', userId: USER },
            tradeName: 'Del equipo'
        });
    });

    it('should give the terms back when the email of a new customer is put back', async () => {
        open();
        await screen.findByLabelText('Nombre del cliente');
        await confirmPlan();
        await newCustomer('otro@example.com');
        expect(await screen.findByText(DETACHED)).toBeVisible();
        await click(screen.getByRole('button', { name: 'Anterior' }));
        await newCustomer('ana@example.com');
        expect(screen.queryByText(DETACHED)).toBeNull();
        expect(screen.queryByText(/Cambiaste el cliente/)).toBeNull();
        await click(screen.getByRole('button', { name: 'Anterior' }));
        await offerAsPrefilled();
        expect(offered()).toMatchObject({
            ...TERMS,
            customer: { kind: 'NEW', email: 'ana@example.com' },
            tradeName: 'Otro'
        });
    });

    it('should say why a prefilled amount with cents cannot be sent, on arrival', async () => {
        state.conversion.customer.linkedUserId = USER;
        state.conversion.amountMinor = 150050;
        open();
        await screen.findByText(/Cliente elegido/);
        await next();
        await click(await screen.findByRole('button', { name: 'Crear y usar este plan' }));
        await screen.findByText('El plan de esta línea ya está elegido.');
        await next();
        await next();
        expect(screen.getByLabelText('Importe en pesos enteros')).toHaveValue('1500.5');
        expect(screen.getByText(/Escribí el importe sólo con números/)).toBeVisible();
    });

    it('should open on the linked account without looking any email up', async () => {
        state.conversion.customer.linkedUserId = USER;
        open();
        await screen.findByText('Cliente elegido: Cuenta vinculada a la propuesta');
        const urls = api.http.mock.calls.map(([input]) => input.url);
        expect(urls.some((url) => url.endsWith(`/customers/${USER}/eligibility`))).toBe(true);
        expect(urls.some((url) => url.endsWith('/lookup'))).toBe(false);
        expect(screen.getByLabelText('Nombre comercial')).toHaveValue('Hostería Sol');
    });

    it('should find the account of the email, sending it in a body and never in a URL', async () => {
        state.lookup = {
            found: true,
            userId: USER,
            displayName: 'Ana P',
            claimed: true,
            available: true
        };
        open();
        await screen.findByText('Cliente elegido: Ana P · ana@example.com');
        const calls = api.http.mock.calls.map(([input]) => input);
        expect(calls.every((input) => !/ana(@|%40)/.test(input.url))).toBe(true);
        const lookup = calls.find((input) => input.url.endsWith('/customers/lookup'));
        expect(JSON.parse(lookup.init.body)).toEqual({ email: 'ana@example.com' });
    });

    it('should open a new customer with an empty trade name and create nothing', async () => {
        state.conversion.tradeName = '';
        const view = open();
        expect(await screen.findByLabelText('Nombre del cliente')).toHaveValue('Ana Pérez');
        expect(screen.getByLabelText('Nombre comercial')).toHaveValue('');
        expect(screen.getByLabelText('El cliente pidió que creemos su cuenta.')).not.toBeChecked();
        view.unmount();
        expect(writes()).toHaveLength(0);
    });

    it('should say how old the price is without stopping anything', async () => {
        state.conversion.customer.linkedUserId = USER;
        state.conversion.problems = [{ code: 'AMOUNT_OUT_OF_BOUNDS', path: 'amountMinor' }];
        open();
        expect(await screen.findByText('El precio tiene 123 días.')).toBeVisible();
        expect(screen.getByText(/Aceptada el/)).toBeVisible();
        expect(screen.getByText(/Precio del/)).toBeVisible();
        expect(screen.getByText(/fuera de lo que admite/)).toBeVisible();
        await screen.findByText(/Cliente elegido/);
        expect(screen.getByRole('button', { name: 'Siguiente' })).toBeEnabled();
    });

    it('should retry a failed email lookup instead of assuming a new customer', async () => {
        const respond = conversionApi(state);
        api.http.mockImplementation(async (input) => {
            if (input.url.endsWith('/lookup')) throw new TypeError('offline');
            return respond(input);
        });
        open();
        expect(await screen.findByRole('button', { name: 'Reintentar' })).toBeVisible();
        expect(screen.queryByLabelText('Nombre del cliente')).toBeNull();
    });

    it.each([
        ['PROPOSAL_ALREADY_CONVERTED', /ya se convirtió/i],
        ['PROPOSAL_ERASED', /borra/i]
    ])('should offer with the proposal id and explain %s keeping the data', async (reason, text) => {
        state.conversion.customer.linkedUserId = USER;
        state.offer = () => refusal(409, reason);
        open();
        await screen.findByText(/Cliente elegido/);
        await next();
        // Prefilled: the proposal's line, and no suggested Partner line.
        expect(screen.queryByText(/Partner sugerido/)).toBeNull();
        fireEvent.click(await screen.findByRole('button', { name: 'Crear y usar este plan' }));
        await screen.findByText('El plan de esta línea ya está elegido.');
        await next();
        expect(screen.getByLabelText('Beneficio 1')).toHaveValue('Fotos profesionales');
        await next();
        expect(screen.getByLabelText('Importe en pesos enteros')).toHaveValue('1500');
        await next();
        fireEvent.click(await screen.findByLabelText(/Revisé las condiciones/));
        fireEvent.click(screen.getByRole('button', { name: 'Ofrecer' }));
        expect(await screen.findByText(text)).toBeVisible();
        const offer = api.http.mock.calls.find(([input]) => input.url.endsWith('/agreements'));
        expect(JSON.parse(offer?.[0].init.body)).toMatchObject({
            proposalId: PROPOSAL,
            lines: [{ vertical: 'accommodation', planVersionId: PRIVATE_VERSION }],
            amountMinor: 150000,
            cycle: 'annual',
            paymentMethod: 'CARD',
            items: ['Fotos profesionales']
        });
        expect(screen.getByRole('button', { name: /reintentar/i })).toBeVisible();
    });

    it.each([
        PermissionEnum.COMMERCIAL_PROPOSAL_MANAGE,
        PermissionEnum.BILLING_MANAGE_AGREEMENTS
    ])('should read nothing with only %s', (permission) => {
        api.permissions = [permission];
        open();
        expect(screen.getByRole('alert')).toBeVisible();
        expect(api.http).not.toHaveBeenCalled();
    });

    it('should guard the route with both permissions', () => {
        const enter = (permissions: PermissionEnum[]) => () =>
            (Route.options.beforeLoad as unknown as (input: unknown) => void)({
                context: { permissions: [PermissionEnum.ACCESS_API_ADMIN, ...permissions] }
            });
        expect(
            enter([
                PermissionEnum.COMMERCIAL_PROPOSAL_MANAGE,
                PermissionEnum.BILLING_MANAGE_AGREEMENTS
            ])
        ).not.toThrow();
        expect(enter([PermissionEnum.COMMERCIAL_PROPOSAL_MANAGE])).toThrow();
        expect(enter([PermissionEnum.BILLING_MANAGE_AGREEMENTS])).toThrow();
    });
});
