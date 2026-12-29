/**
 * @file user.internal-account.ts
 *
 * The ONLY write path of `users.is_internal_account` (HOS-3026).
 *
 * An internal account is a test account the team uses for smokes in production,
 * with real payments. While it is marked:
 *
 * - the outbound integration capture and the historical backfill skip every fact
 *   it owns (extras 061, `integration_capture_owner_is_internal`);
 * - admin aggregate metrics leave it out.
 *
 * Marking is not a captured change (`is_internal_account` is not a watched column),
 * so marking an account that already published events sends nothing new, not even
 * an `account.closed`. The flag is always explicit: nothing infers it from the email.
 *
 * Gated by `MANAGE_USERS`, the permission of the admin user update itself: whoever
 * may edit the account in the admin may mark it, under the same privileged-target rule
 * (HOS-4498). `UserService.setInternalAccount`
 * wraps {@link executeSetInternalAccount} with `runWithLoggingAndValidation`.
 */

import type { UserModel } from '@repo/db';
import type { UserInternalAccountResponse } from '@repo/schemas';
import { PermissionEnum, ServiceErrorCode, UserInternalAccountInputSchema } from '@repo/schemas';
import type { z } from 'zod';
import type { Actor, ServiceContext } from '../../types';
import { ServiceError } from '../../types';
import { entityNotFoundError } from '../../utils/not-found';
import { hasPermission } from '../../utils/permission';
import { USER_ENTITY_NAME } from '../entity-names';
import {
    assertCanEditAccount,
    assertLiveUser,
    type ReadTargetPermissions,
    TargetUserIdSchema
} from './user.privileged-target';

/** Validation schema of `UserService.setInternalAccount` (route params + body). */
export const UserInternalAccountServiceInputSchema = UserInternalAccountInputSchema.extend({
    userId: TargetUserIdSchema
});

/** Validated input of {@link executeSetInternalAccount}. */
export type UserInternalAccountServiceInput = z.infer<typeof UserInternalAccountServiceInputSchema>;

/**
 * Refuses an actor without `MANAGE_USERS`. Runs before input validation so the
 * route answers 403 before 400 (error-contract order).
 *
 * @param input - `{ actor }`
 * @throws ServiceError FORBIDDEN without `MANAGE_USERS`.
 */
export const assertCanMarkInternalAccount = ({ actor }: { readonly actor: Actor }): void => {
    if (!hasPermission(actor, PermissionEnum.MANAGE_USERS)) {
        throw new ServiceError(
            ServiceErrorCode.FORBIDDEN,
            'FORBIDDEN: Requires MANAGE_USERS permission to mark an internal account'
        );
    }
};

/** Input of {@link executeSetInternalAccount}. RO-RO. */
export interface ExecuteSetInternalAccountInput {
    readonly model: UserModel;
    readonly actor: Actor;
    readonly input: UserInternalAccountServiceInput;
    /** Reads the target's effective permissions; without it only the own account is marked. */
    readonly readTargetPermissions?: ReadTargetPermissions;
    readonly ctx?: ServiceContext;
}

/**
 * Sets the internal-account flag to the requested state and records who set it
 * and when. Setting the state the account already has writes nothing and returns
 * the stored marker, so a repeated click never rewrites the audit pair.
 *
 * @param params - {@link ExecuteSetInternalAccountInput}
 * @returns The state after the call, and `changed: false` when it was a no-op.
 * @throws ServiceError NOT_FOUND for a missing or soft-deleted user, then FORBIDDEN with the
 *   reason of the privileged-target rule.
 */
export const executeSetInternalAccount = async ({
    model,
    actor,
    input,
    readTargetPermissions,
    ctx
}: ExecuteSetInternalAccountInput): Promise<UserInternalAccountResponse> => {
    const { userId } = input;
    await assertLiveUser({ model, userId, ctx });
    await assertCanEditAccount({ actor, userId, readTargetPermissions });
    const result = await model.setInternalAccount({
        userId,
        internal: input.internal,
        markedById: actor.id,
        tx: ctx?.tx
    });
    if (!result) {
        throw entityNotFoundError({ entityName: USER_ENTITY_NAME });
    }
    return { userId, ...result.marker, changed: result.changed };
};
