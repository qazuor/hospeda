/**
 * HOS-3275: the one permission check of the commercial proposal service (AC-5.3).
 */
import { PermissionEnum, RoleEnum, ServiceErrorCode } from '@repo/schemas';
import { describe, expect, it } from 'vitest';
import { assertCanManageProposals } from '../../../src/services/commercial-proposal/commercial-proposal.permissions';
import { type Actor, ServiceError } from '../../../src/types';

const actor = (roles: RoleEnum[], permissions: PermissionEnum[]): Actor => ({
    id: 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa',
    roles,
    permissions
});

const refusalOf = (subject: Actor): unknown => {
    try {
        assertCanManageProposals(subject);
    } catch (error) {
        return error;
    }
    return undefined;
};

describe('assertCanManageProposals (AC-5.3)', () => {
    it('refuses an actor without the permission with FORBIDDEN', () => {
        const error = refusalOf(actor([RoleEnum.ADMIN], [PermissionEnum.ACCESS_PANEL_ADMIN]));

        expect(error).toBeInstanceOf(ServiceError);
        expect((error as ServiceError).code).toBe(ServiceErrorCode.FORBIDDEN);
    });

    it('refuses a SUPER_ADMIN that lacks the permission: a role never decides', () => {
        const error = refusalOf(actor([RoleEnum.SUPER_ADMIN], []));

        expect((error as ServiceError).code).toBe(ServiceErrorCode.FORBIDDEN);
    });

    it('lets through a role other than SUPER_ADMIN that was granted the permission', () => {
        const subject = actor([RoleEnum.ADMIN], [PermissionEnum.COMMERCIAL_PROPOSAL_MANAGE]);

        expect(() => assertCanManageProposals(subject)).not.toThrow();
    });
});
