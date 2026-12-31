import { fireEvent, screen, waitFor } from '@testing-library/react';
import { beforeEach, expect, it, vi } from 'vitest';
import { Route } from '@/routes/_authed/plataforma/moderacion/terminos/$id';
import { renderWithProviders } from '../../helpers/render-with-providers';

const mocks = vi.hoisted(() => ({ remove: vi.fn(), navigate: vi.fn(), addToast: vi.fn() }));
vi.unmock('@/hooks/use-translations');
vi.mock('@/components/auth/RoutePermissionGuard', () => ({
    RoutePermissionGuard: ({ children }: { children: React.ReactNode }) => children
}));
vi.mock('@/components/auth/PermissionGate', () => ({
    PermissionGate: ({ children }: { children: React.ReactNode }) => children
}));
vi.mock('@/components/ui/ToastProvider', async (original) => ({
    ...(await original<typeof import('@/components/ui/ToastProvider')>()),
    useToast: () => ({ addToast: mocks.addToast })
}));
vi.mock('@/features/content-moderation/hooks/useModerationTermQuery', () => ({
    useModerationTermDetail: () => ({
        data: {
            id: 'term-1',
            term: 'Example',
            category: 'spam',
            kind: 'word',
            severity: 0.5,
            enabled: true,
            createdAt: '2026-12-30T17:07:50Z',
            updatedAt: '2026-12-30T17:07:50Z'
        }
    }),
    useDeleteModerationTerm: () => ({ mutateAsync: mocks.remove, isPending: false })
}));
vi.mock('@tanstack/react-router', async (original) => ({
    ...(await original<typeof import('@tanstack/react-router')>()),
    useNavigate: () => mocks.navigate
}));

beforeEach(() => vi.resetAllMocks());

async function confirmDelete() {
    vi.spyOn(Route, 'useParams').mockReturnValue({ id: 'term-1' });
    const Page = Route.options.component;
    if (!Page) throw new Error('Missing term page');
    renderWithProviders(<Page />);
    fireEvent.click(screen.getByRole('button', { name: /^eliminar/i }));
    const dialog = await screen.findByRole('alertdialog');
    const confirm = [...dialog.querySelectorAll('button')].find((button) =>
        /eliminar/i.test(button.textContent ?? '')
    );
    if (!confirm) throw new Error('Missing confirmation');
    fireEvent.click(confirm);
    await waitFor(() => expect(mocks.remove).toHaveBeenCalledWith('term-1'));
}

it('says a term could not be deleted and stays on the page', async () => {
    mocks.remove.mockRejectedValue(new Error('down'));
    await confirmDelete();
    await waitFor(() =>
        expect(mocks.addToast).toHaveBeenCalledWith(expect.objectContaining({ variant: 'error' }))
    );
    expect(mocks.navigate).not.toHaveBeenCalled();
});

it('goes back to the list after deleting', async () => {
    mocks.remove.mockResolvedValue('term-1');
    await confirmDelete();
    await waitFor(() =>
        expect(mocks.navigate).toHaveBeenCalledWith({ to: '/plataforma/moderacion/terminos' })
    );
});
