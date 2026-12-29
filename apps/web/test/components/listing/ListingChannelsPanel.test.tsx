import { act, fireEvent, render, screen, within } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { ListingChannelsPanel } from '@/components/listing/contact/ListingChannelsPanel.client';
import { isListingContactPanelReady } from '@/components/listing/contact/listing-contact-readiness';
import { resetDialogHistoryForTests } from '@/lib/dialog-history';
import type { ListingChannel } from '@/lib/listing-contact/listing-channels';
import { openListingContactPanel } from '@/lib/listing-contact/listing-contact-events';

const { trackEvent, session, getVenueWhatsApp, getExperienceWhatsApp } = vi.hoisted(() => ({
    trackEvent: vi.fn(),
    session: { user: null as { id: string } | null, isResolved: true },
    getVenueWhatsApp: vi.fn(),
    getExperienceWhatsApp: vi.fn()
}));
vi.mock('@/lib/analytics/umami-client', () => ({ trackEvent }));
vi.mock('@/hooks/use-account-permissions', () => ({
    useAccountPermissions: () => session
}));
vi.mock('@/lib/api/endpoints-protected', () => ({
    protectedVenuesApi: { getWhatsApp: getVenueWhatsApp },
    protectedExperiencesApi: { getWhatsApp: getExperienceWhatsApp }
}));

const channels: readonly ListingChannel[] = [
    { kind: 'phone', href: 'tel:+543447412233', text: '+54 3447 412233', external: false },
    { kind: 'email', href: 'mailto:hola@ejemplo.com', text: 'hola@ejemplo.com', external: false },
    { kind: 'website', href: 'https://ejemplo.com', text: 'ejemplo.com', external: true }
];

const base = {
    panelId: 'channels-panel',
    listingId: 'exp-1',
    vertical: 'experience',
    locale: 'es',
    channels
} as const;

afterEach(() => resetDialogHistoryForTests());

describe('ListingChannelsPanel', () => {
    it('stays closed until the contact bus asks for it, and announces readiness', () => {
        const { unmount } = render(<ListingChannelsPanel {...base} />);

        expect(screen.queryByRole('dialog')).not.toBeInTheDocument();
        expect(isListingContactPanelReady({ panelId: base.panelId })).toBe(true);
        unmount();
        expect(isListingContactPanelReady({ panelId: base.panelId })).toBe(false);
    });

    it('opens the inquiry form with the draft a departure sent', () => {
        render(
            <ListingChannelsPanel
                {...base}
                inquiryEnabled
            />
        );
        act(() =>
            openListingContactPanel({ origin: 'summary', message: 'Salida del 1 ene 2099.' })
        );

        expect(screen.getByDisplayValue('Salida del 1 ene 2099.')).toBeInTheDocument();
    });

    it('lists only the published channels as tracked native links, with no form and no WhatsApp marker', () => {
        render(<ListingChannelsPanel {...base} />);
        act(() => openListingContactPanel({ origin: 'bar' }));

        const dialog = within(screen.getByRole('dialog', { name: 'Contactar' }));
        const links = dialog.getAllByRole('link');

        expect(links.map((link) => link.getAttribute('href'))).toEqual([
            'tel:+543447412233',
            'mailto:hola@ejemplo.com',
            'https://ejemplo.com'
        ]);
        expect(dialog.getByRole('link', { name: /Llamar/ })).toHaveAttribute(
            'data-contact-channel',
            'phone'
        );
        expect(dialog.getByRole('link', { name: /Web/ })).toHaveAttribute(
            'rel',
            'noopener noreferrer'
        );
        for (const link of links) {
            expect(link).toHaveAttribute('data-listing-id', 'exp-1');
            expect(link).toHaveAttribute('data-vertical', 'experience');
            expect(link).toHaveAttribute('data-contact-origin', 'panel');
        }
        expect(dialog.queryByText(/whatsapp/i)).not.toBeInTheDocument();
        expect(dialog.queryByRole('textbox')).not.toBeInTheDocument();
    });

    it('shows the experience price above the channels, and none for a venue', () => {
        const { unmount } = render(
            <ListingChannelsPanel
                {...base}
                price={{
                    amount: 15000,
                    currency: 'ARS',
                    unitLabelKey: 'accommodations.detail.listingContact.units.perPerson',
                    onRequest: false
                }}
            />
        );
        act(() => openListingContactPanel({ origin: 'bar' }));
        expect(screen.getByText(/15\.000/)).toBeInTheDocument();
        unmount();
        resetDialogHistoryForTests();

        render(
            <ListingChannelsPanel
                {...base}
                vertical="venue"
                channels={[
                    {
                        kind: 'social',
                        href: 'https://instagram.com/bar',
                        text: 'Instagram',
                        network: 'instagram',
                        external: true
                    }
                ]}
            />
        );
        act(() => openListingContactPanel({ origin: 'bar' }));
        const dialog = within(screen.getByRole('dialog'));
        expect(dialog.getByRole('link', { name: 'Instagram' })).toHaveAttribute(
            'data-contact-channel',
            'social'
        );
        expect(dialog.queryByText(/\$/)).not.toBeInTheDocument();
    });

    describe('WhatsApp row (HOS-2256, HOS-2709)', () => {
        const venue = {
            ...base,
            listingId: 'ven-1',
            vertical: 'venue',
            venueName: 'Bar Uno',
            signInHref: '/es/auth/signin/',
            channels: []
        } as const;

        afterEach(() => {
            session.user = null;
            getVenueWhatsApp.mockReset();
            getExperienceWhatsApp.mockReset();
        });

        it('shows no WhatsApp row without the public marker', () => {
            render(<ListingChannelsPanel {...venue} />);
            act(() => openListingContactPanel({ origin: 'bar' }));

            expect(screen.queryByText(/whatsapp/i)).not.toBeInTheDocument();
        });

        it('gives a signed-in visitor the wa.me link from the protected read and reports the tap', async () => {
            session.user = { id: 'free-account' };
            getVenueWhatsApp.mockResolvedValue({ ok: true, data: { number: '+5493442123456' } });
            render(
                <ListingChannelsPanel
                    {...venue}
                    whatsapp={{ mode: 'LOGGED_IN_ONLY' }}
                />
            );
            act(() => openListingContactPanel({ origin: 'bar' }));

            const link = await within(screen.getByRole('dialog')).findByRole('link', {
                name: /whatsapp/i
            });
            expect(link.getAttribute('href')).toMatch(/^https:\/\/wa\.me\/5493442123456/);
            fireEvent.click(link);
            expect(trackEvent).toHaveBeenLastCalledWith('listing_contact_clicked', {
                listing_id: 'ven-1',
                vertical: 'venue',
                channel: 'whatsapp',
                origin: 'panel',
                locale: 'es'
            });
        });

        it('sends an anonymous visitor to sign in without reporting a contact or asking for a number', () => {
            trackEvent.mockClear();
            render(
                <ListingChannelsPanel
                    {...venue}
                    whatsapp={{ mode: 'LOGGED_IN_ONLY' }}
                />
            );
            act(() => openListingContactPanel({ origin: 'bar' }));

            const link = within(screen.getByRole('dialog')).getByRole('link', {
                name: /sesión/i
            });
            expect(link).toHaveAttribute('href', '/es/auth/signin/');
            fireEvent.click(link);
            expect(trackEvent).not.toHaveBeenCalled();
            expect(getVenueWhatsApp).not.toHaveBeenCalled();
        });

        it('renders the same row for an experience, reading from the experience endpoint', async () => {
            session.user = { id: 'free-account' };
            getExperienceWhatsApp.mockResolvedValue({
                ok: true,
                data: { number: '+5493442123456' }
            });
            render(
                <ListingChannelsPanel
                    {...base}
                    channels={channels}
                    venueName="Kayak"
                    signInHref="/es/auth/signin/"
                    whatsapp={{ mode: 'LOGGED_IN_ONLY' }}
                />
            );
            act(() => openListingContactPanel({ origin: 'bar' }));

            const link = await within(screen.getByRole('dialog')).findByRole('link', {
                name: /whatsapp/i
            });
            expect(getExperienceWhatsApp).toHaveBeenCalledWith({ id: 'exp-1' });
            expect(link.getAttribute('href')).toMatch(/^https:\/\/wa\.me\/5493442123456/);
        });
    });
});
