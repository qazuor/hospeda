import { accountAccessGrantModel, agreements, eq, getDb } from '@repo/db';
import { ServiceErrorCode } from '@repo/schemas';
import {
    type Actor,
    assertNotOwnAgreement,
    findAgreementCustomer,
    isAccountUnclaimed,
    isAccountUsable,
    mapAgreementQueryError,
    ServiceError
} from '@repo/service-core';
import { resendClaimLink } from '../account-claim/client-account.service.js';

/** Looks up a normalized email without writing or returning the address. */
export async function lookupAgreementCustomer(input: {
    readonly email: string;
    readonly now: Date;
}) {
    const account = await findAgreementCustomer({ email: input.email }).catch(
        mapAgreementQueryError
    );
    if (!account) return { found: false as const };
    return {
        found: true as const,
        userId: account.id,
        displayName: account.displayName,
        claimed: !isAccountUnclaimed({ account }),
        available: isAccountUsable({ account, now: input.now })
    };
}

/** Resolves an existing agreement before staff business rules, never exposing account data. */
export async function readAgreementForStaff(input: {
    readonly agreementId: string;
    readonly actor: Actor;
}) {
    const [agreement] = await getDb()
        .select()
        .from(agreements)
        .where(eq(agreements.id, input.agreementId));
    if (!agreement) throw new ServiceError(ServiceErrorCode.NOT_FOUND, 'Agreement not found');
    assertNotOwnAgreement({ actor: input.actor, customerUserId: agreement.customerUserId });
    return agreement;
}

/** Reuses the account claim lock and resend quiet period, including automatic invitations. */
export async function resendAgreementCustomerClaim(input: {
    readonly agreementId: string;
    readonly actor: Actor;
    readonly now: Date;
}) {
    const agreement = await readAgreementForStaff(input);
    const account = await accountAccessGrantModel.findAccountById({ id: agreement.customerUserId });
    if (!account || !isAccountUsable({ account, now: input.now })) {
        throw new ServiceError(
            ServiceErrorCode.VALIDATION_ERROR,
            'Agreement customer unavailable',
            undefined,
            'AGREEMENT_CUSTOMER_UNAVAILABLE'
        );
    }
    const sent = await resendClaimLink({ userId: agreement.customerUserId, now: input.now });
    if (!sent)
        throw new ServiceError(
            ServiceErrorCode.ALREADY_EXISTS,
            'Account already claimed',
            undefined,
            'ACCOUNT_ALREADY_CLAIMED'
        );
    return { accepted: true };
}
