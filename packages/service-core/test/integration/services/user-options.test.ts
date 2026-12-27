import { userRole, users } from '@repo/db';
import { PermissionEnum, RoleEnum } from '@repo/schemas';
import { afterAll, describe, expect, it } from 'vitest';
import { UserService } from '../../../src/services/user/user.service';
import { createActor } from '../../factories/actorFactory';
import { closeServiceTestPool, withServiceTestTransaction } from './helpers';

describe('UserService.findOptions (PostgreSQL)', () => {
    afterAll(closeServiceTestPool);

    it('returns live role members, not the grantor, and excludes deleted users even without roles', async () => {
        await withServiceTestTransaction(async (tx) => {
            const hostId = crypto.randomUUID();
            const deletedId = crypto.randomUUID();
            const grantorId = crypto.randomUUID();
            const q = `options-${crypto.randomUUID()}`;
            await tx.insert(users).values([
                { id: hostId, email: `${q}-host@example.test`, displayName: `${q} Host` },
                {
                    id: deletedId,
                    email: `${q}-deleted@example.test`,
                    displayName: `${q} Deleted`,
                    deletedAt: new Date()
                },
                { id: grantorId, email: `${q}-grantor@example.test`, displayName: `${q} Grantor` }
            ]);
            await tx.insert(userRole).values([
                { userId: hostId, role: RoleEnum.HOST, grantedBy: grantorId },
                { userId: hostId, role: RoleEnum.EDITOR, grantedBy: grantorId },
                { userId: deletedId, role: RoleEnum.HOST, grantedBy: grantorId }
            ]);

            const actor = createActor({
                id: grantorId,
                permissions: [PermissionEnum.ACCESS_PANEL_ADMIN]
            });
            const service = new UserService({});
            const ctx = { tx, hookState: {} };
            const unfiltered = await service.findOptions(actor, { q }, ctx);
            const hosts = await service.findOptions(actor, { q, roles: [RoleEnum.HOST] }, ctx);
            const hostsOrEditors = await service.findOptions(
                actor,
                { q, roles: [RoleEnum.HOST, RoleEnum.EDITOR] },
                ctx
            );

            expect(unfiltered.error).toBeUndefined();
            expect(unfiltered.data?.items.map(({ id }) => id).sort()).toEqual(
                [hostId, grantorId].sort()
            );
            expect(hosts.error).toBeUndefined();
            expect(hosts.data?.items.map(({ id }) => id)).toEqual([hostId]);
            expect(hostsOrEditors.error).toBeUndefined();
            expect(hostsOrEditors.data?.items.map(({ id }) => id)).toEqual([hostId]);
        });
    });
});
