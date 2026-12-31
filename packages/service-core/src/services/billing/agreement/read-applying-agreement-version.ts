import {
    agreementBlockersReads,
    agreementModel,
    agreements,
    type DrizzleClient,
    eq,
    providerLinks,
    subscriptions
} from '@repo/db';
import type { Actor } from '../../../types';
import {
    agreementNotFound,
    agreementVersionNotApplying,
    agreementVersionNotFound
} from './agreement-errors.ts';
import {
    assertAgreementStaffAccess,
    assertNotOwnAgreement
} from './assert-agreement-staff-access.ts';

/**
 * The unlocked pre-read of `apply` and `abandon`: permission before existence, 404, never the
 * actor's own agreement, and a version still `APPLYING` under an `ACTIVE` agreement. Both acts
 * re-validate it under the locks after the provider answers.
 *
 * @returns The two versions in play and the payer with its preapproval
 * @throws {ServiceError} 403, 404 or 409 `AGREEMENT_VERSION_NOT_APPLYING`
 */
export async function readApplyingAgreementVersion(input: {
    readonly db: DrizzleClient;
    readonly actor: Actor;
    readonly agreementId: string;
    readonly versionId: string;
}) {
    const { db, actor, agreementId, versionId } = input;
    assertAgreementStaffAccess({
        actor,
        subject: { class: 'ACUERDO', payerSubscriptionId: null }
    });
    const [agreement] = await db.select().from(agreements).where(eq(agreements.id, agreementId));
    if (!agreement) throw agreementNotFound();
    assertNotOwnAgreement({ actor, customerUserId: agreement.customerUserId });
    const versions = await agreementModel.findVersions({ tx: db, agreementId });
    const version = versions.find((row) => row.id === versionId);
    if (!version) throw agreementVersionNotFound();
    const active = versions.find((row) => row.status === 'ACTIVE');
    if (version.status !== 'APPLYING' || agreement.status !== 'ACTIVE' || !active)
        throw agreementVersionNotApplying();
    const payerId = await agreementBlockersReads.findLivePayerIdForVersion({
        versionId: active.id,
        tx: db
    });
    if (!payerId) throw new Error('Active agreement without a live payer');
    const [payer] = await db
        .select({ status: subscriptions.status, authorizationId: providerLinks.providerId })
        .from(subscriptions)
        .innerJoin(providerLinks, eq(providerLinks.subscriptionId, subscriptions.id))
        .where(eq(subscriptions.id, payerId));
    if (!payer) throw new Error('Active CARD agreement payer has no authorization');
    return { version, active, payerId, payer };
}
