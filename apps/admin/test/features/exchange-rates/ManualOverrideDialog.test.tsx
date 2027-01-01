/**
 * HOS-4278 (AC-F4-2.2): the manual rate shows the message of a field error, whatever its shape.
 */
import { act, fireEvent, screen } from '@testing-library/react';
import { useState } from 'react';
import { expect, it, vi } from 'vitest';
import { ManualOverrideDialog } from '@/features/exchange-rates/components/ManualOverrideDialog';
import { ApiError } from '@/lib/errors';
import { renderWithProviders } from '../../helpers/render-with-providers';

vi.unmock('@/hooks/use-translations');
const injected = vi.hoisted(() => ({ set: (_error: unknown) => {} }));
vi.mock('@/lib/forms', async (importActual) => {
    const original = await importActual<typeof import('@/lib/forms')>();
    const useAppForm: typeof original.useAppForm = (options) => {
        const result = original.useAppForm(options);
        injected.set = (error) => {
            const form = result.form as unknown as {
                setFieldMeta: (
                    name: string,
                    update: (state: { errorMap: Record<string, unknown> }) => unknown
                ) => void;
            };
            act(() =>
                form.setFieldMeta('rate', (meta) => ({
                    ...meta,
                    isTouched: true,
                    errorMap: { ...meta.errorMap, onChange: error, onBlur: 'Otro error' }
                }))
            );
        };
        return result;
    };
    return { ...original, useAppForm };
});

it.each([
    ['a Zod issue', { message: 'Tiene que ser positiva' }],
    ['a text', 'Tiene que ser positiva']
])('shows the message of the rate when the error is %s', (_name, onChange) => {
    renderWithProviders(
        <ManualOverrideDialog
            open
            onOpenChange={vi.fn()}
            onSubmit={vi.fn()}
        />
    );

    injected.set(onChange);

    expect(screen.getByText('Tiene que ser positiva').parentElement).toContainElement(
        document.getElementById('rate')
    );
    expect(screen.queryByText(/Otro error/)).not.toBeInTheDocument();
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
