import { fireEvent, screen } from '@testing-library/react';
import { afterEach, expect, it, vi } from 'vitest';
import { BanUserDialog } from '@/features/users/components/BanUserDialog';
import { useUserHeaderProps } from '@/features/users/hooks/useUserHeaderProps';
import { useUserQuery } from '@/features/users/hooks/useUserQuery';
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
    return (
        <>
            {badges}
            <BanUserDialog
                userId={id}
                name="María"
                disabled={!data || data.banned === true}
            />
        </>
    );
}

afterEach(() => {
    vi.unstubAllGlobals();
    vi.unstubAllEnvs();
});

it('re-reads the mounted user detail and shows the blocked badge after a successful ban', async () => {
    let banned = false;
    let detailReads = 0;
    vi.stubEnv('VITE_API_URL', 'http://api.test');
    vi.stubGlobal(
        'fetch',
        vi.fn(async (url: string) => {
            if (url.endsWith('/ban')) {
                banned = true;
                return Response.json({
                    success: true,
                    data: { userId: id, banned, banExpires: null, revokedSessionCount: 1 }
                });
            }
            detailReads++;
            return Response.json({
                success: true,
                data: { lifecycleState: 'ACTIVE', banned, banExpires: null }
            });
        })
    );
    renderWithProviders(<Harness />);
    fireEvent.click(await screen.findByRole('button', { name: 'Bloquear cuenta' }));
    fireEvent.change(screen.getByRole('textbox', { name: 'Motivo' }), {
        target: { value: 'Incumplimiento' }
    });
    fireEvent.click(screen.getByRole('button', { name: 'Bloquear' }));
    expect(await screen.findByText('Bloqueado')).toBeInTheDocument();
    expect(await screen.findByText('Cuenta bloqueada. Cerramos 1 sesión.')).toBeInTheDocument();
    expect(detailReads).toBe(2);
});
