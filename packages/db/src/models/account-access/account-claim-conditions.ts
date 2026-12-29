/** Conditions shared by the reads of accounts waiting for their customer. */
import { and, isNotNull, isNull, sql } from 'drizzle-orm';
import { accountClaimInvites } from '../../schemas/account-access/account_claim_invite.dbschema.ts';
import { users } from '../../schemas/user/user.dbschema.ts';

/** Condition of an account that waits for its customer. */
export const isUnclaimed = and(
    isNotNull(users.provisionedAt),
    isNull(users.claimedAt),
    isNull(users.deletedAt)
);

/** Condition of an invite sent to the email its account has now. */
export const wentToCurrentEmail = sql`lower(${accountClaimInvites.email}) = lower(${users.email})`;
