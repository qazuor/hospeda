/**
 * @file AccountClaim.test.tsx
 * @description The screens behind a claim link (HOS-354 §6.7): claiming the account in one
 * step and removing one that was not asked for.
 */

import { render, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { AccountClaim } from '@/components/account-claim/AccountClaim.client';
import { AccountClaimReject } from '@/components/account-claim/AccountClaimReject.client';

const api = vi.hoisted(() => ({ view: vi.fn(), claim: vi.fn(), reject: vi.fn() }));
const { refresh, applyPreferences } = vi.hoisted(() => ({
    refresh: vi.fn(),
    applyPreferences: vi.fn()
}));
vi.mock('@/lib/api/endpoints-account-claim', () => ({ accountClaimApi: api }));
vi.mock('@/lib/auth-client', () => ({ refreshBetterAuthSession: refresh }));
vi.mock('@/lib/sign-in-preferences', () => ({ applySessionPreferences: applyPreferences }));

const TOKEN = 'a'.repeat(43);
const PREVIEW = 'b'.repeat(43);
const PASSWORD = ['Mi-clave', '1!'].join('-');
const VIEW = {
    email: 'marta@example.com',
    name: 'Marta',
    expiresAt: '2027-01-07T12:00:00.000Z',
    listings: [
        {
            vertical: 'accommodation',
            slug: 'cabanas-del-rio',
            name: 'Cabañas del Río',
            previewToken: PREVIEW,
            waitsForProposal: false,
            needsPublishPress: false
        }
    ],
    trials: [{ vertical: 'accommodation', days: 17 }],
    pendingAgreementResponse: false
};
const listing = (state: string, reason: string | null = null, vertical = 'accommodation') => ({
    vertical,
    id: 'l1',
    slug: 'cabanas-del-rio',
    name: 'Cabañas del Río',
    state,
    reason
});
const refused = (status: number) => ({ ok: false, error: { status, message: 'x' } });

const user = userEvent.setup({ delay: null });
const open = (token: string | null = TOKEN) => {
    window.history.replaceState(null, '', `/es/cuenta/reclamar/${token ? `#t=${token}` : ''}`);
};
const accept = async () => {
    await user.type(await screen.findByLabelText(/Elegí tu contraseña/), PASSWORD);
    await user.type(screen.getByLabelText(/Confirmar contraseña/), PASSWORD);
    await user.click(screen.getByRole('checkbox'));
    await user.click(screen.getByRole('button', { name: 'Aceptar y publicar mi ficha' }));
};

beforeEach(() => {
    vi.clearAllMocks();
    api.view.mockResolvedValue({ ok: true, data: VIEW });
    open();
});

describe('claiming the account', () => {
    it('shows what will be published, the trial of the catalog and who keeps access', async () => {
        render(<AccountClaim locale="es" />);

        const preview = await screen.findByRole('link', { name: 'Ver cómo queda Cabañas del Río' });
        expect(preview).toHaveAttribute(
            'href',
            `/es/alojamientos/cabanas-del-rio/preview/?t=${PREVIEW}`
        );
        expect(screen.getByText(/prueba gratis de 17 días/)).toBeInTheDocument();
        expect(screen.getByText(/sigue teniendo acceso/)).toBeInTheDocument();
        expect(screen.getByRole('link', { name: /[Tt]érminos/ })).toHaveAttribute(
            'href',
            '/es/legal/terminos/'
        );
        // The link does not stay in the address bar.
        expect(window.location.hash).toBe('');
        expect(document.body.innerHTML).not.toContain(TOKEN);
    });

    it('speaks in plural with more than one listing (P-152)', async () => {
        const [first] = VIEW.listings;
        api.view.mockResolvedValue({
            ok: true,
            data: {
                ...VIEW,
                listings: [first, { ...first, name: 'Parrilla', previewToken: 'another-token' }]
            }
        });
        render(<AccountClaim locale="es" />);

        expect(
            await screen.findByRole('button', { name: 'Aceptar y publicar mis fichas' })
        ).toBeInTheDocument();
        expect(screen.getByText(/cómo quedaron tus fichas/)).toBeInTheDocument();
    });

    it('claims with one submit and links the published listing', async () => {
        api.claim.mockResolvedValue({
            ok: true,
            data: { signedIn: true, listings: [listing('PUBLISHED')] }
        });
        render(<AccountClaim locale="es" />);

        await accept();

        expect(await screen.findByText('Tu ficha ya está publicada.')).toBeInTheDocument();
        expect(api.claim).toHaveBeenCalledExactlyOnceWith({
            token: TOKEN,
            password: PASSWORD,
            acceptTerms: true
        });
        expect(refresh).toHaveBeenCalledOnce();
        expect(applyPreferences).toHaveBeenCalledExactlyOnceWith({ pageLocale: 'es' });
        expect(screen.getByRole('link', { name: 'Ver publicada' })).toHaveAttribute(
            'href',
            '/es/alojamientos/cabanas-del-rio/'
        );
        // An effect moves the focus, and it can run after the text is painted.
        await waitFor(() => expect(screen.getByRole('heading', { level: 1 })).toHaveFocus());
    });

    it('AC-31 a listing that was not published links to what is missing', async () => {
        api.claim.mockResolvedValue({
            ok: true,
            data: { signedIn: false, listings: [listing('FAILED', 'LISTING_INCOMPLETE')] }
        });
        render(<AccountClaim locale="es" />);

        await accept();

        expect(await screen.findByRole('link', { name: 'Ver qué falta' })).toHaveAttribute(
            'href',
            expect.stringContaining('l1')
        );
        expect(screen.getByText(/Hay una ficha incompleta/)).toBeInTheDocument();
        expect(screen.getByRole('link', { name: 'Ingresar' })).toBeInTheDocument();
        expect(refresh).not.toHaveBeenCalled();
        expect(applyPreferences).not.toHaveBeenCalled();
    });

    it.each([
        [
            'accommodation',
            'PUBLISH_REQUIREMENTS_MISSING:mainImage',
            'Para publicar falta completar: la foto principal.'
        ],
        [
            'accommodation',
            'PUBLISH_REQUIREMENTS_MISSING:capacity,mainImage',
            'Para publicar falta completar: huéspedes, la foto principal.'
        ],
        [
            'venue',
            'PUBLISH_REQUIREMENTS_MISSING:media.featuredImage,priceRange',
            'Para publicar falta completar: Foto principal, Rango de precios.'
        ],
        [
            'experience',
            'PUBLISH_REQUIREMENTS_MISSING:description,priceFrom',
            'Para publicar falta completar: Descripción, Precio.'
        ],
        ['venue', 'DUPLICATE_LOCATION', /Esta dirección ya tiene una ficha publicada tuya/],
        ['experience', 'SUBSCRIPTION_REQUIRED', 'Necesitás un plan activo para publicar.'],
        ['accommodation', 'LIMIT_REACHED', /Alcanzaste el límite de tu plan/],
        ['venue', 'NO_PLANS_AVAILABLE', /No hay nada que contratar/],
        ['accommodation', 'PUBLISH_REQUIREMENTS_MISSING:mystery', 'No pudimos publicarla.'],
        ['venue', 'SOMETHING_NEW', 'No pudimos publicarla.']
    ])('HOS-3237 says why a %s was not published (%s)', async (vertical, reason, text) => {
        api.claim.mockResolvedValue({
            ok: true,
            data: { signedIn: true, listings: [listing('FAILED', reason, vertical)] }
        });
        render(<AccountClaim locale="es" />);

        await accept();

        expect(await screen.findByText(text)).toBeInTheDocument();
    });

    it('asks for a valid password and the terms before sending anything', async () => {
        render(<AccountClaim locale="es" />);
        const submit = await screen.findByRole('button', { name: 'Aceptar y publicar mi ficha' });

        await user.click(submit);
        expect(screen.getByRole('alert')).toBeInTheDocument();
        await user.type(screen.getByLabelText(/Elegí tu contraseña/), PASSWORD);
        await user.type(screen.getByLabelText(/Confirmar contraseña/), `${PASSWORD}x`);
        await user.click(submit);
        expect(screen.getByRole('alert')).toHaveTextContent('Las contraseñas no coinciden');
        await user.type(screen.getByLabelText(/Confirmar contraseña/), '{Backspace}');
        await user.click(submit);

        expect(screen.getByRole('alert')).toHaveTextContent('aceptá los términos');
        expect(api.claim).not.toHaveBeenCalled();
    });

    it('keeps the form after a failure, and says so', async () => {
        api.claim.mockResolvedValue(refused(500));
        render(<AccountClaim locale="es" />);

        await accept();

        expect(await screen.findByRole('alert')).toBeInTheDocument();
        expect(screen.getByRole('button', { name: 'Aceptar y publicar mi ficha' })).toBeEnabled();
    });

    it('without listings only activates the account', async () => {
        api.view.mockResolvedValue({ ok: true, data: { ...VIEW, listings: [], trials: [] } });
        render(<AccountClaim locale="es" />);

        expect(
            await screen.findByRole('button', { name: 'Aceptar y activar mi cuenta' })
        ).toBeInTheDocument();
        expect(screen.queryByText(/prueba gratis/)).not.toBeInTheDocument();
    });

    it.each([
        ['no token', null, null],
        ['a malformed token', 'corto', null],
        ['a dead link', TOKEN, refused(404)]
    ])('explains %s', async (_name, token, answer) => {
        open(token);
        if (answer) api.view.mockResolvedValue(answer);
        render(<AccountClaim locale="es" />);

        expect(await screen.findByText('Este link ya no sirve')).toBeInTheDocument();
        expect(api.view).toHaveBeenCalledTimes(answer ? 1 : 0);
    });

    it('does not blame the link for an error of ours', async () => {
        api.view.mockResolvedValue(refused(500));
        render(<AccountClaim locale="es" />);

        expect(await screen.findByText('No pudimos abrir tu cuenta')).toBeInTheDocument();
    });
});

describe('«I did not ask for this»', () => {
    it('removes nothing until the person says so', async () => {
        api.reject.mockResolvedValue({ ok: true, data: { removed: true } });
        render(<AccountClaimReject locale="es" />);
        const button = await screen.findByRole('button', { name: 'Sí, borrar la cuenta' });
        await waitFor(() => expect(button).toBeEnabled());
        expect(api.reject).not.toHaveBeenCalled();

        await user.click(button);

        expect(await screen.findByText('Borramos la cuenta')).toBeInTheDocument();
        expect(api.reject).toHaveBeenCalledExactlyOnceWith({ token: TOKEN });
    });

    it('can keep the account without calling the API (P-154)', async () => {
        render(<AccountClaimReject locale="es" />);

        await user.click(
            await screen.findByRole('button', { name: 'No, quiero conservar la cuenta' })
        );

        expect(screen.getByRole('heading', { name: 'No borramos nada' })).toBeInTheDocument();
        expect(api.reject).not.toHaveBeenCalled();
    });

    it('tells a dead link from a failure', async () => {
        api.reject.mockResolvedValueOnce(refused(500)).mockResolvedValueOnce(refused(404));
        render(<AccountClaimReject locale="es" />);
        const button = await screen.findByRole('button', { name: 'Sí, borrar la cuenta' });
        await waitFor(() => expect(button).toBeEnabled());

        await user.click(button);
        expect(await screen.findByRole('alert')).toBeInTheDocument();
        await user.click(button);

        expect(await screen.findByText('Este link ya no sirve')).toBeInTheDocument();
    });
});
