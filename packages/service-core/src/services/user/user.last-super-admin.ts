/**
 * @file user.last-super-admin.ts
 *
 * The one rule that keeps the admin panel from being left without a SUPER_ADMIN
 * (HOS-4437, AC-F5-10.6). Four operations can take one away, and all of them call
 * {@link assertNotLastSuperAdmin} inside their own transaction before writing:
 * deleting an account, banning it, revoking the role, and closing the account at
 * its owner's request.
 *
 * ## Why it locks rows
 *
 * Two SUPER_ADMINs acting on each other at the same time would both count two and
 * both write. So the count takes a lock on every active SUPER_ADMIN (the `users`
 * and the `user_role` row): the second transaction waits for the first to commit
 * and then counts what is left. The rows are taken in one fixed order (`users.id`),
 * so two operations never wait on each other crosswise; for the same reason the
 * call has to be the FIRST lock its transaction takes on those rows.
 *
 * `FOR NO KEY UPDATE` and not `FOR UPDATE`: it still excludes the four writes,
 * without blocking the inserts that merely reference those accounts (sessions,
 * audit rows).
 */

import { and, asc, type DrizzleClient, eq, isNull, lte, or, userRole, users } from '@repo/db';
import { RoleEnum, ServiceErrorCode } from '@repo/schemas';
import { ServiceError } from '../../types';

/** Reason of refusing to delete or close the last active SUPER_ADMIN. */
export const CANNOT_DELETE_LAST_SUPER_ADMIN = 'CANNOT_DELETE_LAST_SUPER_ADMIN';

/** Reason of refusing to ban the last active SUPER_ADMIN. */
export const CANNOT_BAN_LAST_SUPER_ADMIN = 'CANNOT_BAN_LAST_SUPER_ADMIN';

/**
 * Locks and returns the accounts that can use the panel as SUPER_ADMIN right now:
 * they hold the role, are not soft-deleted and are not under an active ban. An
 * expired ban does not count as a ban, like in `isBanActive` of the API.
 *
 * @param input - `{ tx, now? }`; the locks last until `tx` ends.
 * @returns The ids, in lock order.
 */
export const lockActiveSuperAdminIds = async ({
    tx,
    now = new Date()
}: {
    readonly tx: DrizzleClient;
    readonly now?: Date;
}): Promise<readonly string[]> => {
    const rows = await tx
        .select({ id: users.id })
        .from(userRole)
        .innerJoin(users, eq(users.id, userRole.userId))
        .where(
            and(
                eq(userRole.role, RoleEnum.SUPER_ADMIN),
                isNull(users.deletedAt),
                or(isNull(users.banned), eq(users.banned, false), lte(users.banExpires, now))
            )
        )
        .orderBy(asc(users.id))
        .for('no key update');
    return rows.map((row) => row.id);
};

/**
 * Refuses an operation that would leave no active SUPER_ADMIN. Passes when the
 * target is not one of them, so ordinary accounts are never affected.
 *
 * @param input - `{ tx, userId, reason }`; `reason` is the machine-readable code of
 *   the refusal, one per operation.
 * @throws ServiceError VALIDATION_ERROR carrying `reason`.
 */
export const assertNotLastSuperAdmin = async ({
    tx,
    userId,
    reason
}: {
    readonly tx: DrizzleClient;
    readonly userId: string;
    readonly reason: string;
}): Promise<void> => {
    const activeIds = await lockActiveSuperAdminIds({ tx });
    // The caller's id may come in upper case; the ones read here never do.
    if (activeIds.length === 1 && activeIds[0] === userId.toLowerCase()) {
        throw new ServiceError(
            ServiceErrorCode.VALIDATION_ERROR,
            'The last active SUPER_ADMIN cannot be removed',
            { reason },
            reason
        );
    }
};
