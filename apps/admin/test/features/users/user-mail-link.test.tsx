import { PermissionEnum } from '@repo/schemas';
import {
    createMemoryHistory,
    createRootRoute,
    createRouter,
    RouterProvider
} from '@tanstack/react-router';
import { render, screen } from '@testing-library/react';
import { expect, it, vi } from 'vitest';
import { UserRelatedLinksCard } from '@/features/users/components/UserRelatedLinksCard';

vi.unmock('@tanstack/react-router');
vi.unmock('@/hooks/use-translations');

const email = 'ana+reservas@example.test';

function mount(allowed: boolean, recipient: string | null = email) {
    const routeTree = createRootRoute({
        component: () => (
            <UserRelatedLinksCard
                userId="test-user"
                email={recipient}
                permissions={
                    allowed ? [PermissionEnum.DIRECT_EMAIL_VIEW] : [PermissionEnum.AUDIT_LOG_VIEW]
                }
            />
        )
    });
    render(<RouterProvider router={createRouter({ routeTree, history: createMemoryHistory() })} />);
}

it('links to the exact email, preserving a plus tag', async () => {
    mount(true);
    const link = await screen.findByRole('link', { name: 'Ver correos' });
    expect(link.getAttribute('href')).toBe(
        '/comunicacion/correo-saliente?recipient=ana%2Breservas%40example.test'
    );
});

it('hides the link without mail view permission', async () => {
    mount(false);
    await screen.findByRole('link');
    expect(screen.queryByRole('link', { name: 'Ver correos' })).not.toBeInTheDocument();
});
