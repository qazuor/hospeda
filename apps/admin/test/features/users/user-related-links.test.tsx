import { PermissionEnum } from '@repo/schemas';
import {
    createMemoryHistory,
    createRootRoute,
    createRouter,
    RouterProvider
} from '@tanstack/react-router';
import { render, screen } from '@testing-library/react';
import { describe, expect, it, vi } from 'vitest';
import { UserRelatedLinksCard } from '@/features/users/components/UserRelatedLinksCard';

vi.unmock('@tanstack/react-router');

const destinations = [
    ['/catalogo/alojamientos', 'ownerId', PermissionEnum.ACCOMMODATION_VIEW_ALL],
    ['/catalogo/comer-y-salir', 'ownerId', PermissionEnum.VENUE_VIEW_ALL],
    ['/catalogo/experiencias', 'ownerId', PermissionEnum.EXPERIENCE_VIEW_ALL],
    ['/clientes/suscripciones', 'userId', PermissionEnum.BILLING_SUBSCRIPTION_INSPECT],
    ['/clientes/accesos-permanentes', 'userId', PermissionEnum.BILLING_GRANT_COMPLIMENTARY],
    ['/pendientes/consultas', 'guestUserId', PermissionEnum.CONVERSATION_VIEW_ALL],
    ['/plataforma/auditoria', 'actorId', PermissionEnum.AUDIT_LOG_VIEW]
] as const;

function show(userId: string, permissions: readonly PermissionEnum[]) {
    const routeTree = createRootRoute({
        component: () => (
            <UserRelatedLinksCard
                userId={userId}
                permissions={permissions}
            />
        )
    });
    const router = createRouter({
        routeTree,
        history: createMemoryHistory({ initialEntries: ['/'] })
    });
    render(<RouterProvider router={router} />);
}

describe('UserRelatedLinksCard', () => {
    it.each([
        '11111111-1111-4111-8111-111111111111',
        '22222222-2222-4222-8222-222222222222'
    ])('links every permitted list to only %s', async (id) => {
        show(
            id,
            destinations.map(([, , permission]) => permission)
        );
        const links = await screen.findAllByRole('link');
        expect(links.map((link) => link.getAttribute('href'))).toEqual(
            destinations.map(([path, key]) => `${path}?${key}=${id}`)
        );
    });

    it('allows the own conversations link without exposing other destinations', async () => {
        const id = '11111111-1111-4111-8111-111111111111';
        show(id, [PermissionEnum.CONVERSATION_VIEW_OWN]);
        const links = await screen.findAllByRole('link');
        expect(links.map((link) => link.getAttribute('href'))).toEqual([
            `/pendientes/consultas?guestUserId=${id}`
        ]);
    });
});
