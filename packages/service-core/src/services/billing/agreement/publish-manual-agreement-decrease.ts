import type { Clock } from '@repo/billing-verticals-contract';
import {
    agreementBlockersReads,
    agreementModel,
    and,
    type DrizzleClient,
    eq,
    getDb,
    reconciliationInventoryModel,
    subscriptions
} from '@repo/db';
import type { AgreementVersionTerms } from '@repo/schemas';
import type { Actor } from '../../../types';
import { agreementPayerNotActive } from './agreement-errors.ts';
import { enqueueAgreementPriceDecreasedNotice } from './agreement-price-decreased-notice.ts';
import { AgreementVersionRaceError } from './agreement-version-race-error.ts';
import { readAgreementForVersionAct } from './assert-agreement-version-actor.ts';
import { assertAgreementDecreaseValid } from './classify-agreement-version-change.ts';
import { lockAgreementForDecrease } from './lock-agreement-for-decrease.ts';
import { mapAgreementQueryError } from './map-agreement-query-error';
import type { AgreementDecreaseResult } from './publish-agreement-decrease.service.ts';

/** AV5 then AV9 and the payer's pointer, under the locks, with one instant. */
async function replaceActiveVersion(input: {
    readonly tx: DrizzleClient;
    readonly agreementId: string;
    readonly actor: Actor;
    readonly terms: AgreementVersionTerms;
    readonly clock: Clock;
}): Promise<string> {
    const { tx, agreementId, actor, terms } = input;
    const { versions, active } = await lockAgreementForDecrease({ tx, agreementId, terms, actor });
    const payerId = await agreementBlockersReads.findLivePayerIdForVersion({
        versionId: active.id,
        tx
    });
    const locked = payerId
        ? await reconciliationInventoryModel.lockSubscriptionForLink({
              subscriptionId: payerId,
              tx
          })
        : null;
    // Read under the payer lock: an installment already due is charged at the amount in force.
    const now = input.clock.now();
    const payer = locked?.subscription;
    if (payer?.status !== 'ACTIVE' || !payer.nextChargeAt || payer.nextChargeAt <= now)
        throw agreementPayerNotActive();
    // MANUAL has no provider floor or cap.
    assertAgreementDecreaseValid({ next: terms, maxChargeMinor: Number.POSITIVE_INFINITY });
    // AV5 goes first: only one version of an agreement may be ACTIVE.
    if (
        !(await agreementModel.transitionVersion({
            tx,
            versionId: active.id,
            from: 'ACTIVE',
            to: 'SUPERSEDED',
            now
        }))
    )
        throw new AgreementVersionRaceError();
    const { versionId } = await agreementModel.insertVersion({
        tx,
        agreementId,
        versionNumber: Math.max(...versions.map((version) => version.versionNumber)) + 1,
        changeKind: 'DECREASE',
        status: 'ACTIVE',
        createdBy: actor.id,
        now,
        terms
    });
    const moved = await tx
        .update(subscriptions)
        .set({ agreementVersionId: versionId, updatedAt: now })
        .where(and(eq(subscriptions.id, payer.id), eq(subscriptions.agreementVersionId, active.id)))
        .returning({ id: subscriptions.id });
    if (moved.length === 0) throw new AgreementVersionRaceError();
    await enqueueAgreementPriceDecreasedNotice({
        tx,
        agreementId,
        versionId,
        oldAmountMinor: active.amountMinor,
        newAmountMinor: terms.amountMinor,
        fromChargeAt: payer.nextChargeAt
    });
    return versionId;
}

/**
 * Lowers the price of an `ACTIVE` MANUAL agreement (HOS-3421, AC-12.29, AC-12.30): one local
 * transaction, no `APPLYING` step and no provider. The next installment asks for the new amount.
 *
 * @param input.actor - The staff member; needs `BILLING_MANAGE_AGREEMENTS` and is never the customer
 * @param input.terms - The terms in force with a lower amount
 * @throws {ServiceError} 403, 404; 409 `AGREEMENT_NOT_LIVE`,
 *   `AGREEMENT_CHANGE_REQUIRES_NEW_AGREEMENT` or `AGREEMENT_PAYER_NOT_ACTIVE`; 422
 *   `AGREEMENT_VERSION_NO_CHANGE` or `AGREEMENT_AMOUNT_OUT_OF_RANGE`
 */
export async function publishManualAgreementDecrease(
    input: {
        readonly actor: Actor;
        readonly agreementId: string;
        readonly terms: AgreementVersionTerms;
    },
    ports: { readonly clock: Clock }
): Promise<AgreementDecreaseResult> {
    const { actor, agreementId } = input;
    const db = getDb();
    const { terms } = await readAgreementForVersionAct({ ...input, db });
    // The version's free items travel as query parameters: a raw database error must not leave.
    const versionId = await db
        .transaction((tx) =>
            replaceActiveVersion({ tx, agreementId, actor, terms, clock: ports.clock })
        )
        .catch((error: unknown) => mapAgreementQueryError(error));
    return { versionId, changeKind: 'DECREASE', httpStatus: 201, applied: true, status: 'ACTIVE' };
}
