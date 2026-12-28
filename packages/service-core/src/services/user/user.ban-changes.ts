/**
 * @file user.ban-changes.ts
 *
 * Which ban columns a decision really changed (HOS-4166, AC-F2-8.2). Banning somebody
 * already banned, or unbanning somebody who is not, writes the row again and changes
 * nothing: the admin register has to tell that apart. Names only, never a value.
 */

import { type DrizzleClient, eq, users } from '@repo/db';
import type { UserBanResponse } from '@repo/schemas';
import { entityNotFoundError } from '../../utils/not-found';
import { USER_ENTITY_NAME } from '../entity-names';

/** Columns a ban writes and an unban clears. */
export const USER_BAN_FIELDS = ['banned', 'banReason', 'banExpires'] as const;

/** The ban columns of a user row, as a query or the user model gives them. */
export interface UserBanState {
    readonly banned?: boolean | null;
    readonly banReason?: string | null;
    readonly banExpires?: Date | null;
}

/** What banning and unbanning return: the public answer plus the columns that changed. */
export type UserBanOutcome = UserBanResponse & {
    readonly changedFields: readonly (typeof USER_BAN_FIELDS)[number][];
};

/**
 * Reads the ban columns and locks the row until `tx` ends, so what is compared is what the
 * update replaced. In a ban it runs after `assertNotLastSuperAdmin`, whose lock goes first.
 *
 * @param input - `{ tx, userId }`
 * @returns The columns before the update.
 * @throws ServiceError NOT_FOUND when the row is gone.
 */
export const lockBanState = async ({
    tx,
    userId
}: {
    readonly tx: DrizzleClient;
    readonly userId: string;
}): Promise<UserBanState> => {
    const [row] = await tx
        .select({
            banned: users.banned,
            banReason: users.banReason,
            banExpires: users.banExpires
        })
        .from(users)
        .where(eq(users.id, userId))
        .for('no key update');
    if (!row) throw entityNotFoundError({ entityName: USER_ENTITY_NAME });
    return row;
};

/**
 * Compares the ban columns before and after a decision. A null `banned` is an account that
 * was never banned, the same as `false`.
 *
 * @param input - `{ before, after }`; `after` is the row the update returned.
 * @returns The names that differ, in column order.
 * @throws ServiceError NOT_FOUND when the update found no row.
 */
export const changedBanFields = ({
    before,
    after
}: {
    readonly before: UserBanState;
    readonly after: UserBanState | null;
}): UserBanOutcome['changedFields'] => {
    if (!after) throw entityNotFoundError({ entityName: USER_ENTITY_NAME });
    const changed = {
        banned: (before.banned ?? false) !== (after.banned ?? false),
        banReason: (before.banReason ?? null) !== (after.banReason ?? null),
        banExpires: before.banExpires?.getTime() !== after.banExpires?.getTime()
    };
    return USER_BAN_FIELDS.filter((field) => changed[field]);
};
