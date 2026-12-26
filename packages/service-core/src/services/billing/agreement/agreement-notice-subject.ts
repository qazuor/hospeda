import {
    agreementModel,
    type DrizzleClient,
    eq,
    partnerApplicationModel,
    subscriptions,
    users
} from '@repo/db';
import { type AgreementNoticeSubject, AgreementNoticeSubjectSchema } from '@repo/schemas';

/** Who an agreement notice goes to, in which language, and about what. */
export interface AgreementNoticeRead {
    /** Always the ACCOUNT of the agreement's customer, never a payer or provider email. */
    readonly recipient: { readonly userId: string; readonly email: string };
    readonly locale: 'es' | 'en' | 'pt';
    readonly subject: AgreementNoticeSubject;
}

/**
 * Reads the single subject of an agreement notice from its payer (AC-16.5): one per payer,
 * never one per child.
 *
 * It filters by no state, because some producers call it BEFORE writing the transition.
 *
 * @param input - Caller's transaction and the `ACUERDO` payer subscription.
 * @returns The recipient, locale and validated subject, or `null` when the subscription is
 *   not an agreement payer.
 */
export async function readAgreementNoticeSubject({
    tx,
    payerSubscriptionId
}: {
    readonly tx: DrizzleClient;
    readonly payerSubscriptionId: string;
}): Promise<AgreementNoticeRead | null> {
    const [payer] = await tx
        .select({
            class: subscriptions.class,
            versionId: subscriptions.agreementVersionId
        })
        .from(subscriptions)
        .where(eq(subscriptions.id, payerSubscriptionId))
        .limit(1);
    if (payer?.class !== 'ACUERDO' || !payer.versionId) return null;
    const terms = await agreementModel.findVersionWithLines({ versionId: payer.versionId, tx });
    if (!terms) return null;
    const userId = terms.agreement.customerUserId;
    const [user] = await tx
        .select({
            email: users.email,
            provisionedAt: users.provisionedAt,
            claimedAt: users.claimedAt
        })
        .from(users)
        .where(eq(users.id, userId))
        .limit(1);
    if (!user?.email) return null;
    const locale = await partnerApplicationModel.readAccountLocaleByUserId({ tx, userId });
    const complements = await agreementModel.findComplements({
        planVersionIds: terms.lines.map((line) => line.planVersionId),
        tx
    });
    const subject = AgreementNoticeSubjectSchema.parse({
        agreement: {
            tradeName: terms.agreement.tradeName,
            lines: terms.lines.map((line) => ({
                vertical: line.vertical,
                planName: line.planName,
                complements: complements
                    .filter((complement) => complement.planVersionId === line.planVersionId)
                    .map(({ slug, name, quantity }) => ({ slug, name, quantity }))
            })),
            items: terms.items.map((item) => item.text)
        },
        accountUnclaimed: user.provisionedAt !== null && user.claimedAt === null
    });
    return { recipient: { userId, email: user.email }, locale, subject };
}
