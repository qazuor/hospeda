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
 * effective-permission algebra that lives with the actor resolver.
 *
 * `UserService.banUser` / `unbanUser` wrap these functions with
 * `runWithLoggingAndValidation`; the logic lives here so `user.service.ts`
 * does not grow.
 */

import type { UserModel } from '@repo/db';
import type { UserBanResponse } from '@repo/schemas';
import { PermissionEnum, ServiceErrorCode, UserBanInputSchema } from '@repo/schemas';
import { z } from 'zod';
import type { Actor, ServiceContext } from '../../types';
import { ServiceError } from '../../types';
import { entityNotFoundError } from '../../utils/not-found';
import { hasPermission } from '../../utils/permission';
import { withServiceTransaction } from '../../utils/transaction';
import { USER_ENTITY_NAME } from '../entity-names';
import { revokeUserSessions } from './user.session-revocation';

/** Business-rule reason for an actor trying to ban their own account. */
export const CANNOT_BAN_SELF = 'CANNOT_BAN_SELF';

/** Business-rule reason for a privileged target banned without `USER_BLOCK_PRIVILEGED` (D-10). */
export const TARGET_REQUIRES_USER_BLOCK_PRIVILEGED = 'TARGET_REQUIRES_USER_BLOCK_PRIVILEGED';

/** Permissions that make a target privileged: banning it needs `USER_BLOCK_PRIVILEGED` (D-10). */
const PRIVILEGED_TARGET_PERMISSIONS: readonly PermissionEnum[] = [
    PermissionEnum.USER_BLOCK,
    PermissionEnum.USER_BLOCK_PRIVILEGED
];

/**
 * Port that reads another account's EFFECTIVE permission set (roles, overrides
 * and the SUPER_ADMIN short-circuit already applied). Supplied by the caller.
 * A failed read must throw: the ban then fails closed with an internal error.
 */
export type ReadTargetPermissions = (input: {
    readonly userId: string;
    readonly ctx?: ServiceContext;
}) => Promise<{ readonly permissions: ReadonlySet<string> }>;

/** Validation schema of `UserService.banUser` (route params + body). */
export const UserBanServiceInputSchema = UserBanInputSchema.extend({
    userId: z.string().uuid()
});

/** Validation schema of `UserService.unbanUser`. */
export const UserUnbanServiceInputSchema = z.object({ userId: z.string().uuid() }).strict();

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

/**
 * Loads the target user, refusing a missing or soft-deleted one with NOT_FOUND.
 */
const findLiveUser = async ({
    model,
    userId,
    ctx
}: {
    readonly model: UserModel;
    readonly userId: string;
    readonly ctx?: ServiceContext;
}): Promise<void> => {
    const user = await model.findById(userId, ctx?.tx);
    if (!user || user.deletedAt) {
        throw entityNotFoundError({ entityName: USER_ENTITY_NAME });
    }
};

/**
 * Refuses (D-10) banning or unbanning a target who holds `USER_BLOCK` or
 * `USER_BLOCK_PRIVILEGED` unless the actor holds `USER_BLOCK_PRIVILEGED`. The
 * target is read only when the actor lacks the permission.
 *
 * @param params - `{ actor, userId, readTargetPermissions, ctx? }`
 * @throws ServiceError FORBIDDEN, reason {@link TARGET_REQUIRES_USER_BLOCK_PRIVILEGED}.
 */
const assertCanBlockTarget = async ({
    actor,
    userId,
    readTargetPermissions,
    ctx
}: {
    readonly actor: Actor;
    readonly userId: string;
    readonly readTargetPermissions: ReadTargetPermissions;
    readonly ctx?: ServiceContext;
}): Promise<void> => {
    if (hasPermission(actor, PermissionEnum.USER_BLOCK_PRIVILEGED)) {
        return;
    }
    const { permissions } = await readTargetPermissions({ userId, ctx });
    if (PRIVILEGED_TARGET_PERMISSIONS.some((permission) => permissions.has(permission))) {
        throw new ServiceError(
            ServiceErrorCode.FORBIDDEN,
            'FORBIDDEN: Requires USER_BLOCK_PRIVILEGED to ban or unban a user who can block users',
            { reason: TARGET_REQUIRES_USER_BLOCK_PRIVILEGED },
            TARGET_REQUIRES_USER_BLOCK_PRIVILEGED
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
 * FORBIDDEN reason {@link TARGET_REQUIRES_USER_BLOCK_PRIVILEGED}.
 *
 * @param params - {@link ExecuteBanUserInput}
 * @returns The ban state and how many session rows were deleted.
 * @throws ServiceError NOT_FOUND, VALIDATION_ERROR (`CANNOT_BAN_SELF`) or
 *   FORBIDDEN (`TARGET_REQUIRES_USER_BLOCK_PRIVILEGED`). Any
 *   revocation failure propagates, rolling the transaction back.
 */
export const executeBanUser = async ({
    model,
    actor,
    input,
    readTargetPermissions,
    ctx
}: ExecuteBanUserInput): Promise<UserBanResponse> => {
    const { userId, reason, expiresAt } = input;
    await findLiveUser({ model, userId, ctx });
    if (actor.id === userId) {
        throw new ServiceError(
            ServiceErrorCode.VALIDATION_ERROR,
            'An actor cannot ban their own account',
            { reason: CANNOT_BAN_SELF },
            CANNOT_BAN_SELF
        );
    }
    await assertCanBlockTarget({ actor, userId, readTargetPermissions, ctx });
    const banExpires = expiresAt ? new Date(expiresAt) : null;

    const run = async (txCtx: ServiceContext): Promise<UserBanResponse> => {
        await model.update(
            { id: userId },
            { banned: true, banReason: reason, banExpires },
            txCtx.tx
        );
        const { revokedCount } = await revokeUserSessions({ userId, tx: txCtx.tx });
        return { userId, banned: true, banExpires, revokedSessionCount: revokedCount };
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
 * @returns The cleared ban state, with `revokedSessionCount: 0`.
 * @throws ServiceError NOT_FOUND for a missing or deleted user, FORBIDDEN
 *   (`TARGET_REQUIRES_USER_BLOCK_PRIVILEGED`) for a privileged target.
 */
export const executeUnbanUser = async ({
    model,
    actor,
    input,
    readTargetPermissions,
    ctx
}: ExecuteUnbanUserInput): Promise<UserBanResponse> => {
    const { userId } = input;
    await findLiveUser({ model, userId, ctx });
    await assertCanBlockTarget({ actor, userId, readTargetPermissions, ctx });
    await model.update(
        { id: userId },
        { banned: false, banReason: null, banExpires: null },
        ctx?.tx
    );
    return { userId, banned: false, banExpires: null, revokedSessionCount: 0 };
};
