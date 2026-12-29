/**
 * The account of a new agreement customer (HOS-3349, D47): the adapter between the offer of
 * `@repo/service-core` and the account creation of this app.
 *
 * @module services/agreement-offer/create-customer-account
 */

import { accountClosureModel } from '@repo/db';
import type { CreateAgreementCustomerAccount } from '@repo/service-core';
import { createClientAccountInTx } from '../account-claim/client-account.service';

/**
 * Creates the unclaimed account inside the offer's transaction, or answers that the email is
 * taken. It sends no mail and asks for no account permission: the offer already checked
 * `BILLING_MANAGE_AGREEMENTS`.
 *
 * The email is looked up ignoring case first (AC-18.3): the unique index compares it exactly, so
 * an account stored with capitals would otherwise get a twin. A race between two new accounts is
 * still settled by that index, inside {@link createClientAccountInTx}.
 */
export const createAgreementCustomerAccount: CreateAgreementCustomerAccount = async (input) => {
    const { tx, operatorId, data, now } = input;
    const taken = await accountClosureModel.findLiveAccountIdByEmail({ tx, email: data.email });
    if (taken !== null) return { conflict: 'ACCOUNT_EXISTS', userId: taken };
    return createClientAccountInTx({ tx, operatorId, data, now });
};
