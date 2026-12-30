import { accountAccessGrantModel, eq, getDb, partnerApplicationModel, partners } from '@repo/db';
import {
    AdminAgreementEligibilityResponseSchema,
    ServiceErrorCode,
    VerticalEnum
} from '@repo/schemas';
import {
    findAgreementBlockers,
    isAccountUnclaimed,
    readCustomerOpenAgreements,
    ServiceError
} from '@repo/service-core';

/** Reads eligibility before a payment method or plan has been chosen, without writes. */
export async function readAgreementCustomerEligibility(input: { readonly userId: string }) {
    const db = getDb();
    const account = await accountAccessGrantModel.findAccountById({ id: input.userId }, db);
    if (!account) throw new ServiceError(ServiceErrorCode.NOT_FOUND, 'Customer not found');
    const blocking = await findAgreementBlockers({
        userId: input.userId,
        verticals: Object.values(VerticalEnum),
        includeTouristIfVip: false,
        at: 'OFFER',
        paymentMethod: 'CARD'
    });
    const open = await readCustomerOpenAgreements({ customerUserId: input.userId });
    const current = open.find((row) => row.status === 'OFFERED') ?? open[0];
    const [partner] = await db
        .select({ id: partners.id })
        .from(partners)
        .where(eq(partners.ownerUserId, input.userId))
        .limit(1);
    return AdminAgreementEligibilityResponseSchema.parse({
        accountLocale: await partnerApplicationModel.readAccountLocaleByUserId({
            tx: db,
            userId: input.userId
        }),
        claimed: !isAccountUnclaimed({ account }),
        hasPartnerProfile: Boolean(partner),
        blocking,
        currentAgreement: current
            ? {
                  agreementId: current.agreementId,
                  status: current.status,
                  payerStatus: current.payerStatus,
                  serviceEndsAt: current.payerServiceEndsAt?.toISOString() ?? null
              }
            : null
    });
}
