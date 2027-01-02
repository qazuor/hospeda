import es from '@repo/i18n/locales/es/admin-billing.json';
import { fireEvent, screen } from '@testing-library/react';
import { useState } from 'react';
import { expect, it, vi } from 'vitest';
import { PromoCodeCreateDialog } from '@/features/billing-promo-codes/components/PromoCodeCreateDialog';
import { fetchApi } from '@/lib/api/client';
import { expectErrorLinks, fieldRejection } from '../../helpers/form-error-links';
import { renderWithProviders } from '../../helpers/render-with-providers';

vi.unmock('@/hooks/use-translations');
vi.mock('@/lib/api/client', () => ({ fetchApi: vi.fn() }));

it('reopens an abandoned promo review with the original defaults', async () => {
    function Harness() {
        const [open, setOpen] = useState(true);
        return (
            <>
                <button
                    type="button"
                    onClick={() => setOpen(true)}
                >
                    Open promo
                </button>
                <PromoCodeCreateDialog
                    open={open}
                    onOpenChange={setOpen}
                />
            </>
        );
    }
    const copy = es.promoCodes.editor;
    renderWithProviders(<Harness />);
    fireEvent.change(screen.getByLabelText(copy.form.code), { target: { value: 'NEWCODE' } });
    fireEvent.change(screen.getByLabelText(copy.form.value), { target: { value: '25' } });
    fireEvent.click(screen.getByRole('button', { name: copy.review }));
    await screen.findByTestId('promo-code-confirmation');
    fireEvent.keyDown(document, { key: 'Escape' });
    fireEvent.click(await screen.findByRole('button', { name: 'Descartar y salir' }));
    expect(screen.queryByRole('dialog')).not.toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: 'Open promo' }));
    expect(screen.getByLabelText(copy.form.code)).toHaveValue('');
    expect(screen.queryByTestId('promo-code-confirmation')).not.toBeInTheDocument();
});

it.each([
    'DISCOUNT',
    'TRIAL_EXTENSION'
] as const)('links all %s promo fields after coming back from review', async (kind) => {
    const copy = es.promoCodes.editor;
    const paths = [
        'code',
        'kind',
        'allVerticals',
        'verticals',
        'totalQuota',
        'validFrom',
        'validUntil',
        'stackable',
        'usableWithAnotherActive',
        ...(kind === 'DISCOUNT'
            ? ['discountKind', 'value', 'durationKind', 'durationCharges', 'referralReferee']
            : ['extensionDays'])
    ];
    vi.mocked(fetchApi).mockReset().mockRejectedValue(fieldRejection(paths));
    renderWithProviders(
        <PromoCodeCreateDialog
            open
            onOpenChange={vi.fn()}
        />
    );
    fireEvent.change(screen.getByLabelText(copy.form.code), { target: { value: 'NEWCODE' } });
    fireEvent.change(screen.getByLabelText(copy.form.effectKind), { target: { value: kind } });
    if (kind === 'DISCOUNT') {
        fireEvent.change(screen.getByLabelText(copy.form.value), { target: { value: '25' } });
    }
    fireEvent.click(screen.getByLabelText(copy.form.allVerticals));
    fireEvent.click(screen.getByLabelText(copy.verticals.accommodation));
    fireEvent.click(screen.getByRole('button', { name: copy.review }));
    fireEvent.click(await screen.findByRole('button', { name: copy.create }));
    await screen.findByRole('alert');
    fireEvent.click(screen.getByRole('button', { name: copy.back }));
    await expectErrorLinks(paths);
});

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

it.each([
    'totalQuota',
    'validUntil'
] as const)('never reviews a half-typed %s as if it were empty', async (name) => {
    const copy = es.promoCodes.editor;
    vi.mocked(fetchApi).mockReset();
    renderWithProviders(
        <PromoCodeCreateDialog
            open
            onOpenChange={vi.fn()}
        />
    );
    fireEvent.change(screen.getByLabelText(copy.form.code), { target: { value: 'NEWCODE' } });
    fireEvent.change(screen.getByLabelText(copy.form.value), { target: { value: '25' } });
    const control = document.querySelector<HTMLInputElement>(`input[name="${name}"]`);
    if (!control) throw new Error(`Missing ${name}`);
    // jsdom never reports `badInput`, which is what a browser says of a half-typed control.
    Object.defineProperty(control, 'validity', { configurable: true, value: { badInput: true } });
    fireEvent.click(screen.getByRole('button', { name: copy.review }));

    expect(await screen.findByRole('alert')).toHaveTextContent('Revisá el campo marcado.');
    expect(control).toHaveAttribute('aria-invalid', 'true');
    expect(control).toHaveFocus();
    expect(screen.queryByTestId('promo-code-confirmation')).not.toBeInTheDocument();
    expect(fetchApi).not.toHaveBeenCalled();
});
