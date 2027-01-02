import { act, fireEvent, render, screen } from '@testing-library/react';
import { useState } from 'react';
import { describe, expect, it, vi } from 'vitest';
import { Dialog, DialogContent, DialogDescription, DialogTitle } from '@/components/ui/dialog';
import { useDirtyDialog } from '@/hooks/use-dirty-dialog';

vi.unmock('@/hooks/use-translations');

let finishSave: () => void;
let reopen: () => void;

function Editor({ isPending = false }: { readonly isPending?: boolean }) {
    const [open, setOpen] = useState(true);
    finishSave = () => setOpen(false);
    reopen = () => setOpen(true);
    const [value, setValue] = useState('');
    function onOpenChange(next: boolean) {
        if (!next) setValue('');
        setOpen(next);
    }
    const { handleOpenChange, confirmDialog } = useDirtyDialog({
        open,
        isDirty: () => value !== '',
        isPending,
        onOpenChange
    });
    return (
        <>
            <Dialog
                open={open}
                onOpenChange={handleOpenChange}
            >
                <DialogContent>
                    <DialogTitle>Editor</DialogTitle>
                    <DialogDescription>Edit the draft.</DialogDescription>
                    <input
                        aria-label="Draft"
                        value={value}
                        onChange={(event) => setValue(event.target.value)}
                    />
                    <button
                        type="button"
                        onClick={() => handleOpenChange(false)}
                    >
                        Cancelar
                    </button>
                    <button
                        type="button"
                        onClick={() => onOpenChange(false)}
                    >
                        Guardar
                    </button>
                </DialogContent>
            </Dialog>
            {confirmDialog}
        </>
    );
}

const pressEscape = () => fireEvent.keyDown(document, { key: 'Escape' });
const dismissals = [
    ['Escape', pressEscape],
    [
        'outside pointer',
        (container: HTMLElement) => {
            const overlay = container.ownerDocument.querySelector('[data-slot="dialog-overlay"]');
            if (!overlay) throw new Error('Missing dialog overlay');
            fireEvent.pointerDown(overlay, { pointerType: 'mouse', button: 0, ctrlKey: false });
            fireEvent.click(overlay);
        }
    ],
    ['close button', () => fireEvent.click(screen.getByRole('button', { name: /close|cerrar/i }))],
    ['cancel', () => fireEvent.click(screen.getByRole('button', { name: 'Cancelar' }))]
] as const;

describe('dirty dialogs', () => {
    it.each(
        dismissals
    )('asks before discarding via %s and keeps editing intact', async (_name, dismiss) => {
        const { container } = render(<Editor />);
        await new Promise((resolve) => setTimeout(resolve, 0));
        fireEvent.change(screen.getByRole('textbox'), { target: { value: 'Draft text' } });
        dismiss(container);
        expect(screen.getByRole('alertdialog')).toHaveTextContent('Cambios sin guardar');
        fireEvent.click(screen.getByRole('button', { name: 'Seguir editando' }));
        expect(screen.getByRole('textbox')).toHaveValue('Draft text');
        fireEvent.click(screen.getByRole('button', { name: 'Cancelar' }));
        fireEvent.click(screen.getByRole('button', { name: 'Descartar y salir' }));
        expect(screen.queryByRole('dialog')).not.toBeInTheDocument();
    });

    it.each(
        dismissals
    )('closes an untouched dialog via %s without asking', async (_name, dismiss) => {
        const { container } = render(<Editor />);
        await new Promise((resolve) => setTimeout(resolve, 0));
        dismiss(container);
        expect(screen.queryByRole('alertdialog')).not.toBeInTheDocument();
        expect(screen.queryByRole('dialog')).not.toBeInTheDocument();
    });

    it('Escape dismisses only the confirmation; successful save then closes directly', () => {
        render(<Editor />);
        fireEvent.change(screen.getByRole('textbox'), { target: { value: 'Draft text' } });
        pressEscape();
        expect(screen.getByRole('alertdialog')).toBeInTheDocument();
        pressEscape();
        expect(screen.queryByRole('alertdialog')).not.toBeInTheDocument();
        expect(screen.getByRole('textbox')).toHaveValue('Draft text');
        fireEvent.click(screen.getByRole('button', { name: 'Guardar' }));
        expect(screen.queryByRole('dialog')).not.toBeInTheDocument();
    });

    it('drops the question when a save in flight closes the dialog, also for the next opening', () => {
        render(<Editor />);
        fireEvent.change(screen.getByRole('textbox'), { target: { value: 'Draft text' } });
        fireEvent.click(screen.getByRole('button', { name: 'Cancelar' }));
        expect(screen.getByRole('alertdialog')).toBeInTheDocument();
        act(() => finishSave());
        expect(screen.queryByRole('alertdialog')).not.toBeInTheDocument();
        act(() => reopen());
        expect(screen.getByRole('dialog')).toBeInTheDocument();
        expect(screen.queryByRole('alertdialog')).not.toBeInTheDocument();
    });

    it.each(dismissals)('stays open on %s while a save is in flight', async (_name, dismiss) => {
        const { container } = render(<Editor isPending />);
        await new Promise((resolve) => setTimeout(resolve, 0));
        dismiss(container);
        expect(screen.queryByRole('alertdialog')).not.toBeInTheDocument();
        expect(screen.getByRole('dialog')).toBeInTheDocument();
        act(() => finishSave());
        expect(screen.queryByRole('dialog')).not.toBeInTheDocument();
    });
});
