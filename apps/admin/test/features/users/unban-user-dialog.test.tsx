import { fireEvent, screen, waitFor } from '@testing-library/react';
import { afterEach, expect, it, vi } from 'vitest';
import { BanUserDialog } from '@/features/users/components/BanUserDialog';
import { UnbanUserDialog } from '@/features/users/components/UnbanUserDialog';
import { useUserHeaderProps } from '@/features/users/hooks/useUserHeaderProps';
import { useUserQuery } from '@/features/users/hooks/useUserQuery';
import { isUserBanned } from '@/features/users/utils/ban-expiry';
import { renderWithProviders } from '../../helpers/render-with-providers';

vi.unmock('@/hooks/use-translations');
vi.mock('@/hooks/use-auth-context', () => ({
    useAuthContext: () => ({ user: { id: 'operator' } })
}));
vi.mock('@/hooks/use-user-permissions', () => ({ useHasPermission: () => true }));
vi.mock('@/features/users/hooks/useUserRoles', () => ({ useUserRoles: () => ({}) }));

const id = '11111111-1111-4111-8111-111111111111';

function Harness() {
    const { data } = useUserQuery(id);
    const { badges } = useUserHeaderProps({ entity: data, userId: id });
    const blocked = data && isUserBanned({ entity: data });
    return (
        <>
            {badges}
            <BanUserDialog
                userId={id}
                name="María"
                disabled={!data || Boolean(blocked)}
            />
            {blocked && (
                <UnbanUserDialog
                    userId={id}
                    name="María"
                    reason={data.banReason}
                    expiresAt={data.banExpires}
                />
            )}
        </>
    );
}

afterEach(() => {
    vi.unstubAllGlobals();
    vi.unstubAllEnvs();
});

it('confirms without a body, refreshes the detail and restores the ban action', async () => {
    let banned = true;
    let detailReads = 0;
    vi.stubEnv('VITE_API_URL', 'http://api.test');
    const fetchMock = vi.fn(async (url: string, _init?: RequestInit) => {
        if (url.endsWith('/unban')) {
            banned = false;
            return Response.json({
                success: true,
                data: { userId: id, banned, banExpires: null, revokedSessionCount: 0 }
            });
        }
        detailReads++;
        return Response.json({
            success: true,
            data: {
                lifecycleState: 'ACTIVE',
                banned,
                banReason: banned ? 'Incumplimiento' : null,
                banExpires: banned ? '2099-12-31T12:00:00Z' : null
            }
        });
    });
    vi.stubGlobal('fetch', fetchMock);
    renderWithProviders(<Harness />);
    expect(await screen.findByText(/Bloqueado hasta el/)).toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: 'Desbloquear' }));
    expect(screen.getByText(/Sesiones cerradas no se recuperan/i)).toBeInTheDocument();
    expect(screen.getByText(/Incumplimiento/)).toBeInTheDocument();
    expect(screen.getByText(/Vencimiento del bloqueo/)).toBeInTheDocument();
    expect(fetchMock).toHaveBeenCalledTimes(1);
    fireEvent.click(screen.getByRole('button', { name: 'Confirmar desbloqueo' }));
    expect(await screen.findByRole('button', { name: 'Bloquear cuenta' })).toBeInTheDocument();
    await waitFor(() => expect(screen.queryByText(/Bloqueado hasta el/)).toBeNull());
    expect(detailReads).toBe(2);
    const request = fetchMock.mock.calls.find(([url]) => url.endsWith(`/users/${id}/unban`));
    expect(request?.[1]?.method).toBe('POST');
    expect(request?.[1]?.body).toBeUndefined();
});
