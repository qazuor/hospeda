/** The shared restore action of the lists (HOS-3818, AC-F7b-9.1 to AC-F7b-9.3). */
import { PermissionEnum } from '@repo/schemas';
import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { DeleteRowButton } from '@/components/entity-list/DeleteRowButton';
import { RestoreRowButton } from '@/components/entity-list/RestoreRowButton';
import { ApiError } from '@/lib/errors';

const { addToast, mutateAsync, permissions } = vi.hoisted(() => ({
    addToast: vi.fn(),
    mutateAsync: vi.fn(),
    permissions: { value: [] as string[] }
}));

// The global setup mocks this hook to echo keys; the texts are asserted in Spanish.
vi.unmock('@/hooks/use-translations');
vi.mock('@/components/ui/ToastProvider', () => ({ useToast: () => ({ addToast }) }));
vi.mock('@/hooks/use-user-permissions', () => ({ useUserPermissions: () => permissions.value }));

const useRestoreMutation = () => ({ mutateAsync, isPending: false });

const mount = (entityGender?: 'm' | 'f') =>
    render(
        <RestoreRowButton
            entityId="loc-1"
            entityName="Club Regatas"
            entityLabel="Ubicación"
            permission={PermissionEnum.EVENT_LOCATION_RESTORE}
            useRestoreMutation={useRestoreMutation}
            entityGender={entityGender}
        />
    );

const openDialog = () =>
    fireEvent.click(screen.getByRole('button', { name: 'Restaurar Club Regatas' }));
const confirm = () => fireEvent.click(screen.getByRole('button', { name: 'Sí, restaurar' }));

describe('RestoreRowButton', () => {
    beforeEach(() => {
        vi.clearAllMocks();
        mutateAsync.mockResolvedValue(undefined);
        permissions.value = [PermissionEnum.EVENT_LOCATION_RESTORE];
    });

    it('is hidden from whoever cannot restore, even if they can delete', () => {
        permissions.value = [PermissionEnum.EVENT_LOCATION_DELETE];
        mount();
        expect(screen.queryByRole('button')).toBeNull();
    });

    it('restores nothing until it is confirmed', () => {
        mount();
        openDialog();
        expect(screen.getByRole('alertdialog')).toHaveTextContent('Club Regatas');
        expect(mutateAsync).not.toHaveBeenCalled();

        fireEvent.click(screen.getByRole('button', { name: 'Cancelar' }));
        expect(mutateAsync).not.toHaveBeenCalled();
        expect(screen.queryByRole('alertdialog')).toBeNull();
    });

    it.each([
        ['m', 'Está activo de nuevo'],
        ['f', 'Está activa de nuevo']
    ] as const)('says it is active again (%s)', async (gender, message) => {
        mount(gender);
        openDialog();
        confirm();
        await waitFor(() =>
            expect(addToast).toHaveBeenCalledWith(
                expect.objectContaining({ message, variant: 'success' })
            )
        );
        expect(mutateAsync).toHaveBeenCalledExactlyOnceWith('loc-1');
    });

    it('does not repeat the title when nothing says why it failed', async () => {
        mutateAsync.mockRejectedValue(new Error('Permission denied'));
        mount();
        openDialog();
        confirm();
        await waitFor(() => expect(addToast).toHaveBeenCalledTimes(1));
        expect(addToast).toHaveBeenCalledWith({
            title: 'Error al restaurar Ubicación',
            message: 'Algo salió mal. Intentá de nuevo en un momento.',
            variant: 'error'
        });
    });
});

describe('a refusal about a privileged account (HOS-4498)', () => {
    const refusal = (reason: string) =>
        new ApiError('FORBIDDEN: raw English text', {
            status: 403,
            body: { success: false, error: { code: 'FORBIDDEN', message: 'raw', reason } }
        });

    beforeEach(() => {
        vi.clearAllMocks();
        permissions.value = [PermissionEnum.EVENT_LOCATION_RESTORE, PermissionEnum.USER_DELETE];
    });

    it.each([
        ['TARGET_REQUIRES_USER_BLOCK_PRIVILEGED', /puede bloquear usuarios/],
        ['SUBJECT_OUTRANKS_ACTOR', /permiso reservado que vos no tenés/]
    ])('says %s in Spanish on restore and on delete', async (reason, message) => {
        mutateAsync.mockRejectedValue(refusal(reason));
        mount();
        openDialog();
        confirm();
        await waitFor(() => expect(addToast).toHaveBeenCalledTimes(1));

        render(
            <DeleteRowButton
                entityId="user-1"
                entityName="Ana"
                entityLabel="Usuario"
                permission={PermissionEnum.USER_DELETE}
                useDeleteMutation={useRestoreMutation}
            />
        );
        fireEvent.click(screen.getByRole('button', { name: 'Eliminar Ana' }));
        const buttons = screen.getAllByRole('button', { name: /eliminar/i });
        fireEvent.click(buttons[buttons.length - 1] as HTMLElement);
        await waitFor(() => expect(addToast).toHaveBeenCalledTimes(2));

        for (const [toast] of addToast.mock.calls) {
            expect(toast).toMatchObject({
                variant: 'error',
                message: expect.stringMatching(message)
            });
        }
    });
});
