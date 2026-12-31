import { cleanup, fireEvent, screen, waitFor } from '@testing-library/react';
import { beforeEach, expect, it, vi } from 'vitest';
import { BanUserDialog } from '@/features/users/components/BanUserDialog';
import { ApiError } from '@/lib/errors';
import { renderWithProviders } from '../../helpers/render-with-providers';

const mocks = vi.hoisted(() => ({ allowed: true, actorId: 'actor', request: vi.fn() }));
vi.unmock('@/hooks/use-translations');
vi.mock('@/hooks/use-auth-context', () => ({
    useAuthContext: () => ({ user: { id: mocks.actorId } })
}));
vi.mock('@/hooks/use-user-permissions', () => ({ useHasPermission: () => mocks.allowed }));
vi.mock('@/lib/api/client', () => ({ fetchApi: mocks.request }));

beforeEach(() => {
    mocks.allowed = true;
    mocks.actorId = 'actor';
    mocks.request.mockReset();
});

function mount() {
    renderWithProviders(
        <BanUserDialog
            userId="target"
            name="María"
            disabled={false}
        />
    );
}

function open() {
    mount();
    fireEvent.click(screen.getByRole('button', { name: 'Bloquear cuenta' }));
    return screen.getByRole('textbox', { name: 'Motivo' });
}

it('requires a reason and confirms the named person and session closure', async () => {
    const reason = open();
    expect(screen.getByRole('heading', { name: '¿Bloquear a María?' })).toBeInTheDocument();
    expect(screen.getByText(/se cierran sus sesiones/)).toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: 'Bloquear' }));
    expect(screen.getByRole('alert')).toHaveTextContent('Escribí un motivo');
    expect(mocks.request).not.toHaveBeenCalled();
    mocks.request.mockResolvedValue({ data: { revokedSessionCount: 2 } });
    fireEvent.change(reason, { target: { value: ' Incumplimiento ' } });
    fireEvent.click(screen.getByRole('button', { name: 'Bloquear' }));
    expect(await screen.findByText('Cuenta bloqueada. Cerramos 2 sesiones.')).toBeInTheDocument();
    expect(mocks.request).toHaveBeenCalledWith(
        expect.objectContaining({ method: 'POST', body: { reason: 'Incumplimiento' } })
    );
});

it.each([
    [422, 'CANNOT_BAN_SELF', 'No podés bloquear tu propia cuenta'],
    [
        403,
        'TARGET_REQUIRES_USER_BLOCK_PRIVILEGED',
        'Esta persona puede bloquear cuentas: hace falta un permiso mayor'
    ],
    [403, 'PERMISSION_DENIED', 'No pudimos bloquear la cuenta. Probá de nuevo.']
] as const)('keeps the reason when the API returns %s %s', async (status, code, message) => {
    const reason = open();
    mocks.request.mockRejectedValue(
        new ApiError('Rejected', {
            status,
            body: { success: false, error: { code: 'FORBIDDEN', reason: code } }
        })
    );
    fireEvent.change(reason, { target: { value: 'Motivo original' } });
    fireEvent.click(screen.getByRole('button', { name: 'Bloquear' }));
    expect(await screen.findByRole('alert')).toHaveTextContent(message);
    expect(reason).toHaveValue('Motivo original');
});

it('asks before losing what was typed, and closes at once when nothing was', async () => {
    const reason = open();
    fireEvent.change(reason, { target: { value: 'Motivo original' } });
    fireEvent.keyDown(reason, { key: 'Escape' });
    expect(await screen.findByRole('alertdialog')).toBeInTheDocument();
    expect(reason).toHaveValue('Motivo original');
    cleanup();
    fireEvent.keyDown(open(), { key: 'Escape' });
    await waitFor(() => expect(screen.queryByRole('dialog')).not.toBeInTheDocument());
});

it.each(['no permission', 'own account'])('hides the action for %s', (scenario) => {
    if (scenario === 'no permission') mocks.allowed = false;
    else mocks.actorId = 'target';
    mount();
    expect(screen.queryByRole('button', { name: 'Bloquear cuenta' })).not.toBeInTheDocument();
});
