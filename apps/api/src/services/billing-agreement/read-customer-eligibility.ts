import {
    accountAccessGrantModel,
    and,
    eq,
    getDb,
    isNull,
    partnerApplicationModel,
    partners
} from '@repo/db';
import {
    AdminAgreementEligibilityResponseSchema,
    ServiceErrorCode,
    VerticalEnum
} from '@repo/schemas';
import {
    type Actor,
    assertNotOwnAgreement,
    classifyAgreementOfferBlockers,
    findAgreementBlockers,
    isAccountUnclaimed,
    isAccountUsable,
    readAgreementPublicationBlock,
    readCustomerOpenAgreements,
    ServiceError
} from '@repo/service-core';
import { getClock } from '../../utils/clock.js';

/** Reads eligibility before a payment method or plan has been chosen, without writes. */
export async function readAgreementCustomerEligibility(input: {
    readonly userId: string;
    readonly actor: Actor;
}) {
    const db = getDb();
    const account = await accountAccessGrantModel.findAccountById({ id: input.userId }, db);
    if (!account) throw new ServiceError(ServiceErrorCode.NOT_FOUND, 'Customer not found');
    assertNotOwnAgreement({ actor: input.actor, customerUserId: account.id });
    if (!isAccountUsable({ account, now: getClock().clock.now() })) {
        throw new ServiceError(
            ServiceErrorCode.VALIDATION_ERROR,
            'Agreement customer unavailable',
            undefined,
            'AGREEMENT_CUSTOMER_UNAVAILABLE'
        );
    }
    const verticals = Object.values(VerticalEnum);
    const { warnings, blocking } = await classifyAgreementOfferBlockers({
        db,
        lineVerticals: verticals,
        rows: await findAgreementBlockers({
            userId: input.userId,
            verticals,
            includeTouristIfVip: false,
            at: 'OFFER',
            paymentMethod: 'CARD'
        })
    });
    const open = await readCustomerOpenAgreements({ customerUserId: input.userId });
    const current = open.find((row) => row.status === 'OFFERED') ?? open[0];
    const [partner] = await db
        .select({ id: partners.id })
        .from(partners)
        .where(and(eq(partners.ownerUserId, input.userId), isNull(partners.deletedAt)))
        .limit(1);
    return AdminAgreementEligibilityResponseSchema.parse({
        accountLocale: await partnerApplicationModel.readAccountLocaleByUserId({
            tx: db,
            userId: input.userId
        }),
        claimed: !isAccountUnclaimed({ account }),
        hasPartnerProfile: Boolean(partner),
        warnings,
        blocking,
        publicationBlock: await readAgreementPublicationBlock({
            tx: db,
            userId: input.userId,
            now: getClock().clock.now()
        }),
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
