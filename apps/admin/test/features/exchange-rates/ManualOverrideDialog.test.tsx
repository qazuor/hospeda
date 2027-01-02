/**
 * The manual rate names what is wrong and keeps what was typed.
 */
import { fireEvent, screen, waitFor } from '@testing-library/react';
import { useState } from 'react';
import { expect, it, vi } from 'vitest';
import { ManualOverrideDialog } from '@/features/exchange-rates/components/ManualOverrideDialog';
import { ApiError } from '@/lib/errors';
import { renderWithProviders } from '../../helpers/render-with-providers';

vi.unmock('@/hooks/use-translations');

it('says once, in words, what is wrong with the rate (HOS-4619)', async () => {
    renderWithProviders(
        <ManualOverrideDialog
            open
            onOpenChange={vi.fn()}
            onSubmit={vi.fn()}
        />
    );
    const rate = document.getElementById('rate') as HTMLElement;
    fireEvent.submit(rate.closest('form') as HTMLFormElement);

    await waitFor(() => expect(rate).toHaveAccessibleDescription());
    expect(document.body).not.toHaveTextContent('validationRatePositive');
});

it('focuses the invalid rate and retains the amount after a failed save with a hidden error', async () => {
    const onSubmit = vi.fn().mockRejectedValue(
        new ApiError('Invalid', {
            status: 400,
            body: {
                error: {
                    code: 'VALIDATION_ERROR',
                    messageKey: 'validationError.validation.failed',
                    details: [
                        {
                            field: 'hiddenField',
                            messageKey: 'zodError.whatsappLinkReview.reason.min',
                            code: 'TOO_SMALL'
                        }
                    ]
                }
            }
        })
    );
    renderWithProviders(
        <ManualOverrideDialog
            open
            onOpenChange={vi.fn()}
            onSubmit={onSubmit}
        />
    );
    const rate = screen.getByRole('spinbutton');
    const save = screen
        .getByRole('dialog')
        .querySelector<HTMLButtonElement>('button[type="submit"]');
    if (!save) throw new Error('No submit button');
    save.focus();
    fireEvent.click(save);
    expect(await screen.findByRole('alert')).toHaveTextContent('Revisá el campo marcado.');
    expect(rate).toHaveFocus();
    expect(onSubmit).not.toHaveBeenCalled();
    fireEvent.change(rate, { target: { value: '1250' } });
    fireEvent.click(save);
    expect(await screen.findByRole('alert')).toHaveTextContent(
        'El dato "hiddenField" (no está en esta pantalla)'
    );
    expect(rate).toHaveValue(1250);
    expect(save).toBeEnabled();
});

function ManualRateHarness() {
    const [open, setOpen] = useState(true);
    return (
        <>
            <button
                type="button"
                onClick={() => setOpen(true)}
            >
                Open rate
            </button>
            <ManualOverrideDialog
                open={open}
                onOpenChange={setOpen}
                onSubmit={vi.fn()}
            />
        </>
    );
}

it('keeps the typed rate when staying and resets it after discarding', async () => {
    renderWithProviders(<ManualRateHarness />);
    const rate = () => screen.getByRole('spinbutton');
    fireEvent.change(rate(), { target: { value: '1234' } });
    fireEvent.keyDown(rate(), { key: 'Escape' });
    fireEvent.click(await screen.findByRole('button', { name: 'Seguir editando' }));
    expect(rate()).toHaveValue(1234);
    fireEvent.keyDown(rate(), { key: 'Escape' });
    fireEvent.click(await screen.findByRole('button', { name: 'Descartar y salir' }));
    fireEvent.click(screen.getByRole('button', { name: 'Open rate' }));
    expect(rate()).not.toHaveValue(1234);
});
