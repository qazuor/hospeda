/**
 * @file user.ban.ts
 *
 * The ONLY write path of `users.banned` (HOS-2766 §6.10).
 *
 * Before this file no production code wrote a ban: the Better Auth `admin()`
 * plugin's `/admin/ban-user` answers 403 to everyone, and the CRUD update
 * schemas omit the three ban columns. Banning here does two things in ONE
 * transaction:
 *
 * 1. `UPDATE users SET banned = true, ban_reason, ban_expires`.
 * 2. Deletes every session row of the user (both apps) through
 *    {@link revokeUserSessions}.
 *
 * Unlike the soft-delete (where revocation is best-effort), revoking is part of
 * the contract: if it fails, the transaction rolls the ban back and the caller
 * gets an internal error. A row left behind would otherwise keep a banned
 * account signed in until it expires.
 *
 * Owner decision D-10: an account that can block users itself (it holds
 * `USER_BLOCK` or `USER_BLOCK_PRIVILEGED`) is banned or unbanned only by an
 * actor holding `USER_BLOCK_PRIVILEGED`. The decision reads PERMISSIONS on both
 * sides, never roles. The target's effective set comes from the caller through
 * {@link ReadTargetPermissions}, so this package never re-implements the
 * effective-permission algebra that lives with the actor resolver. The rule itself
 * lives in `user.privileged-target.ts`, shared with the account deletion (HOS-4437).
 *
 * `UserService.banUser` / `unbanUser` wrap these functions with
 * `runWithLoggingAndValidation`; the logic lives here so `user.service.ts`
 * does not grow.
 */

import type { UserModel } from '@repo/db';
import { PermissionEnum, ServiceErrorCode, UserBanInputSchema } from '@repo/schemas';
import { z } from 'zod';
import type { Actor, ServiceContext } from '../../types';
import { ServiceError } from '../../types';
import { hasPermission } from '../../utils/permission';
import { withServiceTransaction } from '../../utils/transaction';
import { changedBanFields, lockBanState, type UserBanOutcome } from './user.ban-changes';
import { assertNotLastSuperAdmin, CANNOT_BAN_LAST_SUPER_ADMIN } from './user.last-super-admin';
import {
    assertCanActOnPrivilegedTarget,
    assertLiveUser,
    type ReadTargetPermissions,
    TargetUserIdSchema
} from './user.privileged-target';
import { revokeUserSessions } from './user.session-revocation';

/** Business-rule reason for an actor trying to ban their own account. */
export const CANNOT_BAN_SELF = 'CANNOT_BAN_SELF';

/** Validation schema of `UserService.banUser` (route params + body). */
export const UserBanServiceInputSchema = UserBanInputSchema.extend({
    userId: TargetUserIdSchema
});

/** Validation schema of `UserService.unbanUser`. */
export const UserUnbanServiceInputSchema = z.object({ userId: TargetUserIdSchema }).strict();

/** Validated input of {@link executeBanUser}. */
export type UserBanServiceInput = z.infer<typeof UserBanServiceInputSchema>;

/** Validated input of {@link executeUnbanUser}. */
export type UserUnbanServiceInput = z.infer<typeof UserUnbanServiceInputSchema>;

/**
 * Refuses an actor without `USER_BLOCK`. Runs before input validation so the
 * route answers 403 before 400 (error-contract order).
 *
 * @param input - `{ actor }`
 * @throws ServiceError FORBIDDEN without `USER_BLOCK`.
 */
export const assertCanBlockUsers = ({ actor }: { readonly actor: Actor }): void => {
    if (!hasPermission(actor, PermissionEnum.USER_BLOCK)) {
        throw new ServiceError(
            ServiceErrorCode.FORBIDDEN,
            'FORBIDDEN: Requires USER_BLOCK permission to ban or unban users'
        );
    }
};

/** Input of {@link executeBanUser}. RO-RO. */
export interface ExecuteBanUserInput {
    readonly model: UserModel;
    readonly actor: Actor;
    readonly input: UserBanServiceInput;
    /** Reads the target's effective permissions (D-10). */
    readonly readTargetPermissions: ReadTargetPermissions;
    /** Caller context; a supplied `tx` is joined instead of opening one. */
    readonly ctx?: ServiceContext;
}

/**
 * Bans a user and revokes every session of that user in one transaction.
 *
 * Idempotent: banning an already banned user updates reason and expiry and
 * revokes again. Order of refusals after validation: NOT_FOUND (missing or
 * deleted user), then VALIDATION_ERROR reason {@link CANNOT_BAN_SELF}, then
 * FORBIDDEN reason `TARGET_REQUIRES_USER_BLOCK_PRIVILEGED`, then VALIDATION_ERROR
 * reason `CANNOT_BAN_LAST_SUPER_ADMIN`, decided inside the transaction (HOS-4437).
 *
 * @param params - {@link ExecuteBanUserInput}
 * @returns The ban state, how many valid sessions were closed and which columns changed.
 * @throws ServiceError NOT_FOUND, VALIDATION_ERROR (`CANNOT_BAN_SELF`, `CANNOT_BAN_LAST_SUPER_ADMIN`) or
 *   FORBIDDEN (`TARGET_REQUIRES_USER_BLOCK_PRIVILEGED`). Any
 *   revocation failure propagates, rolling the transaction back.
 */
export const executeBanUser = async ({
    model,
    actor,
    input,
    readTargetPermissions,
    ctx
}: ExecuteBanUserInput): Promise<UserBanOutcome> => {
    const { userId, reason, expiresAt } = input;
    await assertLiveUser({ model, userId, ctx });
    if (actor.id === userId) {
        throw new ServiceError(
            ServiceErrorCode.VALIDATION_ERROR,
            'An actor cannot ban their own account',
            { reason: CANNOT_BAN_SELF },
            CANNOT_BAN_SELF
        );
    }
    await assertCanActOnPrivilegedTarget({ actor, userId, readTargetPermissions, ctx });
    const banExpires = expiresAt ? new Date(expiresAt) : null;

    const run = async (txCtx: ServiceContext): Promise<UserBanOutcome> => {
        // biome-ignore lint/style/noNonNullAssertion: both branches below pass a context with tx
        const tx = txCtx.tx!;
        await assertNotLastSuperAdmin({ tx, userId, reason: CANNOT_BAN_LAST_SUPER_ADMIN });
        const before = await lockBanState({ tx, userId });
        const after = await model.update(
            { id: userId },
            { banned: true, banReason: reason, banExpires },
            tx
        );
        const { revokedCount } = await revokeUserSessions({ userId, tx });
        return {
            userId,
            banned: true,
            banExpires,
            revokedSessionCount: revokedCount,
            changedFields: changedBanFields({ before, after })
        };
    };

    return ctx?.tx ? run(ctx) : withServiceTransaction(run, ctx);
};

/** Input of {@link executeUnbanUser}. RO-RO. */
export interface ExecuteUnbanUserInput {
    readonly model: UserModel;
    readonly actor: Actor;
    readonly input: UserUnbanServiceInput;
    /** Reads the target's effective permissions (D-10). */
    readonly readTargetPermissions: ReadTargetPermissions;
    readonly ctx?: ServiceContext;
}

/**
 * Lifts a ban: clears `banned`, `ban_reason` and `ban_expires`. Never touches
 * sessions (a banned user has none left, and unbanning creates none).
 *
 * @param params - {@link ExecuteUnbanUserInput}
 * @returns The cleared ban state, with `revokedSessionCount: 0`, and which columns changed.
 * @throws ServiceError NOT_FOUND for a missing or deleted user, FORBIDDEN
 *   (`TARGET_REQUIRES_USER_BLOCK_PRIVILEGED`) for a privileged target.
 */
export const executeUnbanUser = async ({
    model,
    actor,
    input,
    readTargetPermissions,
    ctx
}: ExecuteUnbanUserInput): Promise<UserBanOutcome> => {
    const { userId } = input;
    await assertLiveUser({ model, userId, ctx });
    await assertCanActOnPrivilegedTarget({ actor, userId, readTargetPermissions, ctx });

    const run = async (txCtx: ServiceContext): Promise<UserBanOutcome> => {
        // biome-ignore lint/style/noNonNullAssertion: both branches below pass a context with tx
        const tx = txCtx.tx!;
        const before = await lockBanState({ tx, userId });
        const after = await model.update(
            { id: userId },
            { banned: false, banReason: null, banExpires: null },
            tx
        );
        return {
            userId,
            banned: false,
            banExpires: null,
            revokedSessionCount: 0,
            changedFields: changedBanFields({ before, after })
        };
    };

    return ctx?.tx ? run(ctx) : withServiceTransaction(run, ctx);
};
