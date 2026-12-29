/**
 * HOS-2685: the "Correos directos" group in the Comunicación sidebar and its
 * quick-create action are gated by the direct email permissions, so EDITOR
 * (which has the newsletter permissions but none of them) never sees them.
 */

import { PermissionEnum } from '@repo/schemas';
import { describe, expect, it } from 'vitest';
import { createActions } from '@/config/ia/create-actions';
import { validatedConfig } from '@/config/ia/validate';
import { hasSidebarAccessibleItem } from '@/lib/nav/permission-visibility';

function findGroup() {
    const group = validatedConfig.sidebars.comunicacionSidebar.items.find(
        (item) => item.id === 'direct-emails'
    );
    if (group?.type !== 'group') throw new Error('direct-emails group not found');
    return group;
}

describe('direct emails sidebar group', () => {
    it('links the four screens with the right gates', () => {
        const links = Object.fromEntries(
            findGroup().items.flatMap((item) =>
                item.type === 'link' ? [[item.route, item.permissions]] : []
            )
        );

        expect(links).toEqual({
            '/comunicacion/correos': ['DIRECT_EMAIL_VIEW'],
            '/comunicacion/correos/new': ['DIRECT_EMAIL_SEND'],
            '/comunicacion/correos/plantillas': ['DIRECT_EMAIL_VIEW'],
            '/comunicacion/correos/bajas': ['DIRECT_EMAIL_VIEW']
        });
    });

    it('shows for a holder of the permission and hides without it', () => {
        const visible = (userPermissions: readonly PermissionEnum[]) =>
            hasSidebarAccessibleItem({ items: [findGroup()], userPermissions });

        expect(visible([PermissionEnum.DIRECT_EMAIL_VIEW])).toBe(true);
        expect(visible([PermissionEnum.NEWSLETTER_CAMPAIGN_VIEW])).toBe(false);
    });

    it('registers a quick-create action gated by DIRECT_EMAIL_SEND', () => {
        expect(createActions.newDirectEmail).toMatchObject({
            route: '/comunicacion/correos/new',
            permissions: ['DIRECT_EMAIL_SEND']
        });
    });
});
