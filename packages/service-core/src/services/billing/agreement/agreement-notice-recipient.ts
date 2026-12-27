import {
    accountClaimModel,
    agreements,
    type DrizzleClient,
    eq,
    partnerApplicationModel,
    users
} from '@repo/db';

/** Who an agreement mail goes to, in which language, and whether they can enter My account. */
export interface AgreementNoticeRecipient {
    readonly userId: string;
    /** Always the ACCOUNT email of the agreement's customer, never a payer or provider email. */
    readonly email: string;
    readonly locale: 'es' | 'en' | 'pt';
    /** The customer never activated the account, so the mail offers no way into My account. */
    readonly accountUnclaimed: boolean;
}

/**
 * Reads the recipient of an agreement mail when the mail is ENQUEUED (AC-18.10): the renderer
 * never queries the database, so what is true now travels in the payload.
 *
 * @param input.tx - The transaction that enqueues the mail
 * @param input.agreementId - The agreement the mail is about
 * @returns The recipient, or `null` when the agreement does not exist or its customer has no email
 */
export async function readAgreementNoticeRecipient({
    tx,
    agreementId
}: {
    readonly tx: DrizzleClient;
    readonly agreementId: string;
}): Promise<AgreementNoticeRecipient | null> {
    const [customer] = await tx
        .select({ userId: users.id, email: users.email })
        .from(agreements)
        .innerJoin(users, eq(users.id, agreements.customerUserId))
        .where(eq(agreements.id, agreementId))
        .limit(1);
    if (!customer?.email) return null;
    const { userId, email } = customer;
    const locale = await partnerApplicationModel.readAccountLocaleByUserId({ tx, userId });
    const accountUnclaimed = await accountClaimModel.isUnclaimed({ userId }, tx);
    return { userId, email, locale, accountUnclaimed };
}
