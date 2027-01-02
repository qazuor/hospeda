import { fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { describe, expect, it, vi } from 'vitest';
import { z } from 'zod';
import { ApiError } from '@/lib/errors';
import { type OnAppFormSaveError, SubmitNotice, useAppForm } from '@/lib/forms';

vi.unmock('@/hooks/use-translations');

const schema = z.object({
    first: z.string().trim().min(1, 'zodError.whatsappLinkReview.reason.min'),
    second: z.string().trim().min(1, 'zodError.whatsappLinkReview.reason.min')
});

function Harness({
    onSave,
    onSaveError,
    fieldPath,
    disabled
}: {
    onSave: (value: z.output<typeof schema>) => Promise<void> | void;
    onSaveError?: OnAppFormSaveError;
    fieldPath?: (path: string) => string;
    disabled?: boolean;
}) {
    const { form, formProps, noticeProps, errors, isSubmitting } = useAppForm({
        schema,
        defaultValues: { first: '', second: '' },
        onSave,
        onSaveError,
        fieldPath
    });
    return (
        <>
            <input
                aria-label="Otro formulario"
                aria-invalid="true"
            />
            <form {...formProps}>
                <SubmitNotice {...noticeProps} />
                {(['first', 'second'] as const).map((name) => (
                    <form.Field
                        key={name}
                        name={name}
                    >
                        {(field) => (
                            <label>
                                {name === 'first' ? 'Primero' : 'Segundo'}
                                <input
                                    required
                                    disabled={disabled}
                                    aria-invalid={Boolean(errors[name])}
                                    name={name}
                                    value={field.state.value}
                                    onChange={(event) => field.handleChange(event.target.value)}
                                />
                            </label>
                        )}
                    </form.Field>
                ))}
                <button
                    type="submit"
                    disabled={isSubmitting}
                >
                    Guardar
                </button>
            </form>
        </>
    );
}

const save = () => screen.getByRole('button', { name: 'Guardar' });

function fillValid() {
    fireEvent.change(screen.getByLabelText('Primero'), { target: { value: '  Un dato  ' } });
    fireEvent.change(screen.getByLabelText('Segundo'), { target: { value: 'Otro dato' } });
}

describe('useAppForm', () => {
    it.each([
        { first: 'Listo', focus: 'Segundo', message: 'Revisá el campo marcado.', count: 1 },
        {
            first: '',
            focus: 'Primero',
            message: 'Revisá los campos marcados: hay 2 para corregir.',
            count: 2
        }
    ])('announces $count invalid fields and focuses $focus', async ({
        first,
        focus,
        message,
        count
    }) => {
        const onSave = vi.fn();
        render(<Harness onSave={onSave} />);
        fireEvent.change(screen.getByLabelText('Primero'), { target: { value: first } });
        fireEvent.click(save());

        const alert = await screen.findByRole('alert');
        expect(alert).toHaveTextContent(message);
        expect(within(alert).getAllByRole('listitem')).toHaveLength(count);
        expect(screen.getByLabelText(focus)).toHaveFocus();
        if (count === 2) {
            fireEvent.click(within(alert).getByRole('button', { name: /Segundo/ }));
            expect(screen.getByLabelText('Segundo')).toHaveFocus();
        }
        expect(onSave).not.toHaveBeenCalled();
    });

    it('keeps a hidden API field in the summary without a navigation button', async () => {
        const detail = { code: 'TOO_SMALL', messageKey: 'zodError.whatsappLinkReview.reason.min' };
        const onSave = vi.fn().mockRejectedValueOnce(
            new ApiError('Invalid', {
                status: 400,
                body: {
                    error: {
                        code: 'VALIDATION_ERROR',
                        messageKey: 'validationError.validation.failed',
                        details: [
                            { ...detail, field: 'first' },
                            { ...detail, field: 'hiddenField' }
                        ]
                    }
                }
            })
        );
        render(<Harness onSave={onSave} />);
        fillValid();
        fireEvent.click(save());

        const alert = await screen.findByRole('alert');
        expect(alert).toHaveTextContent('Revisá los campos marcados: hay 2 para corregir.');
        expect(alert).toHaveTextContent('El dato "hiddenField" (no está en esta pantalla)');
        // The buttons come with the labels, read from the controls after the commit.
        await within(alert).findByRole('button', { name: /Primero/ });
        expect(within(alert).getAllByRole('button')).toHaveLength(1);
        expect(screen.getByLabelText('Primero')).toHaveAttribute('aria-invalid', 'true');
        expect(screen.getByLabelText('Primero')).toHaveValue('  Un dato  ');
        expect(onSave).toHaveBeenCalledWith({ first: 'Un dato', second: 'Otro dato' });
        fireEvent.click(save());
        await waitFor(() => expect(screen.getByLabelText('Primero')).toHaveValue(''));
        expect(screen.queryByRole('alert')).not.toBeInTheDocument();
    });

    it('keeps the draft after a network failure and re-enables saving', async () => {
        let rejectSave: (error: Error) => void = () => {
            throw new Error('Save did not start');
        };
        const onSave = vi.fn(
            () =>
                new Promise<void>((_, reject) => {
                    rejectSave = reject;
                })
        );
        render(<Harness onSave={onSave} />);
        fillValid();
        fireEvent.click(save());
        await waitFor(() => expect(onSave).toHaveBeenCalledOnce());
        expect(save()).toBeDisabled();
        rejectSave(new TypeError('Failed to fetch'));

        expect(await screen.findByRole('alert')).toHaveTextContent('Error al guardar');
        expect(save()).toBeEnabled();
        expect(screen.getByLabelText('Primero')).toHaveValue('  Un dato  ');
    });

    it('shows a custom message for a conflict instead of leaking the server message', async () => {
        const error = new ApiError('Conflict', { status: 409 });
        const onSaveError = vi.fn(() => 'Otra persona guardó primero.');
        render(
            <Harness
                onSave={vi.fn().mockRejectedValue(error)}
                onSaveError={onSaveError}
            />
        );
        fillValid();
        fireEvent.click(save());

        expect(await screen.findByRole('alert')).toHaveTextContent('Otra persona guardó primero.');
        expect(onSaveError).toHaveBeenCalledWith({ error });
        expect(screen.getByLabelText('Primero')).toHaveValue('  Un dato  ');
    });

    it('stops a half-typed number or date instead of saving it as empty', async () => {
        const onSave = vi.fn();
        render(<Harness onSave={onSave} />);
        fillValid();
        const second = screen.getByLabelText('Segundo');
        // jsdom never reports `badInput`, which is what a browser says of "5e".
        Object.defineProperty(second, 'validity', {
            configurable: true,
            value: { badInput: true }
        });
        fireEvent.click(save());

        const alert = await screen.findByRole('alert');
        expect(alert).toHaveTextContent('Revisá el campo marcado.');
        expect(alert).toHaveTextContent('Revisá el valor de este campo.');
        expect(second).toHaveAttribute('aria-invalid', 'true');
        expect(second).toHaveFocus();
        expect(onSave).not.toHaveBeenCalled();

        Object.defineProperty(second, 'validity', {
            configurable: true,
            value: { badInput: false }
        });
        fireEvent.click(save());
        await waitFor(() => expect(onSave).toHaveBeenCalledOnce());
        expect(screen.queryByRole('alert')).not.toBeInTheDocument();
    });

    const refusal = (issues: readonly { field: string; messageKey: string }[]) =>
        new ApiError('Invalid', {
            status: 400,
            body: {
                error: {
                    code: 'VALIDATION_ERROR',
                    messageKey: 'validationError.validation.failed',
                    details: issues.map((issue) => ({ code: 'TOO_SMALL', ...issue }))
                }
            }
        });

    it('focuses the refused field once its control is enabled again', async () => {
        const error = refusal([
            { field: 'second', messageKey: 'zodError.whatsappLinkReview.reason.min' }
        ]);
        const view = render(<Harness onSave={() => Promise.reject(error)} />);
        fillValid();
        fireEvent.click(save());
        // The parent mutation still says "pending" when the refusal renders.
        view.rerender(
            <Harness
                onSave={() => Promise.reject(error)}
                disabled
            />
        );
        await screen.findByRole('alert');
        expect(screen.getByLabelText('Segundo')).not.toHaveFocus();

        view.rerender(<Harness onSave={() => Promise.reject(error)} />);
        expect(screen.getByLabelText('Segundo')).toHaveFocus();
    });

    it('does not take the focus back after the person moved on', async () => {
        const error = refusal([
            { field: 'second', messageKey: 'zodError.whatsappLinkReview.reason.min' }
        ]);
        render(<Harness onSave={() => Promise.reject(error)} />);
        fillValid();
        fireEvent.click(save());
        await waitFor(() => expect(screen.getByLabelText('Segundo')).toHaveFocus());

        screen.getByLabelText('Primero').focus();
        fireEvent.change(screen.getByLabelText('Primero'), { target: { value: 'Otro' } });
        expect(screen.getByLabelText('Primero')).toHaveFocus();
    });

    it('keeps every refused value that has no control of its own', async () => {
        const error = refusal([
            { field: 'alpha', messageKey: 'zodError.whatsappLinkReview.reason.min' },
            { field: 'beta', messageKey: 'zodError.whatsappLinkReview.reason.max' }
        ]);
        render(
            <Harness
                onSave={() => Promise.reject(error)}
                fieldPath={() => '_form'}
            />
        );
        fillValid();
        fireEvent.click(save());

        const notice = await screen.findByRole('alert');
        expect(notice).toHaveTextContent(
            'El motivo debe tener al menos 10 caracteres. El motivo no puede superar los 500 caracteres'
        );
    });
});
