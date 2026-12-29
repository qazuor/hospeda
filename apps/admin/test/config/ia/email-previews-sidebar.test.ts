/**
 * HOS-2519 AC-7.1: the entry of the email previews, in Comunicación since HOS-4182.
 *
 * The menu gate must equal the route gate (`RoutePermissionGuard` on
 * `/comunicacion/vista-previa` and both API routes use `NOTIFICATION_TEMPLATE_PREVIEW`,
 * the HOS-981 rule), and the link is hidden (not disabled) without it.
 */

import { PermissionEnum } from '@repo/schemas';
import { describe, expect, it } from 'vitest';
import { validatedConfig } from '@/config/ia/validate';
import { isPermissionGateGranted } from '@/lib/nav/permission-visibility';

function findEmailPreviewsLink() {
    const link = validatedConfig.sidebars.comunicacionSidebar.items.find(
        (item) => item.id === 'email-previews'
    );
    if (link?.type !== 'link') {
        throw new Error('email-previews link not found in comunicacionSidebar');
    }
    return link;
}

describe('HOS-2519 email previews sidebar entry', () => {
    it('points to /comunicacion/vista-previa with its label', () => {
        const link = findEmailPreviewsLink();

        expect(link.route).toBe('/comunicacion/vista-previa');
        expect(link.label).toBe('Vista previa de correos');
    });

    it('is gated on exactly NOTIFICATION_TEMPLATE_PREVIEW and hides without it', () => {
        const link = findEmailPreviewsLink();

        expect(link.permissions).toEqual(['NOTIFICATION_TEMPLATE_PREVIEW']);
        expect(link.onMissing).toBe('hide');
    });

    it('grants the link to a holder and refuses it otherwise', () => {
        const link = findEmailPreviewsLink();

        expect(
            isPermissionGateGranted({
                gate: link.permissions,
                userPermissions: [PermissionEnum.NOTIFICATION_TEMPLATE_PREVIEW]
            })
        ).toBe(true);
        expect(
            isPermissionGateGranted({
                gate: link.permissions,
                userPermissions: [
                    PermissionEnum.SETTINGS_MANAGE,
                    PermissionEnum.SETTINGS_GENERAL_VIEW
                ]
            })
        ).toBe(false);
    });
});
