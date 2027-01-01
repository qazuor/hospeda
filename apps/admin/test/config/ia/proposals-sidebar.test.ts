/** HOS-3307 (AC-5.3): "Propuestas" is in the billing menu only for who manages proposals. */

import { PermissionEnum } from '@repo/schemas';
import { describe, expect, it } from 'vitest';
import { validatedConfig } from '@/config/ia/validate';
import { ADMIN_ROUTES } from '@/lib/nav/entity-paths';
import { isPermissionGateGranted } from '@/lib/nav/permission-visibility';

const billingGroup = validatedConfig.sidebars.clientesSidebar.items.find(
    (item) => item.id === 'cobros'
);
const items = billingGroup?.type === 'group' ? billingGroup.items : [];

function findEntry() {
    const entry = items.find((item) => item.id === 'commercial-proposals');
    if (entry?.type !== 'link') throw new Error('commercial-proposals link not found');
    return entry;
}

describe('commercial proposals sidebar entry', () => {
    it('should link the list among the billing operations', () => {
        expect(findEntry()).toMatchObject({
            label: 'Propuestas',
            route: ADMIN_ROUTES.proposals.list
        });
        const ids = items.map((item) => item.id);
        expect(ids.indexOf('commercial-proposals')).toBe(ids.indexOf('billing-agreements') + 1);
    });

    it('should show with the permission and hide without it', () => {
        const { permissions: gate, onMissing } = findEntry();
        const others = Object.values(PermissionEnum).filter(
            (permission) => permission !== PermissionEnum.COMMERCIAL_PROPOSAL_MANAGE
        );
        expect(
            isPermissionGateGranted({
                gate,
                userPermissions: [PermissionEnum.COMMERCIAL_PROPOSAL_MANAGE]
            })
        ).toBe(true);
        expect(isPermissionGateGranted({ gate, userPermissions: others })).toBe(false);
        expect(onMissing).toBe('hide');
    });
});
