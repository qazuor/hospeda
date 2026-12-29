/**
 * AC-F2-5.1 (HOS-4161): the screens that could only be opened by typing their address have
 * an entry in the menu, shown only to whoever can open them.
 */

import { PermissionEnum } from '@repo/schemas';
import { describe, expect, it } from 'vitest';
import type { LinkItem } from '@/config/ia/schema';
import { validatedConfig } from '@/config/ia/validate';
import { isPermissionGateGranted } from '@/lib/nav/permission-visibility';

const SCREENS = [
    { route: '/contenido/comentarios', permissions: [PermissionEnum.EVENT_COMMENT_VIEW] },
    { route: '/contenido/comentarios', permissions: [PermissionEnum.POST_COMMENT_VIEW] },
    {
        route: '/platform/host-trades/moderation',
        permissions: [PermissionEnum.HOST_TRADE_REVIEW_VIEW_ALL]
    },
    {
        route: '/platform/critical/announcements',
        permissions: [PermissionEnum.MAINTENANCE_MODE_WRITE]
    },
    { route: '/ai/usage', permissions: [PermissionEnum.AI_SETTINGS_MANAGE] }
] as const;
const ROUTES = [...new Set<string>(SCREENS.map(({ route }) => route))];

/** The links of the sections in the super admin menu, each with the gate of its group. */
const menuLinks = (validatedConfig.roles.SUPER_ADMIN?.mainMenu ?? []).flatMap((sectionId) => {
    const sidebarId = validatedConfig.sections[sectionId]?.sidebar;
    const items = sidebarId ? (validatedConfig.sidebars[sidebarId]?.items ?? []) : [];
    return items.flatMap((item) => {
        const links = item.type === 'group' ? item.items : [item];
        const groupGate = item.type === 'group' ? item.permissions : undefined;
        return links
            .filter((link): link is LinkItem => link.type === 'link')
            .map((link) => ({ link, groupGate }));
    });
});

/** Which of the four screens the menu lets a person with these permissions open. */
function reachable(userPermissions: readonly PermissionEnum[]): string[] {
    return menuLinks
        .filter(({ link }) => ROUTES.includes(link.route))
        .filter(({ link, groupGate }) =>
            [groupGate, link.permissions].every((gate) =>
                isPermissionGateGranted({ gate, userPermissions })
            )
        )
        .map(({ link }) => link.route);
}

describe('menu entries of the orphan screens (AC-F2-5.1)', () => {
    it('should reach the four screens, once each, with every permission', () => {
        expect(reachable(Object.values(PermissionEnum)).sort()).toEqual([...ROUTES].sort());
    });

    it.each(SCREENS)('should show only $route with $permissions', ({ route, permissions }) => {
        expect(reachable(permissions)).toEqual([route]);
    });

    it('should show none without permissions, and hide them instead of graying them', () => {
        expect(reachable([])).toEqual([]);
        const entries = menuLinks.filter(({ link }) => ROUTES.includes(link.route));
        expect(entries.map(({ link }) => link.onMissing)).toEqual(ROUTES.map(() => 'hide'));
    });
});
