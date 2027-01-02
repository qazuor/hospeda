import { PermissionEnum } from '@repo/schemas';
import { describe, expect, it, vi } from 'vitest';
import { validatedConfig } from '@/config/ia/validate';
import { isPermissionGateGranted } from '@/lib/nav/permission-visibility';
import { Route as DetailRoute } from '@/routes/_authed/clientes/acuerdos/$agreementId.index';
import { Route as ReplaceRoute } from '@/routes/_authed/clientes/acuerdos/$agreementId.reemplazar';
import { Route as ListRoute } from '@/routes/_authed/clientes/acuerdos/index';
import { Route as NewRoute } from '@/routes/_authed/clientes/acuerdos/nuevo';

vi.unmock('@tanstack/react-router');

const others = Object.values(PermissionEnum).filter(
    (permission) => permission !== PermissionEnum.BILLING_MANAGE_AGREEMENTS
);
const enterRoute = (route: unknown, permissions: readonly PermissionEnum[]) => {
    try {
        (
            route as {
                options: { beforeLoad: (input: { context: unknown }) => unknown };
            }
        ).options.beforeLoad({
            context: { permissions }
        });
        return 'open';
    } catch (redirection) {
        return redirection;
    }
};

describe.each([
    ['list', ListRoute],
    ['new', NewRoute],
    ['detail', DetailRoute],
    ['replace', ReplaceRoute]
])('agreement %s access (AC-1.2)', (_name, route) => {
    const enter = (permissions: readonly PermissionEnum[]) => enterRoute(route, permissions);
    it('opens with the agreement permission and API access', () => {
        expect(
            enter([PermissionEnum.ACCESS_API_ADMIN, PermissionEnum.BILLING_MANAGE_AGREEMENTS])
        ).toBe('open');
    });
    it('redirects without the agreement permission even with every other permission', () => {
        expect(enter(others)).toMatchObject({ options: { to: '/auth/forbidden' } });
    });
    it('redirects without API access', () => {
        expect(enter([PermissionEnum.BILLING_MANAGE_AGREEMENTS])).toMatchObject({
            options: { to: '/auth/forbidden' }
        });
    });
});

describe('agreement menu entry (AC-1.2)', () => {
    it('places Agreements beside Subscriptions and hides it without permission', () => {
        const group = validatedConfig.sidebars.clientesSidebar.items.find(
            (item) => item.id === 'cobros'
        );
        if (group?.type !== 'group') throw new Error('Missing billing group');
        const entry = group.items.find((item) => item.id === 'billing-agreements');
        if (entry?.type !== 'link') throw new Error('Missing agreements link');
        expect(entry).toMatchObject({
            route: '/clientes/acuerdos',
            label: 'Acuerdos',
            onMissing: 'hide'
        });
        const ids = group.items.map((item) => item.id);
        expect(ids.indexOf(entry.id)).toBe(ids.indexOf('subscriptions') + 1);
        expect(isPermissionGateGranted({ gate: entry.permissions, userPermissions: others })).toBe(
            false
        );
        expect(
            isPermissionGateGranted({
                gate: entry.permissions,
                userPermissions: [PermissionEnum.BILLING_MANAGE_AGREEMENTS]
            })
        ).toBe(true);
    });
});
