import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { SeoForm } from '@/components/host/editor/forms/SeoForm.client';
import { apiClient } from '@/lib/api/client';

vi.mock('@/lib/api/client', () => ({ apiClient: { patch: vi.fn() } }));

const title = 'Título personalizado de la ficha pública';
const defaults = {
    seoTitleDefault: 'Nombre de la ficha',
    seoDescriptionDefault: 'Resumen de la ficha'
};

describe.each([
    { vertical: 'venue', plural: 'venues' },
    { vertical: 'experience', plural: 'experiences' }
] as const)('SEO form for $vertical', ({ vertical, plural }) => {
    beforeEach(() => {
        vi.mocked(apiClient.patch).mockReset().mockResolvedValue({ ok: true, data: {} });
    });

    it('shows the existing override, previews the default on clear, and only saves the changed field', async () => {
        render(
            <SeoForm
                locale="es"
                vertical={vertical}
                listingId="listing-id"
                initialData={{ ...defaults, seoTitle: title, seoDescription: 'x'.repeat(75) }}
            />
        );
        const input = screen.getByLabelText('Título para Google');
        expect(input).toHaveValue(title);
        expect(input).toHaveAttribute('maxLength', '60');

        fireEvent.change(input, { target: { value: '' } });
        expect(
            screen.getByText(/Si lo dejás vacío, se publica: «Nombre de la ficha»/)
        ).toBeInTheDocument();
        fireEvent.click(screen.getByRole('button', { name: /Guardar cambios/i }));

        await waitFor(() => expect(apiClient.patch).toHaveBeenCalledOnce());
        const request = vi.mocked(apiClient.patch).mock.calls[0]?.[0];
        expect(request?.path).toBe(`/api/v1/protected/${plural}/listing-id`);
        expect(JSON.parse(JSON.stringify(request?.body))).toEqual({ seo: { title: '' } });
    });

    it('validates title length before making a request', async () => {
        render(
            <SeoForm
                locale="es"
                vertical={vertical}
                listingId="listing-id"
                initialData={{ ...defaults, seoTitle: '', seoDescription: '' }}
            />
        );
        const input = screen.getByLabelText('Título para Google');

        fireEvent.change(input, { target: { value: 'Corto' } });
        fireEvent.click(screen.getByRole('button', { name: /Guardar cambios/i }));

        await waitFor(() => expect(input).toHaveAttribute('aria-invalid', 'true'));
        expect(apiClient.patch).not.toHaveBeenCalled();
    });
});
