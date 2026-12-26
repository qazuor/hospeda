/**
 * Toasts over an open dialog or sheet (HOS-3901). An error toast stays until it
 * is closed, so closing it must not take the dialog, and its form, with it.
 */

import { act, render, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { toast as sonnerToast } from 'sonner';
import { afterEach, beforeAll, describe, expect, it, vi } from 'vitest';
import {
    AlertDialog,
    AlertDialogContent,
    AlertDialogDescription,
    AlertDialogTitle
} from '@/components/ui/alert-dialog';
import { Dialog, DialogContent, DialogDescription, DialogTitle } from '@/components/ui/dialog';
import { Sheet, SheetContent, SheetDescription, SheetTitle } from '@/components/ui/sheet';
import { ToastProvider } from '@/components/ui/ToastProvider';

type SurfaceProps = { readonly onOpenChange: (open: boolean) => void };

const DialogSurface = ({ onOpenChange }: SurfaceProps) => (
    <Dialog
        open
        onOpenChange={onOpenChange}
    >
        <DialogContent showCloseButton={false}>
            <DialogTitle>Título</DialogTitle>
            <DialogDescription>Texto</DialogDescription>
            <input aria-label="Nombre" />
        </DialogContent>
    </Dialog>
);

const sheetSurface = (modal: boolean) =>
    function SheetSurface({ onOpenChange }: SurfaceProps) {
        return (
            <Sheet
                open
                onOpenChange={onOpenChange}
                modal={modal}
            >
                <SheetContent
                    showCloseButton={false}
                    data-modal={modal ? 'true' : 'false'}
                >
                    <SheetTitle>Título</SheetTitle>
                    <SheetDescription>Texto</SheetDescription>
                    <input aria-label="Nombre" />
                </SheetContent>
            </Sheet>
        );
    };

const AlertDialogSurface = ({ onOpenChange }: SurfaceProps) => (
    <AlertDialog
        open
        onOpenChange={onOpenChange}
    >
        <AlertDialogContent>
            <AlertDialogTitle>Título</AlertDialogTitle>
            <AlertDialogDescription>Texto</AlertDialogDescription>
            <input aria-label="Nombre" />
        </AlertDialogContent>
    </AlertDialog>
);

const SURFACES = [
    ['Dialog', DialogSurface],
    ['modal Sheet', sheetSurface(true)],
    ['non-modal Sheet', sheetSurface(false)],
    ['AlertDialog', AlertDialogSurface]
] as const;

const DISMISSABLE = SURFACES.filter(([name]) => name !== 'AlertDialog');

async function setup(Surface: (props: SurfaceProps) => React.ReactNode) {
    const onOpenChange = vi.fn();
    // user-event refuses to click under `pointer-events: none`, like a browser.
    const user = userEvent.setup({ delay: null });
    render(
        <ToastProvider>
            <button type="button">Afuera</button>
            <Surface onOpenChange={onOpenChange} />
        </ToastProvider>
    );
    // Radix starts listening for outside presses one tick after mounting.
    await act(async () => {
        await new Promise((resolve) => setTimeout(resolve, 10));
        sonnerToast.error('No se guardó');
    });
    const close = await screen.findByRole('button', { name: 'common.close' });
    return { onOpenChange, user, close };
}

describe('a toast over an open modal', () => {
    beforeAll(() => {
        // jsdom has no pointer capture; sonner uses it for its swipe gesture.
        HTMLElement.prototype.setPointerCapture ??= () => undefined;
    });

    afterEach(async () => {
        await act(async () => {
            sonnerToast.dismiss();
            await new Promise((resolve) => setTimeout(resolve, 300));
        });
    });

    it.each(SURFACES)('can be closed without closing the %s', async (_name, Surface) => {
        // Arrange
        const { onOpenChange, user, close } = await setup(Surface);

        // Act
        await user.click(close);

        // Assert
        await waitFor(() => expect(screen.queryByText('No se guardó')).toBeNull());
        expect(onOpenChange).not.toHaveBeenCalled();
        expect(screen.getByLabelText('Nombre')).toBeInTheDocument();
    });

    it('does not close a non-modal Sheet on Escape while the focus is on the toast', async () => {
        // Arrange
        const { onOpenChange, user, close } = await setup(sheetSurface(false));
        act(() => close.focus());
        expect(close).toHaveFocus();

        // Act
        await user.keyboard('{Escape}');

        // Assert
        expect(onOpenChange).not.toHaveBeenCalled();
    });

    it.each(DISMISSABLE)('leaves Escape inside the %s closing it', async (_name, Surface) => {
        // Arrange
        const { onOpenChange, user } = await setup(Surface);
        act(() => screen.getByLabelText('Nombre').focus());

        // Act
        await user.keyboard('{Escape}');

        // Assert
        expect(onOpenChange).toHaveBeenCalledWith(false);
        expect(screen.getByText('No se guardó')).toBeInTheDocument();
    });

    it.each(DISMISSABLE)('leaves a press outside the %s closing it', async (_name, Surface) => {
        // Arrange
        const { onOpenChange } = await setup(Surface);
        const user = userEvent.setup({ delay: null, pointerEventsCheck: 0 });

        // Act
        await user.click(screen.getByText('Afuera'));

        // Assert
        expect(onOpenChange).toHaveBeenCalledWith(false);
    });

    it('still runs the outside handler of the screen', async () => {
        // Arrange
        const onInteractOutside = vi.fn((event: Event) => event.preventDefault());
        const { onOpenChange } = await setup(({ onOpenChange: onChange }) => (
            <Dialog
                open
                onOpenChange={onChange}
            >
                <DialogContent onInteractOutside={onInteractOutside}>
                    <DialogTitle>Título</DialogTitle>
                    <DialogDescription>Texto</DialogDescription>
                </DialogContent>
            </Dialog>
        ));
        const user = userEvent.setup({ delay: null, pointerEventsCheck: 0 });

        // Act
        await user.click(screen.getByText('Afuera'));

        // Assert
        expect(onInteractOutside).toHaveBeenCalled();
        expect(onOpenChange).not.toHaveBeenCalled();
    });
});
