import { accountAccessGrantModel, accountClosureModel, type DrizzleClient, getDb } from '@repo/db';

/** Resolves the same mailbox for lookup and preview, including banned and system accounts. */
export async function findAgreementCustomer(input: {
    readonly email: string;
    readonly tx?: DrizzleClient;
}) {
    const tx = input.tx ?? getDb();
    const id = await accountClosureModel.findLiveAccountIdByEmail({ tx, email: input.email });
    return id === null
        ? accountAccessGrantModel.findAccountByEmail({ email: input.email }, tx)
        : accountAccessGrantModel.findAccountById({ id }, tx);
}
