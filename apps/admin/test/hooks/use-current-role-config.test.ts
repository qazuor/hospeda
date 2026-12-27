/**
 * Tests for useCurrentRoleConfig.
 *
 * Covers:
 * - Returns undefined when user is null (unauthenticated).
 * - Returns undefined when user has no roles.
 * - Returns undefined when none of user.roles exist in validatedConfig.roles.
 * - Returns undefined when the matching role has enabled: false.
 * - Returns the RoleConfig when one of user.roles matches an enabled role.
 * - HOS-296: multi-hat tie-break — resolves the FIRST held role (in
 *   `validatedConfig.roles`' own key declaration order) that has a config entry.
 * - The returned config is the TEMPLATE (layout) only — not a permission gate.
 *
 * Architecture guarantee: the hook ONLY reads user.roles to pick the template.
 * It never filters items or checks permissions — that is always done by the
 * consumer via useUserPermissions().
 *
 * @see apps/admin/src/hooks/use-current-role-config.ts
 * @see SPEC-154 T-023
 * @see HOS-296
 */

import { renderHook } from '@testing-library/react';
import { describe, expect, it, vi } from 'vitest';

// ---------------------------------------------------------------------------
// Mock useAuthContext so we control user.roles per test.
// ---------------------------------------------------------------------------

const mockAuthContext = {
    isLoading: false,
    isAuthenticated: true,
    user: null as { roles: string[]; permissions: string[] } | null,
    error: null,
    refreshSession: vi.fn(),
    clearSession: vi.fn(),
    signOut: vi.fn()
};

vi.mock('@/hooks/use-auth-context', () => ({
    useAuthContext: () => mockAuthContext
}));

// ---------------------------------------------------------------------------
// Real validatedConfig plus one disabled role: the shipped config has none, and
// the hook still has to answer `undefined` for it.
// ---------------------------------------------------------------------------

vi.mock('@/config/ia/validate', async (importOriginal) => {
    const { validatedConfig } = await importOriginal<typeof import('@/config/ia/validate')>();
    return {
        validatedConfig: {
            ...validatedConfig,
            roles: {
                ...validatedConfig.roles,
                DISABLED_ROLE: { ...validatedConfig.roles.ADMIN, enabled: false }
            }
        }
    };
});

// ---------------------------------------------------------------------------
// Import after mocks
// ---------------------------------------------------------------------------

import { adminRole } from '@/config/ia/roles/admin';
import { superAdminRole } from '@/config/ia/roles/super-admin';
import { useCurrentRoleConfig } from '@/hooks/use-current-role-config';

// ---------------------------------------------------------------------------
// Helpers
// ---------------------------------------------------------------------------

function setUser(user: { roles: string[]; permissions: string[] } | null): void {
    mockAuthContext.user = user;
}

// ---------------------------------------------------------------------------
// Tests
// ---------------------------------------------------------------------------

describe('useCurrentRoleConfig', () => {
    describe('when user is not authenticated', () => {
        it('returns undefined when user is null', () => {
            setUser(null);
            const { result } = renderHook(() => useCurrentRoleConfig());
            expect(result.current).toBeUndefined();
        });

        it('returns undefined when user has no roles', () => {
            setUser({ roles: [], permissions: [] });
            const { result } = renderHook(() => useCurrentRoleConfig());
            expect(result.current).toBeUndefined();
        });
    });

    describe('when user roles do not match config', () => {
        it('returns undefined for an unknown role', () => {
            setUser({ roles: ['UNKNOWN_ROLE'], permissions: [] });
            const { result } = renderHook(() => useCurrentRoleConfig());
            expect(result.current).toBeUndefined();
        });

        it('returns undefined for USER role (not in admin IA)', () => {
            setUser({ roles: ['USER'], permissions: [] });
            const { result } = renderHook(() => useCurrentRoleConfig());
            expect(result.current).toBeUndefined();
        });
    });

    describe('when role is disabled', () => {
        it('returns undefined for a disabled role (enabled: false)', () => {
            setUser({ roles: ['DISABLED_ROLE'], permissions: [] });
            const { result } = renderHook(() => useCurrentRoleConfig());
            expect(result.current).toBeUndefined();
        });
    });

    describe('when role is enabled', () => {
        it('returns the RoleConfig for a matching enabled role', () => {
            setUser({ roles: ['ADMIN'], permissions: [] });
            const { result } = renderHook(() => useCurrentRoleConfig());
            expect(result.current).toBeDefined();
            expect(result.current?.enabled).toBe(true);
        });

        it('returned config contains mainMenu from the template', () => {
            setUser({ roles: ['ADMIN'], permissions: [] });
            const { result } = renderHook(() => useCurrentRoleConfig());
            expect(result.current?.mainMenu).toEqual(adminRole.mainMenu);
        });

        it('returned config contains topbar from the template', () => {
            setUser({ roles: ['ADMIN'], permissions: [] });
            const { result } = renderHook(() => useCurrentRoleConfig());
            expect(result.current?.topbar?.showSearch).toBe(true);
        });
    });

    describe('HOS-296 — multi-hat tie-break', () => {
        it('AC-F3-3.1: an account with ADMIN and HOST gets the ADMIN panel', () => {
            setUser({ roles: ['HOST', 'ADMIN'], permissions: [] });
            const { result } = renderHook(() => useCurrentRoleConfig());
            expect(result.current?.label).toEqual(adminRole.label);
            expect(result.current?.dashboard).toBe(adminRole.dashboard);
        });

        it('SUPER_ADMIN wins over ADMIN regardless of the order in the account', () => {
            setUser({ roles: ['ADMIN', 'SUPER_ADMIN'], permissions: [] });
            const { result } = renderHook(() => useCurrentRoleConfig());
            expect(result.current?.dashboard).toBe(superAdminRole.dashboard);
        });

        it.each([
            'HOST',
            'EDITOR',
            'SPONSOR',
            'CLIENT_MANAGER'
        ])('AC-F3-3.1: %s alone has no panel configuration', (role) => {
            setUser({ roles: [role], permissions: [] });
            const { result } = renderHook(() => useCurrentRoleConfig());
            expect(result.current).toBeUndefined();
        });
    });

    describe('architecture guarantee', () => {
        it('two users with SAME role but DIFFERENT permissions get the SAME template', () => {
            // User 1: ADMIN with no permissions
            setUser({ roles: ['ADMIN'], permissions: [] });
            const { result: result1 } = renderHook(() => useCurrentRoleConfig());

            // User 2: ADMIN with many permissions
            setUser({ roles: ['ADMIN'], permissions: ['accommodation.viewAll', 'billing.manage'] });
            const { result: result2 } = renderHook(() => useCurrentRoleConfig());

            // Same template regardless of permissions — role selects the layout template only.
            expect(result1.current).toEqual(result2.current);
        });
    });
});
