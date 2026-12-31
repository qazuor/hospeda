/**
 * @file AccountClaim.response.test.tsx
 * @description HOS-4558 (AC-18.8, AC-19.4): claiming an account with an unanswered agreement
 * proposal explains it, promises no publication or trial and links to My account.
 */

import { render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { AccountClaim } from '@/components/account-claim/AccountClaim.client';

const api = vi.hoisted(() => ({ view: vi.fn(), claim: vi.fn(), reject: vi.fn() }));
vi.mock('@/lib/api/endpoints-account-claim', () => ({ accountClaimApi: api }));
vi.mock('@/lib/auth-client', () => ({ refreshBetterAuthSession: vi.fn() }));
vi.mock('@/lib/sign-in-preferences', () => ({ applySessionPreferences: vi.fn() }));

const PASSWORD = ['Mi-clave', '1!'].join('-');
const REASON = /Tenés una propuesta sin responder/;
const VIEW = {
    email: 'marta@example.com',
    name: 'Marta',
    expiresAt: '2027-01-07T12:00:00.000Z',
    listings: [
        {
            vertical: 'accommodation',
            slug: 'cabanas-del-rio',
            name: 'Cabañas del Río',
            previewToken: 'b'.repeat(43)
        }
    ],
    trials: [],
    pendingAgreementResponse: true
};

const user = userEvent.setup({ delay: null });

beforeEach(() => {
    vi.clearAllMocks();
    api.view.mockResolvedValue({ ok: true, data: VIEW });
    window.history.replaceState(null, '', `/es/cuenta/reclamar/#t=${'a'.repeat(43)}`);
});

describe('claiming an account with an unanswered proposal', () => {
    it('shows the reason and promises neither publication nor a trial', async () => {
        render(<AccountClaim locale="es" />);

        expect(await screen.findByText(REASON)).toBeInTheDocument();
        expect(screen.queryByText(/prueba gratis/)).not.toBeInTheDocument();
        expect(screen.queryByText(/se publica/)).not.toBeInTheDocument();
        expect(
            screen.getByRole('button', { name: 'Aceptar y activar mi cuenta' })
        ).toBeInTheDocument();
    });

    it.each([
        true,
        false
    ])('links to My account after claiming (signed in: %s)', async (signedIn) => {
        api.claim.mockResolvedValue({
            ok: true,
            data: {
                listings: [
                    {
                        vertical: 'accommodation',
                        id: 'l1',
                        slug: 'cabanas-del-rio',
                        name: 'Cabañas del Río',
                        state: 'PENDING',
                        reason: null
                    }
                ],
                signedIn
            }
        });
        render(<AccountClaim locale="es" />);

        await user.type(await screen.findByLabelText(/Elegí tu contraseña/), PASSWORD);
        await user.type(screen.getByLabelText(/Confirmar contraseña/), PASSWORD);
        await user.click(screen.getByRole('checkbox'));
        await user.click(screen.getByRole('button', { name: 'Aceptar y activar mi cuenta' }));

        expect(await screen.findByRole('link', { name: 'Ir a mi cuenta' })).toHaveAttribute(
            'href',
            '/es/mi-cuenta/'
        );
        expect(screen.getByText(REASON)).toBeInTheDocument();
    });
});
