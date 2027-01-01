/**
 * The accommodation create page always shows the Owner field (HOS-3651).
 *
 * Everyone who reaches the panel is staff, so the page decides nothing by role: it
 * renders the same fields whatever roles the account carries.
 */

import { PermissionEnum, RoleEnum } from '@repo/schemas';
import { screen } from '@testing-library/react';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { Route } from '@/routes/_authed/catalogo/alojamientos/new';
import { renderWithProviders } from '../helpers/render-with-providers';

const auth = vi.hoisted(() => ({ roles: [] as string[], permissions: [] as string[] }));

vi.mock('@/hooks/use-auth-context', () => ({
    useAuthContext: () => ({
        user: { id: 'staff-1', roles: auth.roles, permissions: auth.permissions },
        isAuthenticated: true,
        isLoading: false
    })
}));

const OWNER_LABEL = 'fields.accommodation.ownerId.label';

function renderCreatePage({ roles }: { readonly roles: readonly RoleEnum[] }) {
    auth.roles = [...roles];
    const Page = Route.options.component;
    if (!Page) throw new Error('The create route has no component');
    renderWithProviders(<Page />);
}

describe('accommodation create page: Owner field (AC-F3-3.5)', () => {
    beforeEach(() => {
        auth.permissions = Object.values(PermissionEnum);
    });

    it.each([
        ['ADMIN', [RoleEnum.ADMIN]],
        ['SUPER_ADMIN', [RoleEnum.SUPER_ADMIN]],
        ['an account whose roles are not loaded', []]
    ] as const)('shows Owner to %s', async (_name, roles) => {
        renderCreatePage({ roles });

        expect(await screen.findByText(OWNER_LABEL)).toBeInTheDocument();
    });
});
