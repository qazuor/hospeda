import es from '@repo/i18n/locales/es/admin-billing.json';
import { fireEvent, screen } from '@testing-library/react';
import { expect, it, vi } from 'vitest';
import { PromoCodeCreateDialog } from '@/features/billing-promo-codes/components/PromoCodeCreateDialog';
import { fetchApi } from '@/lib/api/client';
import { renderWithProviders } from '../../helpers/render-with-providers';

vi.unmock('@/hooks/use-translations');
vi.mock('@/lib/api/client', () => ({ fetchApi: vi.fn() }));

it('blocks invalid promo drafts, requires the existing confirmation and preserves the draft after a failure', async () => {
    const copy = es.promoCodes.editor;
    vi.mocked(fetchApi).mockRejectedValue(new Error('offline'));
    renderWithProviders(
        <PromoCodeCreateDialog
            open
            onOpenChange={vi.fn()}
        />
    );
    const code = screen.getByLabelText(copy.form.code);
    const review = screen.getByRole('button', { name: copy.review });
    review.focus();
    fireEvent.click(review);
    expect(await screen.findByRole('alert')).toHaveTextContent(
        'Revisá los campos marcados: hay 2 para corregir.'
    );
    expect(code).toHaveFocus();
    expect(fetchApi).not.toHaveBeenCalled();
    fireEvent.change(code, { target: { value: 'NEWCODE' } });
    fireEvent.change(screen.getByLabelText(copy.form.value), { target: { value: '25' } });
    fireEvent.click(review);
    const save = await screen.findByRole('button', { name: copy.create });
    expect(fetchApi).not.toHaveBeenCalled();
    fireEvent.click(save);
    expect(await screen.findByText(copy.toasts.createError)).toBeVisible();
    expect(save).toBeEnabled();
    expect(fetchApi).toHaveBeenCalledOnce();
    fireEvent.click(screen.getByRole('button', { name: copy.back }));
    expect(screen.getByLabelText(copy.form.code)).toHaveValue('NEWCODE');
});
