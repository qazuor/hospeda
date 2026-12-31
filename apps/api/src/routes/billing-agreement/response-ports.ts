import {
    and,
    type DrizzleClient,
    eq,
    inArray,
    isNull,
    listSuperAdminRecipients,
    partnerApplicationModel,
    rolePermission,
    userPermission,
    userRole,
    users
} from '@repo/db';
import { PermissionEnum } from '@repo/schemas';
import { type AgreementResponsePorts, getUserRoles } from '@repo/service-core';
import { resolveEffectivePermissions } from '../../middlewares/actor';
import { getClock } from '../../utils/clock';

/**
 * Ids of every account that may hold the agreements permission: a hat that carries it, a
 * personal grant, or the all-permissions account. Narrowing only; each one is still resolved.
 */
async function readCandidateIds(tx: DrizzleClient): Promise<readonly string[]> {
    const permission = PermissionEnum.BILLING_MANAGE_AGREEMENTS;
    const byRole = await tx
        .selectDistinct({ userId: userRole.userId })
        .from(userRole)
        .innerJoin(rolePermission, eq(rolePermission.role, userRole.role))
        .where(eq(rolePermission.permission, permission));
    const byGrant = await tx
        .select({ userId: userPermission.userId })
        .from(userPermission)
        .where(and(eq(userPermission.permission, permission), eq(userPermission.effect, 'grant')));
    const holdingEverything = await listSuperAdminRecipients({ tx });
    return [...new Set([...byRole, ...byGrant, ...holdingEverything].map((row) => row.userId))];
}

/** Resolve active recipients by effective permission, preferring the agreement's creator. */
export function buildAgreementResponsePorts(): AgreementResponsePorts {
    return {
        now: () => getClock().clock.now(),
        async recipients({ tx, createdBy }) {
            const candidateIds = await readCandidateIds(tx);
            if (candidateIds.length === 0) return [];
            const candidates = await tx
                .select({
                    id: users.id,
                    email: users.email,
                    banned: users.banned,
                    banExpires: users.banExpires
                })
                .from(users)
                .where(and(isNull(users.deletedAt), inArray(users.id, [...candidateIds])));
            const now = getClock().clock.now();
            const holders: { readonly id: string; readonly email: string }[] = [];
            for (const candidate of candidates) {
                const banned =
                    candidate.banned && (!candidate.banExpires || candidate.banExpires > now);
                if (!candidate.email || banned) continue;
                const { permissions } = await resolveEffectivePermissions({
                    userId: candidate.id,
                    roles: await getUserRoles({ userId: candidate.id }),
                    read: 'uncached'
                });
                if (permissions.includes(PermissionEnum.BILLING_MANAGE_AGREEMENTS))
                    holders.push({ id: candidate.id, email: candidate.email });
            }
            const creator = holders.filter((holder) => holder.id === createdBy);
            return Promise.all(
                (creator.length > 0 ? creator : holders).map(async (holder) => ({
                    userId: holder.id,
                    email: holder.email,
                    locale: await partnerApplicationModel.readAccountLocaleByUserId({
                        tx,
                        userId: holder.id
                    })
                }))
            );
        }
    };
}
