/**
 * Who may enter whose account (HOS-354 §6.1). Pure, and by permission, never by role.
 *
 * The same function answers when somebody enters and on every request of that stay, so
 * nothing can be allowed at the door and forgotten later.
 *
 * @module services/accountAccess/account-access.policy
 */

import type { AccountAccessUser } from '@repo/db';
import { PermissionEnum } from '@repo/schemas';

/** Why an entry is refused. For logs only: the caller answers the same 404 to all of them. */
export type AccountEntryRefusal =
    | 'SELF'
    | 'SUBJECT_UNAVAILABLE'
    | 'OPERATOR_UNAVAILABLE'
    | 'WITHOUT_PERMISSION'
    | 'SUBJECT_IS_STAFF'
    | 'WITHOUT_GRANT';

/** Verdict of {@link decideAccountEntry}. */
export type AccountEntryVerdict =
    | { readonly allowed: true; readonly grantId: string | null }
    | { readonly allowed: false; readonly refusal: AccountEntryRefusal };

type AccountState = Pick<
    AccountAccessUser,
    'deletedAt' | 'banned' | 'banExpires' | 'isSystemAccount'
>;

/** Whether an account is alive: not deleted and not under an active ban. */
export function isAccountLive(input: {
    readonly account: Omit<AccountState, 'isSystemAccount'>;
    readonly now: Date;
}): boolean {
    const { account, now } = input;
    if (account.deletedAt) return false;
    return !(account.banned === true && (!account.banExpires || account.banExpires > now));
}

/**
 * Whether an account can be entered: alive, and not a system account. The system flag only
 * limits the account that is entered. It says nothing about what its holder may do, so an
 * operator is checked with {@link isAccountLive}.
 */
export function isAccountUsable(input: {
    readonly account: AccountState;
    readonly now: Date;
}): boolean {
    return !input.account.isSystemAccount && isAccountLive(input);
}

/** Whether an operator created the account and its customer has not claimed it yet (§6.7). */
export function isAccountUnclaimed(input: {
    readonly account: Pick<AccountAccessUser, 'provisionedAt' | 'claimedAt'>;
}): boolean {
    return input.account.provisionedAt !== null && input.account.claimedAt === null;
}

/**
 * A staff account is one that can open the admin panel, or one that enters other people's
 * accounts: being inside it would show whose accounts those are.
 */
export function isStaffAccount(input: {
    readonly permissions: readonly PermissionEnum[];
}): boolean {
    return (
        input.permissions.includes(PermissionEnum.ACCESS_PANEL_ADMIN) ||
        input.permissions.includes(PermissionEnum.ACCOUNT_ACT_AS)
    );
}

/**
 * Decides whether an operator may be inside an account right now.
 *
 * `ACCOUNT_ACT_AS_MANAGE` enters any live account but its own. `ACCOUNT_ACT_AS` needs a live
 * grant and never enters a staff account, not even with one.
 *
 * @param input.operator - The person, with their effective permissions.
 * @param input.subject - The account, with its effective permissions.
 * @param input.liveGrantId - The grant in force for the pair, if any.
 * @param input.now - Reference instant.
 * @returns The verdict, with the grant used (`null` for a manager).
 */
export function decideAccountEntry(input: {
    readonly operator: AccountState & {
        readonly id: string;
        readonly permissions: readonly PermissionEnum[];
    };
    readonly subject: AccountState & {
        readonly id: string;
        readonly permissions: readonly PermissionEnum[];
    };
    readonly liveGrantId: string | null;
    readonly now: Date;
}): AccountEntryVerdict {
    const { operator, subject, liveGrantId, now } = input;
    const refuse = (refusal: AccountEntryRefusal): AccountEntryVerdict => ({
        allowed: false,
        refusal
    });
    if (operator.id === subject.id) return refuse('SELF');
    if (!isAccountLive({ account: operator, now })) return refuse('OPERATOR_UNAVAILABLE');
    if (!isAccountUsable({ account: subject, now })) return refuse('SUBJECT_UNAVAILABLE');
    if (operator.permissions.includes(PermissionEnum.ACCOUNT_ACT_AS_MANAGE)) {
        return { allowed: true, grantId: null };
    }
    if (!operator.permissions.includes(PermissionEnum.ACCOUNT_ACT_AS)) {
        return refuse('WITHOUT_PERMISSION');
    }
    if (isStaffAccount({ permissions: subject.permissions })) return refuse('SUBJECT_IS_STAFF');
    if (!liveGrantId) return refuse('WITHOUT_GRANT');
    return { allowed: true, grantId: liveGrantId };
}
