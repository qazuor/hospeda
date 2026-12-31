import { agreements, type DrizzleClient, eq } from '@repo/db';
import {
    type AgreementVersionTerms,
    AgreementVersionTermsSchema,
    ServiceErrorCode
} from '@repo/schemas';
import { type Actor, ServiceError } from '../../../types';
import { agreementNotFound } from './agreement-errors.ts';
import {
    assertAgreementStaffAccess,
    assertNotOwnAgreement
} from './assert-agreement-staff-access.ts';

/**
 * The preamble of every staff act on the versions of an agreement: permission before existence,
 * 404, never the actor's own agreement, and well formed terms.
 *
 * @returns The agreement as it stands (unlocked) and the parsed terms
 * @throws {ServiceError} 403, 404 or 400 `VALIDATION_ERROR`
 */
export async function readAgreementForVersionAct(input: {
    readonly db: DrizzleClient;
    readonly actor: Actor;
    readonly agreementId: string;
    readonly terms: AgreementVersionTerms;
}) {
    const { db, actor, agreementId } = input;
    assertAgreementStaffAccess({
        actor,
        subject: { class: 'ACUERDO', payerSubscriptionId: null }
    });
    const [agreement] = await db.select().from(agreements).where(eq(agreements.id, agreementId));
    if (!agreement) throw agreementNotFound();
    assertNotOwnAgreement({ actor, customerUserId: agreement.customerUserId });
    const parsed = AgreementVersionTermsSchema.safeParse(input.terms);
    if (!parsed.success)
        throw new ServiceError(
            ServiceErrorCode.VALIDATION_ERROR,
            'Invalid agreement terms',
            parsed.error.issues
        );
    return { agreement, terms: parsed.data };
}
