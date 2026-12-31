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
            previewToken: 'b'.repeat(43),
            waitsForProposal: true,
            needsPublishPress: false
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

const SECOND = {
    vertical: 'venue',
    slug: 'salon-azul',
    name: 'Salón Azul',
    previewToken: 'c'.repeat(43),
    waitsForProposal: false,
    needsPublishPress: false
};
const COVERED = { ...VIEW.listings[0], waitsForProposal: false };
const WAITING_TEXT = /Tus borradores esperan/;

const settled = (name: string, slug: string, vertical: string, state: string) => ({
    vertical,
    id: slug,
    slug,
    name,
    state,
    reason: null
});

const claimWith = async (button: string) => {
    await user.type(await screen.findByLabelText(/Elegí tu contraseña/), PASSWORD);
    await user.type(screen.getByLabelText(/Confirmar contraseña/), PASSWORD);
    await user.click(screen.getByRole('checkbox'));
    await user.click(screen.getByRole('button', { name: button }));
    await screen.findByRole('link', { name: 'Ir a mi cuenta' });
};

describe('claiming with a proposal when coverage publishes the drafts anyway', () => {
    it('says nothing waits, still promises the publication and reports it', async () => {
        api.view.mockResolvedValue({ ok: true, data: { ...VIEW, listings: [COVERED] } });
        api.claim.mockResolvedValue({
            ok: true,
            data: {
                listings: [settled(COVERED.name, COVERED.slug, 'accommodation', 'PUBLISHED')],
                signedIn: true
            }
        });
        render(<AccountClaim locale="es" />);

        expect(await screen.findByText(REASON)).toBeInTheDocument();
        expect(screen.queryByText(WAITING_TEXT)).not.toBeInTheDocument();
        expect(screen.queryByText('Espera tu respuesta')).not.toBeInTheDocument();
        await claimWith('Aceptar y publicar mi ficha');

        expect(screen.getByText(REASON)).toBeInTheDocument();
        expect(screen.getByText(/Tu ficha ya está publicada/)).toBeInTheDocument();
        expect(screen.queryByText(WAITING_TEXT)).not.toBeInTheDocument();
    });

    it('marks only the waiting draft when one waits and another is published', async () => {
        api.view.mockResolvedValue({
            ok: true,
            data: { ...VIEW, listings: [VIEW.listings[0], SECOND] }
        });
        api.claim.mockResolvedValue({
            ok: true,
            data: {
                listings: [
                    settled('Cabañas del Río', 'cabanas-del-rio', 'accommodation', 'PENDING'),
                    settled(SECOND.name, SECOND.slug, 'venue', 'PUBLISHED')
                ],
                signedIn: true
            }
        });
        render(<AccountClaim locale="es" />);

        expect(await screen.findByText(/Las fichas marcadas esperan/)).toBeInTheDocument();
        expect(screen.getByText(/Las demás se publican cuando aceptes/)).toBeInTheDocument();
        expect(screen.queryByText(WAITING_TEXT)).not.toBeInTheDocument();
        expect(screen.getAllByText('Espera tu respuesta')).toHaveLength(1);
        await claimWith('Aceptar y activar mi cuenta');

        expect(screen.getByText(/Las fichas marcadas esperan/)).toBeInTheDocument();
        expect(screen.getAllByText('Espera tu respuesta')).toHaveLength(1);
    });

    it('drops the waiting mark when the announced draft got published anyway', async () => {
        // The proposal closed between the preview and the claim.
        api.claim.mockResolvedValue({
            ok: true,
            data: {
                listings: [
                    settled('Cabañas del Río', 'cabanas-del-rio', 'accommodation', 'PUBLISHED')
                ],
                signedIn: true
            }
        });
        render(<AccountClaim locale="es" />);

        expect(await screen.findByText(WAITING_TEXT)).toBeInTheDocument();
        await claimWith('Aceptar y activar mi cuenta');

        expect(screen.queryByText(WAITING_TEXT)).not.toBeInTheDocument();
        expect(screen.queryByText('Espera tu respuesta')).not.toBeInTheDocument();
        expect(screen.getByText(/Tu ficha ya está publicada/)).toBeInTheDocument();
    });
});

describe('claiming a draft whose proposal closed without covering it', () => {
    const MANUAL_NOTE = /no se publican solas/;

    it('promises no publication and says who publishes it, before and after', async () => {
        api.view.mockResolvedValue({
            ok: true,
            data: {
                ...VIEW,
                pendingAgreementResponse: false,
                listings: [{ ...COVERED, needsPublishPress: true }]
            }
        });
        api.claim.mockResolvedValue({
            ok: true,
            data: {
                listings: [settled(COVERED.name, COVERED.slug, 'accommodation', 'PENDING')],
                signedIn: true
            }
        });
        render(<AccountClaim locale="es" />);

        expect(await screen.findByText(MANUAL_NOTE)).toBeInTheDocument();
        expect(screen.getByText('La publicás vos')).toBeInTheDocument();
        expect(screen.queryByText(/se publica en el momento/)).not.toBeInTheDocument();
        await claimWith('Aceptar y activar mi cuenta');

        expect(screen.getByText(MANUAL_NOTE)).toBeInTheDocument();
        expect(screen.getByText('La publicás vos')).toBeInTheDocument();
    });

    it('asks no press for a marked draft that the claim did publish', async () => {
        api.view.mockResolvedValue({
            ok: true,
            data: {
                ...VIEW,
                pendingAgreementResponse: false,
                listings: [
                    { ...COVERED, needsPublishPress: true },
                    { ...SECOND, needsPublishPress: true }
                ]
            }
        });
        api.claim.mockResolvedValue({
            ok: true,
            data: {
                listings: [
                    settled(COVERED.name, COVERED.slug, 'accommodation', 'PENDING'),
                    settled(SECOND.name, SECOND.slug, 'venue', 'PUBLISHED')
                ],
                signedIn: true
            }
        });
        render(<AccountClaim locale="es" />);

        expect(await screen.findAllByText('La publicás vos')).toHaveLength(2);
        await claimWith('Aceptar y activar mi cuenta');

        expect(screen.getAllByText('La publicás vos')).toHaveLength(1);
    });

    it('does not promise the unmarked drafts when another one needs a press', async () => {
        api.view.mockResolvedValue({
            ok: true,
            data: {
                ...VIEW,
                listings: [VIEW.listings[0], { ...SECOND, needsPublishPress: true }]
            }
        });
        render(<AccountClaim locale="es" />);

        expect(await screen.findByText(/Las fichas marcadas esperan/)).toBeInTheDocument();
        expect(screen.queryByText(/Las demás se publican/)).not.toBeInTheDocument();
    });
});
