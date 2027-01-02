/**
 * UserRolesCard — component tests (HOS-296 AC-10).
 *
 * What is worth pinning here is the part the retired single-`SELECT` could
 * never do:
 *
 *  - It renders the FULL role set, not one value, and shows each hat's
 *    provenance — when it was granted and by whom (§6.5 / §8, the R-1
 *    mitigation). An automatic grant must read differently from an operator's.
 *  - Granting is ADDITIVE: the POST body carries only the new role, so nothing
 *    in this component can express "replace the user's role".
 *  - The last hat cannot be revoked (AC-5) — the control is disabled rather
 *    than letting the operator discover the rule through a failed request.
 *  - Already-held roles are not offered again, and `SYSTEM`/`GUEST` are never
 *    offered at all.
 *
 * Network is mocked at `@/lib/api/client`. Radix's `Select` is stubbed with a
 * plain `<select>`: its pointer-event machinery does not work under jsdom and
 * this test only needs the chosen value to reach the POST body.
 */

import {
    LAST_ROLE_REVOKE_REASON,
    LAST_SUPER_ADMIN_REVOKE_REASON,
    PermissionEnum,
    type UserRoleGrantsResponse
} from '@repo/schemas';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import type * as React from 'react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { fetchApi } from '@/lib/api/client';
import { ApiError } from '@/lib/errors';
import { UserRolesCard } from '../UserRolesCard';

// ---------------------------------------------------------------------------
// Mocks
// ---------------------------------------------------------------------------

vi.mock('@/lib/api/client', () => ({ fetchApi: vi.fn() }));

const permissionMock = vi.fn<() => PermissionEnum[]>(() => [PermissionEnum.USER_UPDATE_ROLES]);
vi.mock('@/hooks/use-user-permissions', () => ({ useUserPermissions: () => permissionMock() }));

const mockAddToast = vi.fn();
vi.mock('@/components/ui/ToastProvider', () => ({
    useToast: () => ({ addToast: mockAddToast })
}));

vi.mock('../SuperAdminRoleDialog', () => ({
    SuperAdminRoleTrigger: ({
        disabled,
        onClick,
        label
    }: {
        readonly disabled: boolean;
        readonly onClick: () => void;
        readonly label: string;
    }) => (
        <button
            type="button"
            disabled={disabled}
            onClick={onClick}
            aria-label={label}
        />
    ),
    SuperAdminRoleDialog: ({
        open,
        change,
        onConfirm
    }: {
        readonly open: boolean;
        readonly change: 'ASSIGN' | 'REMOVE';
        readonly onConfirm: (params: { readonly reason: string }) => void | Promise<void>;
    }) =>
        open ? (
            <section
                data-testid="super-admin-role-dialog"
                data-change={change}
            >
                <textarea data-testid="super-admin-role-reason" />
                <button
                    type="button"
                    onClick={() => onConfirm({ reason: 'approved for pricing' })}
                >
                    Confirm SUPER_ADMIN
                </button>
            </section>
        ) : null
}));

vi.mock('@/components/ui/select', () => ({
    Select: ({
        value,
        onValueChange,
        disabled,
        children
    }: {
        readonly value: string;
        readonly onValueChange: (value: string) => void;
        readonly disabled?: boolean;
        readonly children: React.ReactNode;
    }) => (
        <select
            data-testid="role-select-stub"
            value={value}
            disabled={disabled}
            onChange={(event) => onValueChange(event.target.value)}
        >
            <option value="">-- select --</option>
            {children}
        </select>
    ),
    SelectTrigger: ({ children }: { readonly children: React.ReactNode }) => <>{children}</>,
    SelectValue: () => null,
    SelectContent: ({ children }: { readonly children: React.ReactNode }) => <>{children}</>,
    SelectItem: ({
        value,
        children
    }: {
        readonly value: string;
        readonly children: React.ReactNode;
    }) => <option value={value}>{children}</option>
}));

// The confirmation dialog is Radix and does not open under jsdom without
// pointer events; render the trigger and the action inline so the revoke path
// is reachable. The dialog's own behaviour is Radix's concern, not ours.
vi.mock('@/components/ui/alert-dialog', () => ({
    AlertDialog: ({ children }: { readonly children: React.ReactNode }) => <div>{children}</div>,
    AlertDialogTrigger: ({ children }: { readonly children: React.ReactNode }) => <>{children}</>,
    AlertDialogContent: ({ children }: { readonly children: React.ReactNode }) => (
        <div>{children}</div>
    ),
    AlertDialogHeader: ({ children }: { readonly children: React.ReactNode }) => <>{children}</>,
    AlertDialogFooter: ({ children }: { readonly children: React.ReactNode }) => <>{children}</>,
    AlertDialogTitle: ({ children }: { readonly children: React.ReactNode }) => <>{children}</>,
    AlertDialogDescription: ({ children }: { readonly children: React.ReactNode }) => (
        <>{children}</>
    ),
    AlertDialogCancel: ({ children }: { readonly children: React.ReactNode }) => (
        <button type="button">{children}</button>
    ),
    AlertDialogAction: ({
        children,
        onClick
    }: {
        readonly children: React.ReactNode;
        readonly onClick?: () => void;
    }) => (
        <button
            type="button"
            data-testid="confirm-revoke"
            onClick={onClick}
        >
            {children}
        </button>
    )
}));

const mockedFetchApi = vi.mocked(fetchApi);

// ---------------------------------------------------------------------------
// Fixtures
// ---------------------------------------------------------------------------

const USER_ID = '22222222-2222-4222-8222-222222222222';
const ADMIN_ID = '11111111-1111-4111-8111-111111111111';

const TWO_HATS: UserRoleGrantsResponse = {
    userId: USER_ID,
    roles: [
        {
            role: 'USER',
            grantedAt: new Date('2026-01-05T10:00:00.000Z'),
            grantedBy: null,
            grantedByName: null,
            grantReason: 'signup'
        },
        {
            role: 'HOST',
            grantedAt: new Date('2026-03-01T12:00:00.000Z'),
            grantedBy: ADMIN_ID,
            grantedByName: 'Ada Admin',
            grantReason: 'accommodation_activated'
        }
    ]
} as UserRoleGrantsResponse;

const ONE_HAT: UserRoleGrantsResponse = {
    userId: USER_ID,
    roles: [TWO_HATS.roles[0]]
} as UserRoleGrantsResponse;

const renderCard = () => {
    const queryClient = new QueryClient({
        defaultOptions: { queries: { retry: false }, mutations: { retry: false } }
    });
    return render(
        <QueryClientProvider client={queryClient}>
            <UserRolesCard
                userName="Ana Pérez"
                userId={USER_ID}
            />
        </QueryClientProvider>
    );
};

/** Stubs the GET, leaving mutations to be configured per test. */
const stubRoles = (payload: UserRoleGrantsResponse): void => {
    mockedFetchApi.mockImplementation(async (args: unknown) => {
        const { method } = (args ?? {}) as { method?: string };
        if (!method || method === 'GET') {
            return { data: { success: true, data: payload } } as never;
        }
        return {
            data: {
                success: true,
                data: { userId: USER_ID, role: 'SPONSOR', roles: ['USER', 'HOST', 'SPONSOR'] }
            }
        } as never;
    });
};

afterEach(() => {
    vi.clearAllMocks();
});

// ---------------------------------------------------------------------------
// Tests
// ---------------------------------------------------------------------------

describe('UserRolesCard (HOS-296)', () => {
    it('REGRESSION: reads through /role-grants, not the write path /roles', async () => {
        // Route middlewares are registered per PATH and are method-agnostic, so
        // sharing `/roles` with the POST made the read demand
        // `USER_UPDATE_ROLES` too — which `CLIENT_MANAGER` does not hold.
        stubRoles(TWO_HATS);
        renderCard();

        await waitFor(() => {
            expect(screen.getByText('admin-pages.access.roles.catalog.USER.name')).toBeTruthy();
        });

        const get = mockedFetchApi.mock.calls
            .map(([args]) => args as { method?: string; path: string })
            .find((args) => !args.method || args.method === 'GET');

        expect(get?.path).toBe(`/api/v1/admin/users/${USER_ID}/role-grants`);
    });

    it('renders EVERY held role, not a single value', async () => {
        stubRoles(TWO_HATS);
        renderCard();

        await waitFor(() => {
            expect(screen.getByText('admin-pages.access.roles.catalog.USER.name')).toBeTruthy();
        });
        expect(screen.getByText('admin-pages.access.roles.catalog.HOST.name')).toBeTruthy();
    });

    it('shows the provenance of each hat, distinguishing automatic from operator grants', async () => {
        stubRoles(TWO_HATS);
        const { container } = renderCard();

        await waitFor(() => {
            expect(screen.getByText('admin-pages.access.roles.catalog.HOST.name')).toBeTruthy();
        });

        // The operator-granted hat names the granter…
        expect(container.textContent).toContain('Ada Admin');
        // …and the automatic one falls back to the "system" label instead of a
        // bare UUID or an empty string.
        expect(container.textContent).toContain('admin-pages.access.users.roles.grantedBySystem');
        // The reason is what explains an accumulated set after the fact (R-1).
        expect(container.textContent).toContain('accommodation_activated');
        expect(container.textContent).toContain('signup');
    });

    it('never offers a role the user already holds, nor SYSTEM/GUEST', async () => {
        stubRoles(TWO_HATS);
        renderCard();

        const select = (await screen.findByTestId('role-select-stub')) as HTMLSelectElement;
        const offered = Array.from(select.options)
            .map((option) => option.value)
            .filter(Boolean);

        expect(offered).not.toContain('USER');
        expect(offered).not.toContain('HOST');
        expect(offered).not.toContain('SYSTEM');
        expect(offered).not.toContain('GUEST');
        expect(offered).toContain('SPONSOR');
        expect(offered).toContain('VENUE_OWNER');
        expect(offered).toContain('EXPERIENCE_OWNER');
    });

    it('grants ADDITIVELY — the POST body carries only the new role', async () => {
        stubRoles(TWO_HATS);
        renderCard();

        const select = (await screen.findByTestId('role-select-stub')) as HTMLSelectElement;
        fireEvent.change(select, { target: { value: 'SPONSOR' } });
        fireEvent.click(screen.getByText('admin-pages.access.users.roles.grantRole'));

        await waitFor(() => {
            expect(
                mockedFetchApi.mock.calls.some(
                    ([args]) => (args as { method?: string }).method === 'POST'
                )
            ).toBe(true);
        });

        const post = mockedFetchApi.mock.calls
            .map(([args]) => args as { method?: string; path: string; body?: unknown })
            .find((args) => args.method === 'POST');

        expect(post?.path).toBe(`/api/v1/admin/users/${USER_ID}/roles`);
        // No "roles: [...]" replacement payload, and no other hat mentioned.
        expect(post?.body).toEqual({ role: 'SPONSOR' });
    });

    it('requires the SUPER_ADMIN confirmation and sends its mandatory reason', async () => {
        stubRoles(TWO_HATS);
        renderCard();
        fireEvent.change(await screen.findByTestId('role-select-stub'), {
            target: { value: 'SUPER_ADMIN' }
        });
        fireEvent.change(
            screen.getByLabelText('admin-pages.access.users.roles.reasonPlaceholder'),
            {
                target: { value: 'ignored row reason' }
            }
        );
        fireEvent.click(screen.getByText('admin-pages.access.users.roles.grantRole'));

        expect(screen.getByTestId('super-admin-role-dialog').getAttribute('data-change')).toBe(
            'ASSIGN'
        );
        expect(
            mockedFetchApi.mock.calls.some(
                ([args]) => (args as { method?: string }).method === 'POST'
            )
        ).toBe(false);
        fireEvent.click(screen.getByText('Confirm SUPER_ADMIN'));
        await waitFor(() => {
            const post = mockedFetchApi.mock.calls
                .map(([args]) => args as { method?: string; body?: unknown })
                .find((args) => args.method === 'POST');
            expect(post?.body).toEqual({ role: 'SUPER_ADMIN', reason: 'approved for pricing' });
        });
    });

    it('keeps HOST grants direct without opening the SUPER_ADMIN dialog', async () => {
        stubRoles(ONE_HAT);
        renderCard();
        fireEvent.change(await screen.findByTestId('role-select-stub'), {
            target: { value: 'HOST' }
        });
        fireEvent.click(screen.getByText('admin-pages.access.users.roles.grantRole'));
        await waitFor(() => {
            const post = mockedFetchApi.mock.calls
                .map(([args]) => args as { method?: string; body?: unknown })
                .find((args) => args.method === 'POST');
            expect(post?.body).toEqual({ role: 'HOST' });
        });
        expect(screen.queryByTestId('super-admin-role-dialog')).toBeNull();
    });

    it('opens the SUPER_ADMIN removal dialog while other roles keep the usual revoke dialog', async () => {
        const superAdminRoles = {
            ...TWO_HATS,
            roles: [...TWO_HATS.roles, { ...TWO_HATS.roles[0], role: 'SUPER_ADMIN' }]
        } as UserRoleGrantsResponse;
        stubRoles(superAdminRoles);
        renderCard();
        await waitFor(() =>
            expect(
                screen.getAllByLabelText('admin-pages.access.users.roles.revokeRole')
            ).toHaveLength(3)
        );
        fireEvent.click(
            screen.getAllByLabelText('admin-pages.access.users.roles.revokeRole')[2] as HTMLElement
        );
        expect(screen.getByTestId('super-admin-role-dialog').getAttribute('data-change')).toBe(
            'REMOVE'
        );
        expect(screen.getAllByTestId('confirm-revoke')).toHaveLength(2);
    });

    it('names the person and the role in the revoke confirmation', async () => {
        stubRoles(TWO_HATS);
        const { container } = renderCard();
        await waitFor(() => expect(screen.getAllByTestId('confirm-revoke').length).toBe(2));
        expect(container.textContent).toMatch(/Ana Pérez · /);
    });

    it('sends the operator reason to the audit trail when one is typed', async () => {
        stubRoles(TWO_HATS);
        renderCard();

        const select = (await screen.findByTestId('role-select-stub')) as HTMLSelectElement;
        fireEvent.change(select, { target: { value: 'SPONSOR' } });
        fireEvent.change(
            screen.getByLabelText('admin-pages.access.users.roles.reasonPlaceholder'),
            { target: { value: 'sponsors the summer campaign' } }
        );
        fireEvent.click(screen.getByText('admin-pages.access.users.roles.grantRole'));

        await waitFor(() => {
            const post = mockedFetchApi.mock.calls
                .map(([args]) => args as { method?: string; body?: unknown })
                .find((args) => args.method === 'POST');
            expect(post?.body).toEqual({
                role: 'SPONSOR',
                reason: 'sponsors the summer campaign'
            });
        });
    });

    it('revokes through DELETE on the role-scoped path', async () => {
        stubRoles(TWO_HATS);
        renderCard();

        await waitFor(() => {
            expect(screen.getAllByTestId('confirm-revoke').length).toBe(2);
        });

        // Second row is HOST (roles come back oldest-grant-first).
        fireEvent.click(screen.getAllByTestId('confirm-revoke')[1] as HTMLElement);

        await waitFor(() => {
            const del = mockedFetchApi.mock.calls
                .map(([args]) => args as { method?: string; path: string })
                .find((args) => args.method === 'DELETE');
            expect(del?.path).toBe(`/api/v1/admin/users/${USER_ID}/roles/HOST`);
        });
    });

    it('sends the operator reason on a REVOKE too, not only on a grant (AC-6)', async () => {
        // Dropping it on the revoke path wrote `reason = null`, making an
        // operator revoke indistinguishable from an automatic system revoke.
        // The reason now comes from the confirmation dialog's own input, so the
        // operator sees what they are about to record.
        stubRoles(TWO_HATS);
        renderCard();

        await waitFor(() => {
            expect(screen.getAllByTestId('confirm-revoke').length).toBe(2);
        });

        // Second row is HOST (roles come back oldest-grant-first).
        fireEvent.change(
            screen.getAllByLabelText(
                'admin-pages.access.users.roles.revokeReasonPlaceholder'
            )[1] as HTMLElement,
            { target: { value: 'no longer hosts' } }
        );
        fireEvent.click(screen.getAllByTestId('confirm-revoke')[1] as HTMLElement);

        await waitFor(() => {
            const del = mockedFetchApi.mock.calls
                .map(([args]) => args as { method?: string; path: string })
                .find((args) => args.method === 'DELETE');
            expect(del?.path).toBe(
                `/api/v1/admin/users/${USER_ID}/roles/HOST?reason=${encodeURIComponent('no longer hosts')}`
            );
        });
    });

    it('REGRESSION: a grant justification never becomes the REVOKE audit reason', async () => {
        // The single shared input lived in the GRANT row, so an operator who
        // typed a grant justification and then revoked a hat instead silently
        // wrote that grant-intent text into the REVOKE's append-only audit row.
        // Confidently wrong attribution is worse than the `null` it replaced.
        stubRoles(TWO_HATS);
        renderCard();

        await waitFor(() => {
            expect(screen.getAllByTestId('confirm-revoke').length).toBe(2);
        });

        fireEvent.change(
            screen.getByLabelText('admin-pages.access.users.roles.reasonPlaceholder'),
            { target: { value: 'promoting to sponsor' } }
        );
        fireEvent.click(screen.getAllByTestId('confirm-revoke')[1] as HTMLElement);

        await waitFor(() => {
            const del = mockedFetchApi.mock.calls
                .map(([args]) => args as { method?: string; path: string })
                .find((args) => args.method === 'DELETE');
            expect(del?.path).toBe(`/api/v1/admin/users/${USER_ID}/roles/HOST`);
        });

        const del = mockedFetchApi.mock.calls
            .map(([args]) => args as { method?: string; path: string })
            .find((args) => args.method === 'DELETE');
        expect(del?.path).not.toContain('reason=');
        expect(del?.path).not.toContain('promoting');
    });

    it("keeps each row's revoke reason to itself", async () => {
        // The dialogs are per-row: a justification typed for one hat must not
        // travel to another hat's audit row.
        stubRoles(TWO_HATS);
        renderCard();

        await waitFor(() => {
            expect(screen.getAllByTestId('confirm-revoke').length).toBe(2);
        });

        // Type into the USER row's dialog, then confirm the HOST row's.
        fireEvent.change(
            screen.getAllByLabelText(
                'admin-pages.access.users.roles.revokeReasonPlaceholder'
            )[0] as HTMLElement,
            { target: { value: 'wrong row' } }
        );
        fireEvent.click(screen.getAllByTestId('confirm-revoke')[1] as HTMLElement);

        await waitFor(() => {
            const del = mockedFetchApi.mock.calls
                .map(([args]) => args as { method?: string; path: string })
                .find((args) => args.method === 'DELETE');
            expect(del?.path).toBe(`/api/v1/admin/users/${USER_ID}/roles/HOST`);
        });
    });

    it.each([
        [LAST_ROLE_REVOKE_REASON, 'cannotRevokeLast'],
        [LAST_SUPER_ADMIN_REVOKE_REASON, 'cannotRevokeLastSuperAdmin']
    ])('translates the %s refusal instead of echoing the raw message with its UUID', async (reason, key) => {
        // Arrange — the API answers 400 with the machine-readable reason. The
        // message is the server's own English text and embeds the subject id;
        // it must reach the logger, never the toast.
        const rawMessage = `Cannot revoke role 'HOST': it is the last role held by user '${USER_ID}'.`;
        mockedFetchApi.mockImplementation(async (args: unknown) => {
            const { method } = (args ?? {}) as { method?: string };
            if (!method || method === 'GET') {
                return { data: { success: true, data: TWO_HATS } } as never;
            }
            throw new ApiError(rawMessage, {
                status: 400,
                code: 'VALIDATION_ERROR',
                body: {
                    error: {
                        code: 'VALIDATION_ERROR',
                        message: rawMessage,
                        reason
                    }
                },
                url: '/api/v1/admin/users/x/roles/HOST',
                method: 'DELETE'
            });
        });
        renderCard();

        await waitFor(() => {
            expect(screen.getAllByTestId('confirm-revoke').length).toBe(2);
        });

        // Act
        fireEvent.click(screen.getAllByTestId('confirm-revoke')[1] as HTMLElement);

        // Assert
        await waitFor(() => {
            expect(mockAddToast).toHaveBeenCalled();
        });
        const toast = mockAddToast.mock.calls.at(-1)?.[0] as { message?: string };
        expect(toast?.message).toBe(`admin-pages.access.users.roles.${key}`);
        expect(toast?.message).not.toContain(USER_ID);
    });

    it('disables revoke when only one hat is left (AC-5)', async () => {
        stubRoles(ONE_HAT);
        const { container } = renderCard();

        await waitFor(() => {
            expect(screen.getByText('admin-pages.access.roles.catalog.USER.name')).toBeTruthy();
        });

        const revokeButton = screen.getByLabelText('admin-pages.access.users.roles.revokeRole');
        expect((revokeButton as HTMLButtonElement).disabled).toBe(true);
        // …and the reason is stated, not left for the operator to guess.
        expect(container.textContent).toContain('admin-pages.access.users.roles.cannotRevokeLast');
    });
});

describe('UserRolesCard without USER_UPDATE_ROLES (HOS-4498)', () => {
    afterEach(() => {
        permissionMock.mockImplementation(() => [PermissionEnum.USER_UPDATE_ROLES]);
    });

    it('shows the hats and none of the controls that change them', async () => {
        permissionMock.mockImplementation(() => [
            PermissionEnum.USER_READ_ALL,
            PermissionEnum.MANAGE_USERS
        ]);
        stubRoles(TWO_HATS);
        renderCard();

        expect(await screen.findByText(/Ada Admin/)).toBeInTheDocument();
        expect(screen.queryAllByRole('button')).toEqual([]);
        expect(screen.queryByTestId('role-select-stub')).toBeNull();
        expect(screen.queryByRole('textbox')).toBeNull();
    });
});
