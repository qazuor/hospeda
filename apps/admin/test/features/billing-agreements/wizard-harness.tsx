import { act, fireEvent, screen } from '@testing-library/react';
import { expect } from 'vitest';
import { AgreementWizardScreen } from '@/features/billing-agreements/components/wizard/AgreementWizardScreen';
import { renderWithProviders } from '../../helpers/render-with-providers';
import { BASE, PLAN, privatePlan, VERSION } from './private-plan-fixture';

/** Server answers a wizard test can steer. */
export interface WizardServerState {
    preview: { valid: boolean; problems: unknown[]; blocking: unknown[]; warnings: unknown[] };
    offerMode: string;
    eligibility: Record<string, unknown>;
}
export const eligibility = {
    accountLocale: 'es',
    claimed: true,
    hasPartnerProfile: false,
    warnings: [],
    blocking: [],
    currentAgreement: null,
    publicationBlock: null
};
const response = (data: unknown) => new Response(JSON.stringify({ success: true, data }));
/** Fake admin API of the wizard screen. */
export function wizardServer(state: WizardServerState) {
    return async ({ url, init }: { url: string; init: RequestInit }) => {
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
    };
}
export const next = async () => {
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
export async function review(method: 'CARD' | 'MANUAL') {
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
