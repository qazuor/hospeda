/**
 * HOS-4498: the SEO defaults belong to SUPER_ADMIN. The menu, the route and the API ask for
 * the same permission, so an ADMIN neither sees the entry nor opens the page, and the
 * "Plataforma" section lands on a screen the ADMIN can open.
 */
import { PermissionEnum, RoleEnum } from '@repo/schemas';
import { isRedirect } from '@tanstack/react-router';
import { describe, expect, it, vi } from 'vitest';
import type { SidebarItem } from '@/config/ia/schema';
import { validatedConfig } from '@/config/ia/validate';
import { type MenuItem, menuTree } from '@/lib/menu';
import { isPermissionGateGranted } from '@/lib/nav/permission-visibility';
import { Route } from '@/routes/_authed/platform/configuration/seo';
import { ROLE_PERMISSIONS } from '../../../../../packages/seed/src/required/rolePermissions.seed';

vi.unmock('@tanstack/react-router');

const ADMIN: readonly PermissionEnum[] = ROLE_PERMISSIONS[RoleEnum.ADMIN];
const SUPER_ADMIN: readonly PermissionEnum[] = Object.values(PermissionEnum);
const SEO_ROUTE = '/platform/configuration/seo';

/** Every link of a sidebar, whatever group it is in. */
const linksOf = (items: readonly SidebarItem[]): Extract<SidebarItem, { type: 'link' }>[] =>
    items.flatMap((item) =>
        item.type === 'link' ? [item] : item.type === 'group' ? linksOf(item.items) : []
    );

const seoLink = Object.values(validatedConfig.sidebars)
    .flatMap(({ items }) => linksOf(items))
    .find(({ route }) => route === SEO_ROUTE);

/** Runs the guard of the page; `true` when it lets the visitor in. */
const opensPage = (permissions: readonly PermissionEnum[]): boolean => {
    try {
        Route.options.beforeLoad?.({ context: { permissions } } as never);
        return true;
    } catch (thrown) {
        if (!isRedirect(thrown)) throw thrown;
        return false;
    }
};

describe('SEO defaults (HOS-4498)', () => {
    it('hides the entry from ADMIN and keeps it for SUPER_ADMIN', () => {
        expect(seoLink?.onMissing).toBe('hide');
        const gate = seoLink?.permissions;
        expect(isPermissionGateGranted({ gate, userPermissions: ADMIN })).toBe(false);
        expect(isPermissionGateGranted({ gate, userPermissions: SUPER_ADMIN })).toBe(true);
    });

    it('asks for the same permission in the menu tree', () => {
        const flatten = (items: readonly MenuItem[]): MenuItem[] =>
            items.flatMap((item) => [item, ...flatten(item.children ?? [])]);
        const entry = flatten(menuTree).find(({ to }) => to === SEO_ROUTE);

        expect(entry?.permission).toBe(PermissionEnum.SETTINGS_GENERAL_VIEW);
    });

    it('sends an ADMIN who types the address away, and lets SUPER_ADMIN in', () => {
        expect(opensPage(ADMIN)).toBe(false);
        expect(opensPage(SUPER_ADMIN)).toBe(true);
    });
});

describe('the landing screen of each ADMIN section (HOS-4498)', () => {
    const sections = validatedConfig.roles[RoleEnum.ADMIN]?.mainMenu ?? [];

    it.each(sections)('%s opens on a screen the ADMIN may see', (id) => {
        const section = validatedConfig.sections[id];
        const sidebar = section?.sidebar ? validatedConfig.sidebars[section.sidebar] : undefined;
        const landing = section?.defaultRoute ?? section?.route;
        const link = linksOf(sidebar?.items ?? []).find(({ route }) => route === landing);

        if (id === 'plataforma') expect(link).toBeDefined();
        expect(isPermissionGateGranted({ gate: link?.permissions, userPermissions: ADMIN })).toBe(
            true
        );
    });
});
