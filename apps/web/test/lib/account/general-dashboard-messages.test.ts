/**
 * @file general-dashboard-messages.test.ts
 * @description Regression for HOS-2756 AC-14: the general dashboard's
 * `messages` row used to point every account at the guest inbox
 * (`mi-cuenta/consultas`), including accommodation owners, whose enquiries
 * arrive in the owner inbox (`mi-cuenta/consultas-propietario`).
 */

import { PermissionEnum as P } from '@repo/schemas';
import { describe, expect, it } from 'vitest';
import { buildGeneralDashboardLinks } from '../../../src/lib/account/general-dashboard';

function messagesPath({ permissions }: { readonly permissions: readonly string[] }) {
    return buildGeneralDashboardLinks({ permissions }).find((row) => row.id === 'messages')?.path;
}

describe('general dashboard messages row (AC-14)', () => {
    it('points an accommodation owner at the owner inbox', () => {
        expect(messagesPath({ permissions: [P.ACCOMMODATION_CREATE] })).toBe(
            'mi-cuenta/consultas-propietario'
        );
    });

    it('points a non-owner at the guest inbox', () => {
        expect(messagesPath({ permissions: [] })).toBe('mi-cuenta/consultas');
    });

    it.each([
        P.VENUE_EDIT_OWN,
        P.EXPERIENCE_EDIT_OWN
    ])('points a %s owner at the owner inbox, where their enquiries arrive', (permission) => {
        expect(messagesPath({ permissions: [permission] })).toBe('mi-cuenta/consultas-propietario');
    });
});
