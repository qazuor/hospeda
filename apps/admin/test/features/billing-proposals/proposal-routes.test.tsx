/** The three proposal pages are closed by the permission before anything loads (AC-5.3). */

import { PermissionEnum } from '@repo/schemas';
import { describe, expect, it, vi } from 'vitest';
import { Route as DetailRoute } from '@/routes/_authed/clientes/propuestas/$id';
import { Route as SettingsRoute } from '@/routes/_authed/clientes/propuestas/ajustes';
import { Route as ListRoute } from '@/routes/_authed/clientes/propuestas/index';

vi.unmock('@tanstack/react-router');

type BeforeLoad = (input: { readonly context: unknown }) => unknown;

describe.each([
    ['list', ListRoute],
    ['detail', DetailRoute],
    ['settings', SettingsRoute]
])('%s route', (_, route) => {
    const enter = (permissions: readonly PermissionEnum[]) => {
        try {
            (route.options.beforeLoad as unknown as BeforeLoad)({ context: { permissions } });
            return 'open';
        } catch (redirection) {
            return redirection;
        }
    };

    it('should open with the permission over proposals', () => {
        expect(
            enter([PermissionEnum.ACCESS_API_ADMIN, PermissionEnum.COMMERCIAL_PROPOSAL_MANAGE])
        ).toBe('open');
    });

    it('should send everybody else to the forbidden page', () => {
        const others = Object.values(PermissionEnum).filter(
            (permission) => permission !== PermissionEnum.COMMERCIAL_PROPOSAL_MANAGE
        );
        expect(enter(others)).toMatchObject({ options: { to: '/auth/forbidden' } });
    });
});
