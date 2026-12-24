/**
 * @file ListingBadgePanel.test.tsx
 * @description HOS-3095: the «Sumá el badge a tu web» island — preview,
 * variant switching, and the copy-to-clipboard button. Renders with the real
 * `es` translations so assertions read the visible copy.
 */
import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { ListingBadgePanel } from '../../../../src/components/shared/badge/ListingBadgePanel.client';
import { LISTING_BADGE_TEXT } from '../../../../src/lib/badge/listing-badge';

const SITE_URL = 'https://hospeda.com.ar';
const LISTING_URL = 'https://hospeda.com.ar/es/comer-y-salir/la-parrilla/';

function renderPanel() {
    return render(
        <ListingBadgePanel
            locale="es"
            siteUrl={SITE_URL}
            listingUrl={LISTING_URL}
        />
    );
}

function snippetValue(): string {
    return (screen.getByTestId('listing-badge-snippet') as HTMLTextAreaElement).value;
}

/**
 * Texts of every `role="status"` live region. The page has other, empty status
 * regions, so the copy feedback is found by its text WITHIN that role: removing
 * `role` from the feedback paragraph makes the lookup fail.
 */
function liveRegionTexts(): readonly string[] {
    return screen.getAllByRole('status').map((node) => node.textContent ?? '');
}

describe('ListingBadgePanel', () => {
    beforeEach(() => {
        Object.defineProperty(navigator, 'clipboard', {
            value: { writeText: vi.fn().mockResolvedValue(undefined) },
            writable: true,
            configurable: true
        });
    });

    it('previews the default light/medium badge with its alt text', () => {
        // Act
        renderPanel();
        // Assert
        const preview = screen.getByTestId('listing-badge-preview');
        expect(preview).toHaveAttribute('src', '/badge/hospeda-badge-light-md.svg');
        expect(preview).toHaveAttribute('alt', LISTING_BADGE_TEXT);
        expect(preview).toHaveAttribute('lang', 'es');
        expect(preview).toHaveAttribute('width', '184');
        expect(screen.getByRole('radio', { name: 'Claro' })).toBeChecked();
        expect(snippetValue()).toContain('utm_content=light-md');
        expect(snippetValue()).toContain(`href="${LISTING_URL}?utm_source=badge`);
    });

    it('switches the preview and the snippet when another theme and size are picked', () => {
        // Arrange
        renderPanel();
        // Act
        fireEvent.click(screen.getByRole('radio', { name: 'Oscuro' }));
        fireEvent.click(screen.getByRole('radio', { name: /Chico/ }));
        // Assert
        expect(screen.getByTestId('listing-badge-preview')).toHaveAttribute(
            'src',
            '/badge/hospeda-badge-dark-sm.svg'
        );
        expect(snippetValue()).toContain('hospeda-badge-dark-sm.svg');
        expect(snippetValue()).toContain('utm_content=dark-sm');
        expect(snippetValue()).not.toContain('light-md');
    });

    it('labels each size with its pixel dimensions', () => {
        renderPanel();
        expect(screen.getByRole('radio', { name: 'Grande · 230 × 80 px' })).toBeInTheDocument();
    });

    it('copies the current snippet and announces it', async () => {
        // Arrange
        renderPanel();
        fireEvent.click(screen.getByRole('radio', { name: 'Oscuro' }));
        const expected = snippetValue();
        // Act
        fireEvent.click(screen.getByRole('button', { name: 'Copiar el código' }));
        // Assert
        await waitFor(() => {
            expect(navigator.clipboard.writeText).toHaveBeenCalledWith(expected);
        });
        await waitFor(() => {
            expect(liveRegionTexts()).toContainEqual(expect.stringContaining('¡Copiado!'));
        });
    });

    it('copies from the keyboard', async () => {
        // Arrange
        // `userEvent.setup()` installs its own clipboard stub: replace it after.
        const user = userEvent.setup({ delay: null });
        const writeText = vi.fn().mockResolvedValue(undefined);
        Object.defineProperty(navigator, 'clipboard', {
            value: { writeText },
            writable: true,
            configurable: true
        });
        renderPanel();
        const button = screen.getByRole('button', { name: 'Copiar el código' });
        // Act
        button.focus();
        await user.keyboard('{Enter}');
        // Assert
        await waitFor(() => {
            expect(writeText).toHaveBeenCalledWith(snippetValue());
        });
    });

    it('selects the snippet and says so when the clipboard refuses', async () => {
        // Arrange
        vi.mocked(navigator.clipboard.writeText).mockRejectedValueOnce(new Error('denied'));
        renderPanel();
        // Act
        fireEvent.click(screen.getByRole('button', { name: 'Copiar el código' }));
        // Assert
        await waitFor(() => {
            expect(liveRegionTexts()).toContainEqual(
                expect.stringContaining('No pudimos copiarlo')
            );
        });
        const textarea = screen.getByTestId('listing-badge-snippet') as HTMLTextAreaElement;
        expect(textarea.selectionEnd - textarea.selectionStart).toBe(textarea.value.length);
    });

    it('downloads the PNG of the default variant from a real link (HOS-3190)', () => {
        // Act
        renderPanel();
        // Assert
        const link = screen.getByRole('link', { name: 'Descargar imagen' });
        expect(link.tagName).toBe('A');
        expect(link).toHaveAttribute('href', '/badge/hospeda-badge-light-md.png');
        expect(link).toHaveAttribute('download', 'hospeda-badge-light-md.png');
        expect(link).toHaveAccessibleDescription(/184 × 64 px/);
    });

    it('downloads the PNG of the theme and size the owner picked (HOS-3190)', () => {
        // Arrange
        renderPanel();
        // Act
        fireEvent.click(screen.getByRole('radio', { name: 'Oscuro' }));
        fireEvent.click(screen.getByRole('radio', { name: /Grande/ }));
        // Assert
        const link = screen.getByRole('link', { name: 'Descargar imagen' });
        expect(link).toHaveAttribute('href', '/badge/hospeda-badge-dark-lg.png');
        expect(link).toHaveAttribute('download', 'hospeda-badge-dark-lg.png');
        expect(link).toHaveAccessibleDescription(/230 × 80 px/);
    });

    it('keeps the snippet on the SVG while the download is a PNG (HOS-3190)', () => {
        renderPanel();
        expect(snippetValue()).toContain('hospeda-badge-light-md.svg');
        expect(snippetValue()).not.toContain('.png');
    });

    it('offers the link and image addresses for builders that take no code', () => {
        renderPanel();
        expect(
            screen.getByDisplayValue(
                `${LISTING_URL}?utm_source=badge&utm_medium=referral&utm_campaign=hospeda-badge&utm_content=light-md`
            )
        ).toBeInTheDocument();
        expect(
            screen.getByDisplayValue('https://hospeda.com.ar/badge/hospeda-badge-light-md.svg')
        ).toBeInTheDocument();
    });
});
