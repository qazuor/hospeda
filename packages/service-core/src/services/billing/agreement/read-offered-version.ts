import {
    agreementModel,
    agreements,
    and,
    type DrizzleClient,
    eq,
    inArray,
    LIVE_SUBSCRIPTION_STATUSES,
    subscriptions
} from '@repo/db';
import { agreementNotFound } from './agreement-errors.ts';

/**
 * The offer as it stands: the agreement that never activated and its `OFFERED` version, or `null`
 * when there is no such offer to withdraw or replace. An agreement that was ever active has none.
 *
 * @throws {ServiceError} 404 for an unknown agreement
 */
export async function readOfferedVersion(input: {
    readonly tx: DrizzleClient;
    readonly agreementId: string;
}) {
    const { tx, agreementId } = input;
    const [agreement] = await tx
        .select({ status: agreements.status, customerUserId: agreements.customerUserId })
        .from(agreements)
        .where(eq(agreements.id, agreementId));
    if (!agreement) throw agreementNotFound();
    const versions = await agreementModel.findVersions({ tx, agreementId });
    const offered = versions.find((version) => version.status === 'OFFERED');
    return {
        customerUserId: agreement.customerUserId,
        offered: agreement.status === 'OFFERED' && offered ? offered : null,
        versions
    };
}

/** The live payer of a version: at most one, by `uq_subscription_live_payer_per_version`. */
export async function readLiveVersionPayer(input: {
    readonly tx: DrizzleClient;
    readonly versionId: string;
}) {
    const [payer] = await input.tx
        .select({ id: subscriptions.id, paymentMethod: subscriptions.paymentMethod })
        .from(subscriptions)
        .where(
            and(
                eq(subscriptions.agreementVersionId, input.versionId),
                eq(subscriptions.class, 'ACUERDO'),
                inArray(subscriptions.status, [...LIVE_SUBSCRIPTION_STATUSES])
            )
        );
    return payer ?? null;
}
