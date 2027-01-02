import { fireEvent, render, screen, within } from '@testing-library/react';
import { expect, it, vi } from 'vitest';
import { ConfirmActButton } from '@/components/shared/ConfirmActButton';

vi.unmock('@/hooks/use-translations');

const show = ({ isPending = false } = {}) => {
    const onConfirm = vi.fn();
    render(
        <ConfirmActButton
            label="Revocar"
            title="¿Revocar?"
            description="No se puede deshacer."
            subject={{
                type: 'user',
                id: '10000000-0000-4000-8000-000000000001',
                status: 'ok',
                name: 'Ana Pérez',
                context: []
            }}
            confirmLabel="Sí, revocar"
            cancelLabel="Volver"
            isPending={isPending}
            onConfirm={onConfirm}
            testId="act"
        />
    );
    return onConfirm;
};

it('names whom it acts on and does nothing until the second click', () => {
    const onConfirm = show();
    fireEvent.click(screen.getByTestId('act'));
    const dialog = within(screen.getByRole('alertdialog', { name: '¿Revocar?' }));
    expect(dialog.getByText('Ana Pérez')).toBeVisible();
    expect(onConfirm).not.toHaveBeenCalled();

    fireEvent.click(dialog.getByRole('button', { name: 'Sí, revocar' }));
    expect(onConfirm).toHaveBeenCalledOnce();
    expect(screen.queryByRole('alertdialog')).toBeNull();
});

it('goes back without acting', () => {
    const onConfirm = show();
    fireEvent.click(screen.getByTestId('act'));
    fireEvent.click(screen.getByRole('button', { name: 'Volver' }));
    expect(screen.queryByRole('alertdialog')).toBeNull();
    expect(onConfirm).not.toHaveBeenCalled();
});

it('cannot ask while the act is running', () => {
    show({ isPending: true });
    expect(screen.getByTestId('act')).toBeDisabled();
});
