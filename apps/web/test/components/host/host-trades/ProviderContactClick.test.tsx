/**
 * @file ProviderContactClick.test.tsx
 * @description HOS-920 (delivered by HOS-2187): a provider contact attempt is a tap on the
 * OUTBOUND link, never the opening of the contact dialog.
 *
 * Pins: opening the dialog reports nothing; following the link (click, keyboard
 * Enter, middle button) reports exactly once with the provider id; the right button
 * reports nothing; the navigation is never prevented; a failing report never throws.
 */

import { fireEvent, render, screen, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { beforeEach, describe, expect, it, vi } from 'vitest';

const recordContactClick = vi.fn();
vi.mock('@/lib/api/endpoints-protected', () => ({
    hostTradesApi: { recordContactClick: (...args: unknown[]) => recordContactClick(...args) }
}));

import { ProviderContactButton } from '../../../../src/components/host/host-trades/ProviderContactButton';
import { ProviderDetail } from '../../../../src/components/host/host-trades/ProviderDetail.client';

const PROVIDER_ID = '550e8400-e29b-41d4-a716-446655440000';

const provider = {
    id: PROVIDER_ID,
    name: 'Plomería Don Juan',
    contact: '+54 3442 567890',
    benefit: '10% de descuento',
    is24h: false,
    scheduleText: null,
    categories: []
} as unknown as Parameters<typeof ProviderDetail>[0]['provider'];

beforeEach(() => {
    recordContactClick.mockReset();
    recordContactClick.mockResolvedValue({ ok: true, data: { accepted: true } });
});

describe('ProviderContactButton (HOS-920)', () => {
    const renderButton = () =>
        render(
            <ProviderContactButton
                providerId={PROVIDER_ID}
                name="Plomería Don Juan"
                contact="+54 3442 567890"
                locale="es"
            />
        );

    it('does not report anything when the dialog is merely opened', async () => {
        const user = userEvent.setup({ delay: null });
        renderButton();

        await user.click(screen.getByRole('button', { name: 'Contactar' }));
        await screen.findByRole('dialog');

        expect(recordContactClick).not.toHaveBeenCalled();
    });

    it('reports one tap for the provider when the outbound link is followed', async () => {
        const user = userEvent.setup({ delay: null });
        renderButton();
        await user.click(screen.getByRole('button', { name: 'Contactar' }));
        const link = within(await screen.findByRole('dialog')).getByRole('link', {
            name: /Llamar/
        });

        const event = new MouseEvent('click', { bubbles: true, cancelable: true });
        link.dispatchEvent(event);

        expect(recordContactClick).toHaveBeenCalledOnce();
        expect(recordContactClick).toHaveBeenCalledWith({ id: PROVIDER_ID });
        // Never delay or replace the navigation for telemetry.
        expect(event.defaultPrevented).toBe(false);
    });

    it('reports a keyboard activation once', async () => {
        const user = userEvent.setup({ delay: null });
        renderButton();
        await user.click(screen.getByRole('button', { name: 'Contactar' }));
        const link = within(await screen.findByRole('dialog')).getByRole('link', {
            name: /Llamar/
        });

        link.focus();
        await user.keyboard('{Enter}');

        expect(recordContactClick).toHaveBeenCalledOnce();
    });

    it('counts the middle button (open in a new tab) and ignores the right one', async () => {
        const user = userEvent.setup({ delay: null });
        renderButton();
        await user.click(screen.getByRole('button', { name: 'Contactar' }));
        const link = within(await screen.findByRole('dialog')).getByRole('link', {
            name: /Llamar/
        });

        fireEvent(link, new MouseEvent('auxclick', { bubbles: true, button: 2 }));
        expect(recordContactClick).not.toHaveBeenCalled();
        fireEvent(link, new MouseEvent('auxclick', { bubbles: true, button: 1 }));
        expect(recordContactClick).toHaveBeenCalledOnce();
    });

    it('never throws when the report fails', async () => {
        recordContactClick.mockImplementation(() => {
            throw new Error('network down');
        });
        const user = userEvent.setup({ delay: null });
        renderButton();
        await user.click(screen.getByRole('button', { name: 'Contactar' }));
        const link = within(await screen.findByRole('dialog')).getByRole('link', {
            name: /Llamar/
        });

        expect(() => fireEvent.click(link)).not.toThrow();
    });
});

describe('ProviderDetail (HOS-920)', () => {
    it('reports a tap on the inline contact link of the detail page', () => {
        render(
            <ProviderDetail
                locale="es"
                provider={provider}
                registerUsageHref="/es/mi-cuenta/directorio-proveedores/juan/registrar-uso/"
            />
        );

        fireEvent.click(screen.getByRole('link', { name: '+54 3442 567890' }));

        expect(recordContactClick).toHaveBeenCalledOnce();
        expect(recordContactClick).toHaveBeenCalledWith({ id: PROVIDER_ID });
    });

    it('does not report when the Contactar button of the detail page is only opened', async () => {
        const user = userEvent.setup({ delay: null });
        render(
            <ProviderDetail
                locale="es"
                provider={provider}
                registerUsageHref="/es/mi-cuenta/directorio-proveedores/juan/registrar-uso/"
            />
        );

        await user.click(screen.getByRole('button', { name: 'Contactar' }));
        await screen.findByRole('dialog');

        expect(recordContactClick).not.toHaveBeenCalled();
    });
});
