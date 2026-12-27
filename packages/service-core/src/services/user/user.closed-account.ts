/**
 * @file user.closed-account.ts
 *
 * A closed account does not come back (HOS-4501). Closing one replaces its mailbox and
 * name and deletes its credentials for good: restoring it, or giving it a new mailbox,
 * would leave an active account that belongs to nobody who asked for it.
 */

import { accountClosureModel, type DrizzleClient } from '@repo/db';
import { ServiceErrorCode } from '@repo/schemas';
import { ServiceError } from '../../types';

/** Business-rule reason for restoring a closed account or changing its email. */
export const ACCOUNT_CLOSED = 'ACCOUNT_CLOSED';

/**
 * Refuses a closed account.
 *
 * @param input - `{ userId, tx? }`
 * @throws ServiceError ALREADY_EXISTS (409), reason {@link ACCOUNT_CLOSED}.
 */
export const assertAccountNotClosed = async ({
    userId,
    tx
}: {
    readonly userId: string;
    readonly tx?: DrizzleClient;
}): Promise<void> => {
    if (await accountClosureModel.isClosed({ userId, tx })) {
        throw new ServiceError(
            ServiceErrorCode.ALREADY_EXISTS,
            'The account was closed and its data replaced: it cannot be restored or get a new email',
            { reason: ACCOUNT_CLOSED },
            ACCOUNT_CLOSED
        );
    }
};

/**
 * Refuses changing the email of a closed account. It locks the row first, so a closure
 * committing meanwhile is seen instead of having its pseudonym overwritten. Sending the
 * email the account already has is not a change.
 *
 * @param input - `{ userId, email, tx }`, the transaction that writes the email.
 * @throws ServiceError ALREADY_EXISTS (409), reason {@link ACCOUNT_CLOSED}.
 */
export const assertCanChangeEmail = async ({
    userId,
    email,
    tx
}: {
    readonly userId: string;
    readonly email: string;
    readonly tx: DrizzleClient;
}): Promise<void> => {
    const account = await accountClosureModel.lockAccount({ tx, userId });
    if (account?.email.toLowerCase() === email.trim().toLowerCase()) return;
    await assertAccountNotClosed({ userId, tx });
};
