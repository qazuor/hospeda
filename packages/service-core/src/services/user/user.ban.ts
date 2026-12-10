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

/** Input of {@link executeBanUser}. RO-RO. */
export interface ExecuteBanUserInput {
    readonly model: UserModel;
    readonly actor: Actor;
    readonly input: UserBanServiceInput;
    /** Caller context; a supplied `tx` is joined instead of opening one. */
    readonly ctx?: ServiceContext;
}

/**
 * Bans a user and revokes every session of that user in one transaction.
 *
 * Idempotent: banning an already banned user updates reason and expiry and
 * revokes again. Order of refusals after validation: NOT_FOUND (missing or
 * deleted user), then VALIDATION_ERROR reason {@link CANNOT_BAN_SELF}.
 *
 * @param params - {@link ExecuteBanUserInput}
 * @returns The ban state and how many session rows were deleted.
 * @throws ServiceError NOT_FOUND or VALIDATION_ERROR (`CANNOT_BAN_SELF`). Any
 *   revocation failure propagates, rolling the transaction back.
 */
export const executeBanUser = async ({
    model,
    actor,
    input,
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
    readonly input: UserUnbanServiceInput;
    readonly ctx?: ServiceContext;
}

/**
 * Lifts a ban: clears `banned`, `ban_reason` and `ban_expires`. Never touches
 * sessions (a banned user has none left, and unbanning creates none).
 *
 * @param params - {@link ExecuteUnbanUserInput}
 * @returns The cleared ban state, with `revokedSessionCount: 0`.
 * @throws ServiceError NOT_FOUND for a missing or deleted user.
 */
export const executeUnbanUser = async ({
    model,
    input,
    ctx
}: ExecuteUnbanUserInput): Promise<UserBanResponse> => {
    const { userId } = input;
    await findLiveUser({ model, userId, ctx });
    await model.update(
        { id: userId },
        { banned: false, banReason: null, banExpires: null },
        ctx?.tx
    );
    return { userId, banned: false, banExpires: null, revokedSessionCount: 0 };
};
