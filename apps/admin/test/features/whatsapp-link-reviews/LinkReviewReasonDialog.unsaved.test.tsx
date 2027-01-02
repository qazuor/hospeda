import { fireEvent, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { useState } from 'react';
import { describe, expect, it, vi } from 'vitest';
import { LinkReviewReasonDialog } from '@/features/whatsapp-link-reviews/components/LinkReviewReasonDialog';
import { expectDraftIsGuarded } from '../../helpers/expect-draft-is-guarded';
import { renderWithProviders } from '../../helpers/render-with-providers';

vi.unmock('@/hooks/use-translations');

const onSubmit = vi.fn();

function Harness() {
    const [open, setOpen] = useState(true);
    return (
        <>
            <button
                type="button"
                onClick={() => setOpen(true)}
            >
                Abrir
            </button>
            <LinkReviewReasonDialog
                open={open}
                onOpenChange={setOpen}
                title="Revocar"
                description="Se corta el acceso."
                reasonLabel="Motivo"
                confirmLabel="Confirmar"
                cancelLabel="Cancelar"
                onSubmit={(input) => {
                    onSubmit(input);
                    setOpen(false);
                }}
            />
        </>
    );
}

const field = () => screen.getByLabelText('Motivo');

describe('LinkReviewReasonDialog with unsaved text', () => {
    it.each(['', '   '])('focuses the reason when submitting %j', async (value) => {
        renderWithProviders(<Harness />);
        fireEvent.change(field(), { target: { value } });
        fireEvent.click(screen.getByRole('button', { name: 'Confirmar' }));
        expect(await screen.findByText('Revisá el campo marcado.')).toBeVisible();
        expect(field()).toHaveAttribute('aria-invalid', 'true');
        expect(field()).toHaveFocus();
    });

    it('asks before discarding a reason and opens empty afterwards', async () => {
        const user = userEvent.setup({ delay: null });
        renderWithProviders(<Harness />);
        await user.type(field(), 'El número es de otra persona');
        await expectDraftIsGuarded({
            user,
            field,
            value: 'El número es de otra persona',
            cancelName: 'Cancelar'
        });
        expect(onSubmit).not.toHaveBeenCalled();
        await user.click(screen.getByRole('button', { name: 'Abrir' }));
        expect(field()).toHaveValue('');
    });

    it('closes untouched without asking', async () => {
        const user = userEvent.setup({ delay: null });
        renderWithProviders(<Harness />);
        await user.click(screen.getByRole('button', { name: 'Cancelar' }));
        await waitFor(() => expect(screen.queryByRole('dialog')).not.toBeInTheDocument());
        expect(screen.queryByRole('alertdialog')).not.toBeInTheDocument();
    });

    it('closes after submitting without asking', async () => {
        const user = userEvent.setup({ delay: null });
        renderWithProviders(<Harness />);
        await user.type(field(), 'El número es de otra persona');
        // jsdom does not submit the form from a user-event click (PointerEvent stub).
        fireEvent.click(screen.getByRole('button', { name: 'Confirmar' }));
        await waitFor(() => expect(screen.queryByRole('dialog')).not.toBeInTheDocument());
        expect(screen.queryByRole('alertdialog')).not.toBeInTheDocument();
        expect(onSubmit).toHaveBeenCalledWith({ reason: 'El número es de otra persona' });
        await user.click(screen.getByRole('button', { name: 'Abrir' }));
        expect(field()).toHaveValue('');
    });
});
