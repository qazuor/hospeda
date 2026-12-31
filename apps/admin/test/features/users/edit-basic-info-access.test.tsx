/**
 * HOS-4498: the basic data of a user are edited by whoever holds the permission its API
 * demands (`MANAGE_USERS`), not by whoever changes roles; and when the account is
 * privileged, saving says why in Spanish.
 */
import { PermissionEnum, RoleEnum } from '@repo/schemas';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { act, fireEvent, render, renderHook, screen, waitFor } from '@testing-library/react';
import type { ReactNode } from 'react';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { FormModeEnum, LayoutTypeEnum } from '@/components/entity-form/enums/form-config.enums';
import { EntityFormProvider } from '@/components/entity-form/providers/EntityFormProvider';
import type { EntityConfig } from '@/components/entity-form/types/entity-config.types';
import { EntityEditContent } from '@/components/entity-pages/EntityEditContent';
import { createBasicInfoConsolidatedSection } from '@/features/users/config/sections/basic-info.consolidated';
import { useUserPage } from '@/features/users/hooks/useUserPage';
import { ApiError } from '@/lib/errors';
import { Route } from '@/routes/_authed/clientes/usuarios/$id_.edit';
import { Route as PermissionsRoute } from '@/routes/_authed/clientes/usuarios/$id_.permissions';
import { ROLE_PERMISSIONS } from '../../../../../packages/seed/src/required/rolePermissions.seed';

const { addToast, permissions, guard } = vi.hoisted(() => ({
    addToast: vi.fn(),
    permissions: { value: [] as string[] },
    guard: vi.fn()
}));

vi.unmock('@/hooks/use-translations');
vi.mock('@/components/ui/ToastProvider', () => ({ useToast: () => ({ addToast }) }));
vi.mock('@/hooks/use-user-permissions', () => ({
    useUserPermissions: () => permissions.value,
    useHasPermission: (permission: string) => permissions.value.includes(permission)
}));
vi.mock('@/components/auth/RoutePermissionGuard', () => ({
    RoutePermissionGuard: (props: { permissions: string[]; children: ReactNode }) => {
        guard(props.permissions);
        return null;
    }
}));
vi.mock('@/hooks/use-auth-context', () => ({ useAuthContext: () => ({ isLoading: false }) }));
vi.mock('@/features/users/hooks/useUserHeaderProps', () => ({ useUserHeaderProps: () => ({}) }));
vi.mock('@/features/users/components/UserSiblingPageShell', () => ({
    UserSiblingPageShell: ({ children }: { children: ReactNode }) => <>{children}</>
}));
vi.mock('@/features/users/components/roles/UserRolesCard', () => ({
    UserRolesCard: () => <div data-testid="roles" />
}));
vi.mock('@/features/users/components/roles/UserRoleHistory', () => ({
    UserRoleHistory: () => <div data-testid="role-history" />
}));
vi.mock('@/features/users/components/permissions/PermissionOverridesCard', () => ({
    PermissionOverridesCard: () => <div data-testid="overrides" />
}));
vi.mock('@/features/users/hooks/useUserQuery', () => ({
    useUserQuery: () => ({ data: undefined, isLoading: false, error: null }),
    useUpdateUserMutation: () => ({ mutateAsync: vi.fn(), isPending: false }),
    useDeleteUserMutation: () => ({ mutateAsync: vi.fn(), isPending: false })
}));
vi.mock('@tanstack/react-router', async (importOriginal) => ({
    ...(await importOriginal<typeof import('@tanstack/react-router')>()),
    useNavigate: () => vi.fn(),
    Link: ({ children }: { children: ReactNode }) => <span>{children}</span>
}));

const ADMIN = ROLE_PERMISSIONS[RoleEnum.ADMIN];

describe('who edits the basic data of a user (HOS-4498)', () => {
    beforeEach(() => vi.clearAllMocks());

    it.each([
        { who: 'an ADMIN', held: ADMIN, canEdit: true },
        {
            who: 'somebody who only changes roles',
            held: [PermissionEnum.USER_UPDATE_ROLES],
            canEdit: false
        }
    ])('$who: $canEdit', ({ held, canEdit }) => {
        permissions.value = [...held];

        const { result } = renderHook(() => useUserPage('user-1'));

        expect(result.current.canEdit).toBe(canEdit);
        const { permissions: section } = createBasicInfoConsolidatedSection();
        expect(section?.edit?.some((permission) => held.includes(permission))).toBe(canEdit);
    });

    it('guards the page with the permission of the API', () => {
        vi.spyOn(Route, 'useParams').mockReturnValue({ id: 'user-1' } as never);
        const Page = Route.options.component as () => ReactNode;

        render(<Page />);

        expect(guard).toHaveBeenCalledWith([PermissionEnum.MANAGE_USERS]);
    });
});

describe('the permissions page of a user (HOS-4498)', () => {
    it.each([
        { who: 'an ADMIN', held: ADMIN, overrides: 0 },
        { who: 'whoever may read them', held: [PermissionEnum.PERMISSION_VIEW], overrides: 1 }
    ])('renders the card of direct permissions $overrides times for $who', ({
        held,
        overrides
    }) => {
        permissions.value = [...held];
        vi.spyOn(PermissionsRoute, 'useParams').mockReturnValue({ id: 'user-1' } as never);
        const Page = PermissionsRoute.options.component as () => ReactNode;

        render(<Page />);

        expect(screen.getByTestId('roles')).toBeInTheDocument();
        expect(screen.queryAllByTestId('overrides')).toHaveLength(overrides);
        // The role history asks for the permission its route requires.
        expect(screen.queryAllByTestId('role-history')).toHaveLength(
            held.includes(PermissionEnum.USER_READ_ALL) ? 1 : 0
        );
    });
});

describe('saving a privileged account (HOS-4498)', () => {
    const section = {
        id: 'basic',
        title: 'Basic',
        layout: LayoutTypeEnum.GRID,
        fields: [{ id: 'firstName', type: 'TEXT', label: 'Nombre' }]
    };
    const config = {
        id: 'user',
        entityType: 'user',
        sections: [section],
        viewSections: [],
        editSections: [section],
        routes: { base: '/clientes/usuarios', view: '', edit: '', sections: {}, editSections: {} },
        permissions: { view: [], edit: [], create: [], delete: [] }
    } as unknown as EntityConfig;

    const saveRefusedWith = async (error: Record<string, unknown>) => {
        const onSave = vi.fn().mockRejectedValue(
            new ApiError('FORBIDDEN: raw English text', {
                status: 403,
                body: { success: false, error }
            })
        );
        const { container } = render(
            <QueryClientProvider client={new QueryClient()}>
                <EntityFormProvider
                    config={config}
                    mode={FormModeEnum.EDIT}
                    initialValues={{ firstName: 'Ana' }}
                    userPermissions={[]}
                    onSave={onSave}
                >
                    <EntityEditContent entityType="user" />
                </EntityFormProvider>
            </QueryClientProvider>
        );
        fireEvent.change(screen.getByRole('textbox'), { target: { value: 'Eva' } });
        await act(async () => {
            fireEvent.submit(container.querySelector('form') as HTMLFormElement);
        });
        await waitFor(() => expect(addToast).toHaveBeenCalled());
        return addToast.mock.calls.at(-1)?.[0] as { message: string };
    };

    beforeEach(() => vi.clearAllMocks());

    it.each([
        ['TARGET_REQUIRES_USER_BLOCK_PRIVILEGED', /puede bloquear usuarios/],
        ['SUBJECT_OUTRANKS_ACTOR', /permiso reservado que vos no tenés/]
    ])('says %s in Spanish', async (reason, message) => {
        const toast = await saveRefusedWith({ code: 'FORBIDDEN', message: 'raw', reason });

        expect(toast.message).toMatch(message);
    });

    it('keeps the message about the fields when the refusal has no reason', async () => {
        const toast = await saveRefusedWith({ code: 'FORBIDDEN', message: 'raw' });

        expect(toast.message).toMatch(/alguno de estos campos/);
    });
});
