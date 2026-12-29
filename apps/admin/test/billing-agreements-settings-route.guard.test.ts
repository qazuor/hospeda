/** The agreement settings page asks for the permission itself, never a role (HOS-3471). */
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { PermissionEnum } from '@repo/schemas';
import { describe, expect, it, vi } from 'vitest';
import { Route } from '@/routes/_authed/billing/agreements/settings';

vi.unmock('@tanstack/react-router');

type BeforeLoad = (input: { readonly context: unknown }) => unknown;

const enter = (permissions: readonly PermissionEnum[]) => {
    try {
        (Route.options.beforeLoad as unknown as BeforeLoad)({ context: { permissions } });
        return 'open';
    } catch (redirection) {
        return redirection;
    }
};

describe('agreement settings route (AC-9.3, AC-10.5)', () => {
    it('opens with BILLING_MANAGE_AGREEMENTS and no billing settings permission', () => {
        expect(
            enter([PermissionEnum.ACCESS_API_ADMIN, PermissionEnum.BILLING_MANAGE_AGREEMENTS])
        ).toBe('open');
    });

    it('sends everybody else to the forbidden page, billing settings included', () => {
        const others = Object.values(PermissionEnum).filter(
            (permission) => permission !== PermissionEnum.BILLING_MANAGE_AGREEMENTS
        );
        expect(enter(others)).toMatchObject({ options: { to: '/auth/forbidden' } });
    });

    it('never looks at the role', () => {
        const source = readFileSync(
            resolve('src/routes/_authed/billing/agreements/settings.tsx'),
            'utf8'
        );
        expect(source).not.toMatch(/\brole|RoleEnum/i);
    });
});
