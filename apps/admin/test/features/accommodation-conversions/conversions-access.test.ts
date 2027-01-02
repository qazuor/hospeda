import { PermissionEnum } from '@repo/schemas';
import { describe, expect, it, vi } from 'vitest';
import { sidebars } from '@/config/ia/sidebars';
import { isPermissionGateGranted } from '@/lib/nav/permission-visibility';

type BeforeLoad = (input: { readonly context: unknown }) => void;

vi.mock('@tanstack/react-router', () => ({
    redirect: (options: { to: string }) => ({ isRedirect: true, options }),
    createFileRoute: () => (options: object) => ({ options })
}));
vi.mock('@/features/accommodation-conversions/ConversionsPage', () => ({
    ConversionsPage: () => null,
    readConversionsSearch: () => ({})
}));
vi.mock('@/features/accommodation-conversions/ConversionPage', () => ({
    ConversionPage: () => null
}));

const { Route: List } = await import('@/routes/_authed/pendientes/conversiones/index');
const { Route: Detail } = await import('@/routes/_authed/pendientes/conversiones/$id');

/** Staff that sees everything of the accommodations except the conversions. */
const OTHER = Object.values(PermissionEnum).filter(
    (permission) => permission !== PermissionEnum.ACCOMMODATION_CONVERT
);
const WITH = [PermissionEnum.ACCESS_API_ADMIN, PermissionEnum.ACCOMMODATION_CONVERT];

describe.each([
    ['the list', List],
    ['a conversion', Detail]
])('the route of %s', (_name, route) => {
    const { beforeLoad } = route.options as unknown as { beforeLoad: BeforeLoad };

    it('redirects without ACCOMMODATION_CONVERT, whatever else there is', () => {
        for (const permissions of [OTHER, [], undefined]) {
            let thrown: unknown;
            try {
                beforeLoad({ context: { permissions } });
            } catch (error) {
                thrown = error;
            }
            expect(thrown).toMatchObject({ options: { to: '/auth/forbidden' } });
        }
    });

    it('opens with it', () => {
        expect(() => beforeLoad({ context: { permissions: WITH } })).not.toThrow();
    });
});

describe('the menu', () => {
    const entry = sidebars.pendientesSidebar.items.find(
        ({ id }) => id === 'accommodation-conversions'
    );

    it('hides the link without the permission', () => {
        expect(entry).toMatchObject({
            type: 'link',
            route: '/pendientes/conversiones',
            onMissing: 'hide'
        });
        const gate = entry?.type === 'link' ? entry.permissions : undefined;
        expect(isPermissionGateGranted({ gate, userPermissions: OTHER })).toBe(false);
        expect(isPermissionGateGranted({ gate, userPermissions: WITH })).toBe(true);
    });
});
