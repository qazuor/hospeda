import { count, desc, eq, getDb, userRoleAudit, users } from '@repo/db';
import { type RoleEnum, ServiceErrorCode, type UserRoleHistoryEntry } from '@repo/schemas';
import type { ServiceContext, ServiceOutput } from '../../types/index.js';

/** One page of a person's role history. */
export interface UserRoleHistoryPage {
    readonly items: readonly UserRoleHistoryEntry[];
    readonly total: number;
}

/**
 * HOS-3799 (AC-F7b-5.3): reads the roles granted to and revoked from a person, newest first,
 * with who did it and why. It uses the `userRoleAudit_userId_at_idx` index.
 *
 * Unlike `getUserRoleGrants`, which lists the roles held today, this includes the revoked ones.
 * A soft-deleted person still has a history; only an id with no row is `NOT_FOUND`.
 *
 * @param params - The person, the page, and an optional caller context.
 * @returns The page and the total, or `NOT_FOUND`.
 */
export const listUserRoleHistory = async (params: {
    readonly userId: string;
    readonly page: number;
    readonly pageSize: number;
    readonly ctx?: ServiceContext;
}): Promise<ServiceOutput<UserRoleHistoryPage>> => {
    const { userId, page, pageSize, ctx } = params;
    const db = ctx?.tx ?? getDb();

    const [person] = await db.select({ id: users.id }).from(users).where(eq(users.id, userId));
    if (!person) return { error: { code: ServiceErrorCode.NOT_FOUND, message: 'User not found' } };

    const [totals] = await db
        .select({ total: count() })
        .from(userRoleAudit)
        .where(eq(userRoleAudit.userId, userId));
    const rows = await db
        .select({
            id: userRoleAudit.id,
            role: userRoleAudit.role,
            action: userRoleAudit.action,
            at: userRoleAudit.at,
            byId: userRoleAudit.by,
            byName: users.displayName,
            reason: userRoleAudit.reason
        })
        .from(userRoleAudit)
        .leftJoin(users, eq(userRoleAudit.by, users.id))
        .where(eq(userRoleAudit.userId, userId))
        // Changes made in one transaction share `at`; the id keeps pages stable.
        .orderBy(desc(userRoleAudit.at), desc(userRoleAudit.id))
        .limit(pageSize)
        .offset((page - 1) * pageSize);

    return {
        data: {
            items: rows.map(({ byId, byName, role, action, ...row }) => ({
                ...row,
                // Drizzle widens the pgEnum tuples to `string`; both are generated from the enums.
                role: role as RoleEnum,
                action: action as UserRoleHistoryEntry['action'],
                by: byId ? { id: byId, name: byName ?? null } : null
            })),
            total: totals?.total ?? 0
        }
    };
};
