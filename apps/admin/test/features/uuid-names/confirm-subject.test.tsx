/**
 * @file confirm-subject.test.tsx
 * @description The shared confirmation dialog declares who it acts on (HOS-4602).
 */
import { render, screen } from '@testing-library/react';
import { describe, expect, it, vi } from 'vitest';
import { type ConfirmSubject, DeleteConfirmDialog } from '@/components/shared/DeleteConfirmDialog';

vi.unmock('@/hooks/use-translations');

const ID = '66666666-6666-4666-8666-666666666666';

function renderDialog(subject: ConfirmSubject) {
    render(
        <DeleteConfirmDialog
            subject={subject}
            open
            onOpenChange={vi.fn()}
            title="Borrar"
            description="No se puede deshacer."
            cancelLabel="Cancelar"
            confirmLabel="Confirmar"
            onConfirm={vi.fn()}
        />
    );
    return screen.getByTestId('delete-confirm-dialog');
}

const ref = { type: 'user', id: ID, context: [] as never[] } as const;

describe('DeleteConfirmDialog subject', () => {
    it.each([
        [{ name: 'Cabaña Pepe' }, 'Cabaña Pepe'],
        [{ ...ref, status: 'ok', name: 'Ana' }, 'Ana'],
        [{ ...ref, status: 'ok', name: null }, 'Persona sin nombre'],
        [{ ...ref, status: 'deleted', name: null }, 'Cuenta borrada'],
        [{ ...ref, status: 'forbidden', name: null }, 'sin permiso']
    ] as const)('says who %o is, without an id', (subject, shown) => {
        const dialog = renderDialog(subject as ConfirmSubject);
        expect(dialog).toHaveTextContent(shown);
        expect(dialog).not.toHaveTextContent(ID);
    });

    it.each([
        'none' as const,
        { name: 'Cabaña Pepe', shownInDescription: true }
    ])('adds no line for %o', (subject) => {
        renderDialog(subject);
        expect(screen.queryByTestId('confirm-subject')).not.toBeInTheDocument();
    });
});
