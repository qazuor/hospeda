import { PermissionEnum } from '@repo/schemas';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { CreateSponsorshipDialog } from '@/features/sponsorships/components/CreateSponsorshipDialog';

const { fetchApi, permissions, mutateAsync } = vi.hoisted(() => ({
    fetchApi: vi.fn(),
    permissions: vi.fn(),
    mutateAsync: vi.fn()
}));
vi.mock('@/lib/api/client', () => ({ fetchApi }));
vi.mock('@/hooks/use-user-permissions', () => ({ useUserPermissions: permissions }));
vi.mock('@/hooks/use-auth-context', () => ({ useAuthContext: () => ({ isLoading: false }) }));
vi.mock('@/hooks/use-translations', () => ({
    useTranslations: () => ({
        t: (key: string) =>
            key.endsWith('.userReadDenied')
                ? 'No tenés permiso para ver usuarios. Pedile a un superadministrador que cree el sponsoreo.'
                : key
    })
}));
vi.mock('@/components/ui/ToastProvider', () => ({ useToast: () => ({ addToast: vi.fn() }) }));
vi.mock('@/hooks/use-unsaved-changes', () => ({ useUnsavedChanges: () => ({ isBlocked: false }) }));
vi.mock('@/features/sponsorships/hooks/useSponsorshipQueries', () => ({
    useCreateSponsorshipMutation: () => ({ mutateAsync, isPending: false })
}));

function show() {
    const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
    const dialog = () => (
        <QueryClientProvider client={client}>
            <CreateSponsorshipDialog
                open
                onOpenChange={vi.fn()}
            />
        </QueryClientProvider>
    );
    const result = render(dialog());
    return () => result.rerender(dialog());
}

const people = Array.from({ length: 150 }, (_, index) => ({
    id: String(index + 1),
    label: `Persona ${index + 1}`,
    slug: `persona-${index + 1}`
}));

describe('sponsorship owner lookup', () => {
    beforeEach(() => {
        vi.clearAllMocks();
        permissions.mockReturnValue([PermissionEnum.USER_READ_ALL]);
        fetchApi.mockImplementation(
            async ({ path, schema }: { path: string; schema?: unknown }) => {
                const { pathname, searchParams } = new URL(path, 'https://example.test');
                if (pathname.endsWith('/users/options')) {
                    const q = searchParams.get('q') ?? '';
                    const items = people.filter(({ label }) => label.includes(q)).slice(0, 20);
                    return { data: { data: { items } } };
                }
                if (pathname === '/api/v1/admin/posts/options')
                    return { data: { items: [{ id: 'post-1', label: 'Nota de prueba' }] } };
                const data = {
                    items: [{ id: '1', name: 'Nivel uno', targetType: 'post' }],
                    pagination: { total: 150, pageSize: 100 }
                };
                return { data: schema ? data : { data } };
            }
        );
    });

    it('finds user 140 by sending a server query and clears that selection on revocation', async () => {
        const refresh = show();
        fireEvent.click(screen.getByRole('combobox', { name: /Patrocinador/ }));
        fireEvent.change(await screen.findByPlaceholderText(/buscar|search/i), {
            target: { value: 'sona 140' }
        });
        fireEvent.click(await screen.findByText('Persona 140'));
        expect(screen.getByRole('combobox', { name: /Patrocinador/ })).toHaveTextContent(
            'Persona 140'
        );
        expect(fetchApi.mock.calls.some(([input]) => input.path.includes('q=sona%20140'))).toBe(
            true
        );
        fireEvent.keyDown(screen.getByRole('combobox', { name: /Nivel/ }), { key: 'Enter' });
        fireEvent.click(await screen.findByRole('option', { name: 'Nivel uno' }));
        fireEvent.click(screen.getByRole('combobox', { name: /post|nota/i }));
        fireEvent.click(await screen.findByText('Nota de prueba'));
        fireEvent.change(screen.getByLabelText('Inicio*'), { target: { value: '2026-12-31' } });

        permissions.mockReturnValue([]);
        refresh();
        expect(screen.getByText(/No tenés permiso para ver usuarios/)).toBeInTheDocument();
        expect(screen.queryByText('Persona 140')).not.toBeInTheDocument();
        expect(screen.getByRole('button', { name: 'Crear patrocinio' })).toBeDisabled();

        permissions.mockReturnValue([PermissionEnum.USER_READ_ALL]);
        refresh();
        expect(screen.getByRole('combobox', { name: /Patrocinador/ })).not.toHaveTextContent(
            'Persona 140'
        );
        fireEvent.click(screen.getByRole('button', { name: 'Crear patrocinio' }));
        expect(screen.getAllByText('El patrocinador es obligatorio').length).toBeGreaterThan(0);
        expect(mutateAsync).not.toHaveBeenCalled();
    });

    it('does not request any users with USER_READ_ALL revoked', async () => {
        permissions.mockReturnValue([]);
        show();
        await waitFor(() =>
            expect(fetchApi).toHaveBeenCalledWith(
                expect.objectContaining({
                    path: expect.stringContaining('/sponsorship-levels')
                })
            )
        );
        expect(screen.getByText(/No tenés permiso para ver usuarios/)).toBeInTheDocument();
        expect(screen.getByRole('button', { name: 'Crear patrocinio' })).toBeDisabled();
        expect(
            fetchApi.mock.calls.filter(([input]) => /\/users(?:[/?]|$)/.test(input.path))
        ).toEqual([]);
        expect(
            await screen.findByText('admin-pages.createSponsorship.levelsTruncated')
        ).toBeInTheDocument();
    });
});
