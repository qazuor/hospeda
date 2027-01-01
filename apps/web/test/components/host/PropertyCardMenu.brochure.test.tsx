import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { PropertyCardMenu } from '../../../src/components/host/PropertyCardMenu.client';

const { gate } = vi.hoisted(() => ({ gate: { value: 'open' } }));
vi.mock('../../../src/hooks/useListingPlanGate', () => ({
    useListingPlanGate: () => ({ gate: gate.value })
}));
vi.mock('../../../src/lib/env', () => ({
    getApiUrl: () => 'https://api.test',
    isLoggingEnabled: () => false
}));

const renderMenu = (vertical: 'venue' | 'experience' = 'venue', locale: 'es' | 'en' = 'en') =>
    render(
        <PropertyCardMenu
            locale={locale}
            label="More actions"
            brochure={{ vertical, listingId: 'listing-1', slug: 'listing', locale }}
        />
    );

function openMenu() {
    fireEvent.click(screen.getByRole('button', { name: 'More actions' }));
}

describe('PropertyCardMenu — «Descargar ficha» (HOS-1058)', () => {
    beforeEach(() => {
        gate.value = 'open';
        vi.stubGlobal('fetch', vi.fn());
        Object.defineProperty(URL, 'createObjectURL', {
            configurable: true,
            value: vi.fn(() => 'blob:pdf')
        });
        Object.defineProperty(URL, 'revokeObjectURL', { configurable: true, value: vi.fn() });
        vi.spyOn(HTMLAnchorElement.prototype, 'click').mockImplementation(() => {});
    });

    it('lives inside the actions menu, not as a button of its own', () => {
        renderMenu();
        expect(screen.queryByRole('img')).toBeNull();
        expect(screen.queryByRole('dialog')).toBeNull();
        openMenu();
        const items = screen.getAllByRole('menuitem');
        expect(items.map((item) => item.textContent)).toEqual(['Download PDF sheet']);
        expect(screen.queryByRole('menuitem', { name: /QR/ })).toBeNull();
        expect(fetch).not.toHaveBeenCalled();
    });

    it.each([
        'venue',
        'experience'
    ] as const)('downloads the %s brochure with credentials, locale and server filename', async (vertical) => {
        const names: string[] = [];
        vi.spyOn(HTMLAnchorElement.prototype, 'click').mockImplementation(function (
            this: HTMLAnchorElement
        ) {
            names.push(this.download);
        });
        vi.mocked(fetch).mockResolvedValue(
            new Response('%PDF', {
                headers: { 'content-disposition': 'attachment; filename="brochure.pdf"' }
            })
        );
        renderMenu(vertical);
        openMenu();
        fireEvent.click(screen.getByRole('menuitem', { name: 'Download PDF sheet' }));
        await waitFor(() => expect(names).toEqual(['brochure.pdf']));
        const segment = vertical === 'venue' ? 'venues' : 'experiences';
        expect(fetch).toHaveBeenCalledWith(
            `https://api.test/api/v1/protected/${segment}/listing-1/brochure`,
            {
                credentials: 'include',
                headers: { 'X-Client-Locale': 'en' }
            }
        );
    });

    it('links a locked brochure to the plans page', () => {
        gate.value = 'locked';
        renderMenu();
        openMenu();
        expect(
            screen.getByRole('menuitem', { name: /Download PDF sheet.*Premium/ })
        ).toHaveAttribute('href', '/en/planes/comer-y-salir/precios/');
        expect(fetch).not.toHaveBeenCalled();
    });

    it('turns a brochure API refusal into a plan link', async () => {
        vi.mocked(fetch).mockResolvedValue(new Response(null, { status: 403 }));
        renderMenu();
        openMenu();
        fireEvent.click(screen.getByRole('menuitem', { name: 'Download PDF sheet' }));
        await waitFor(() => expect(fetch).toHaveBeenCalledTimes(1));
        openMenu();
        expect(
            await screen.findByRole('menuitem', { name: /Download PDF sheet.*Premium/ })
        ).toHaveAttribute('href', '/en/planes/comer-y-salir/precios/');
        expect(screen.queryByRole('alert')).toBeNull();
    });

    it('says so outside the menu when the file cannot be generated', async () => {
        vi.mocked(fetch).mockResolvedValue(new Response(null, { status: 500 }));
        renderMenu();
        openMenu();
        fireEvent.click(screen.getByRole('menuitem', { name: 'Download PDF sheet' }));
        expect(await screen.findByRole('alert')).toBeInTheDocument();
    });
});
