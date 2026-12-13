/**
 * @file WhatsAppContact.render.test.tsx
 * @description Behaviour tests for the WhatsAppContact island (HOS-369 WB0-7,
 * HOS-2709).
 *
 * The invariant under test is the reason this component is an island: the page
 * it lives on is edge-cacheable, so the host's WhatsApp number must never appear
 * for a visitor who has not personally passed the protected endpoint. HOS-2709
 * made that endpoint answer any signed-in account (no plan), so the assertions
 * are: no session or an unresolved session produces the sign-in prompt and no
 * request; any signed-in session gets the `wa.me` link from the response only.
 */

import { act, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { beforeEach, describe, expect, it, vi } from 'vitest';

import { AUTH_CLEARED_EVENT } from '@/lib/auth-cleared-event';
import { buildAuthSnapshot } from '../../helpers/auth-session';

const mockReadCachedAuthMe = vi.fn();

vi.mock('@/lib/auth-cache', () => ({
    readCachedAuthMe: () => mockReadCachedAuthMe(),
    // Anything not answered by the cache falls through to this fetch, left
    // pending on purpose: the component must render its anonymous variant while
    // unresolved, which is exactly what a guest must see.
    fetchAuthMe: () => new Promise(() => undefined),
    writeCachedAuthMe: () => undefined,
    resetInFlightAuthMe: () => undefined
}));

const mockGetWhatsApp = vi.fn();
const { trackEvent } = vi.hoisted(() => ({ trackEvent: vi.fn() }));
vi.mock('@/lib/analytics/umami-client', () => ({ trackEvent }));

vi.mock('@/lib/api/endpoints-protected', () => ({
    protectedAccommodationsApi: {
        getWhatsApp: (params: { readonly id: string }) => mockGetWhatsApp(params)
    },
    protectedVenuesApi: { getWhatsApp: vi.fn() },
    protectedExperiencesApi: { getWhatsApp: vi.fn() }
}));

import { WhatsAppContact } from '@/components/accommodation/WhatsAppContact.client';

const PROPS = {
    accommodationId: 'acc-1',
    accommodationName: 'Casa del Río',
    signInHref: '/es/auth/signin/?returnUrl=%2Fes%2Falojamientos%2Fcasa%2F',
    locale: 'es' as const
};

const NUMBER = '+5493442123456';

/** First segment of the simpleicons WhatsApp path (`WhatsappIcon`), the mark the listing bar uses (HOS-2629). */
const BRAND_PATH_PREFIX = 'M17.472 14.382';

describe('WhatsAppContact island', () => {
    beforeEach(() => {
        mockReadCachedAuthMe.mockReset();
        mockGetWhatsApp.mockReset();
        trackEvent.mockClear();
    });

    it('renders the sign-in prompt and calls nothing for a visitor with no session', async () => {
        mockReadCachedAuthMe.mockReturnValue(buildAuthSnapshot({ isAuthenticated: false }));

        render(<WhatsAppContact {...PROPS} />);

        const signIn = await screen.findByRole('link', { name: 'Iniciá sesión' });
        expect(signIn).toHaveAttribute('href', PROPS.signInHref);
        expect(screen.queryByText(NUMBER)).not.toBeInTheDocument();
        expect(mockGetWhatsApp).not.toHaveBeenCalled();
    });

    it('renders the sign-in prompt while the session is still unresolved', () => {
        // No cached snapshot → the hook falls through to the pending fetch, so
        // this is the state the server renders and the edge caches.
        mockReadCachedAuthMe.mockReturnValue(null);

        render(<WhatsAppContact {...PROPS} />);

        expect(screen.getByRole('link', { name: 'Iniciá sesión' })).toBeInTheDocument();
        expect(screen.queryByText(NUMBER)).not.toBeInTheDocument();
        expect(mockGetWhatsApp).not.toHaveBeenCalled();
    });

    it.each([
        'sidebar',
        'panel'
    ] as const)('gives any signed-in account the wa.me link, tracked on click from %s only', async (origin) => {
        mockReadCachedAuthMe.mockReturnValue(buildAuthSnapshot({ isAuthenticated: true }));
        // A free account: the answer carries the number and nothing about plans.
        mockGetWhatsApp.mockResolvedValue({ ok: true, data: { number: NUMBER } });

        render(
            <WhatsAppContact
                {...PROPS}
                origin={origin === 'panel' ? origin : undefined}
            />
        );

        const link = await screen.findByRole('link', { name: 'Consultar por WhatsApp' });
        expect(mockGetWhatsApp).toHaveBeenCalledWith({ id: 'acc-1' });
        expect(link.getAttribute('href')).toContain('wa.me/');
        // The shared builder strips the leading '+', without which wa.me does
        // not resolve the recipient (HOS-289).
        expect(link.getAttribute('href')).not.toContain('+');
        expect(link.querySelector('svg')).toHaveAttribute('fill', 'currentColor');
        expect(link.querySelector('svg path')?.getAttribute('d')).toMatch(
            new RegExp(`^${BRAND_PATH_PREFIX}`)
        );
        expect(screen.queryByRole('link', { name: 'Iniciá sesión' })).not.toBeInTheDocument();
        expect(trackEvent).not.toHaveBeenCalled();

        link.addEventListener('click', (event) => event.preventDefault(), { once: true });
        fireEvent.click(link);

        expect(trackEvent).toHaveBeenCalledExactlyOnceWith('listing_contact_clicked', {
            listing_id: PROPS.accommodationId,
            vertical: 'accommodation',
            channel: 'whatsapp',
            origin,
            is_whatsapp_entitled: true,
            locale: 'es'
        });
    });

    it('renders nothing, never a dead button, when the call fails', async () => {
        mockReadCachedAuthMe.mockReturnValue(buildAuthSnapshot({ isAuthenticated: true }));
        mockGetWhatsApp.mockResolvedValue({ ok: false, error: { status: 500 } });

        const { container } = render(<WhatsAppContact {...PROPS} />);

        await waitFor(() => expect(mockGetWhatsApp).toHaveBeenCalled());
        await waitFor(() => expect(container.querySelector('section')).toBeNull());
        expect(screen.queryByRole('link')).not.toBeInTheDocument();
    });

    it('renders nothing when the owner removed the number', async () => {
        mockReadCachedAuthMe.mockReturnValue(buildAuthSnapshot({ isAuthenticated: true }));
        mockGetWhatsApp.mockResolvedValue({ ok: true, data: { number: null } });

        const { container } = render(<WhatsAppContact {...PROPS} />);

        await waitFor(() => expect(mockGetWhatsApp).toHaveBeenCalled());
        await waitFor(() => expect(container.querySelector('section')).toBeNull());
    });

    it('drops the link the moment the session is cleared, even if a fetch lands later (AC-3)', async () => {
        mockReadCachedAuthMe.mockReturnValue(buildAuthSnapshot({ isAuthenticated: true }));
        let resolveLate: (value: unknown) => void = () => undefined;
        mockGetWhatsApp
            .mockResolvedValueOnce({ ok: true, data: { number: NUMBER } })
            .mockReturnValue(new Promise((resolve) => (resolveLate = resolve)));

        render(<WhatsAppContact {...PROPS} />);
        await screen.findByRole('link', { name: 'Consultar por WhatsApp' });

        act(() => {
            window.dispatchEvent(new Event(AUTH_CLEARED_EVENT));
        });

        expect(screen.queryByRole('link', { name: 'Consultar por WhatsApp' })).toBeNull();
        expect(screen.getByRole('link', { name: 'Iniciá sesión' })).toBeInTheDocument();
        await act(async () => {
            resolveLate({ ok: true, data: { number: NUMBER } });
        });
        expect(screen.queryByRole('link', { name: 'Consultar por WhatsApp' })).toBeNull();
    });
});
