import { type DrizzleClient, getDb } from '@repo/db';
import type { Actor } from '../../../types';
import {
    agreementProviderReadFailed,
    agreementVersionAlreadyApplied,
    agreementVersionNotApplying
} from './agreement-errors.ts';
import { failAgreementVersionInTx } from './fail-agreement-version.ts';
import { mapAgreementQueryError } from './map-agreement-query-error';
import type { AgreementDecreasePorts } from './publish-agreement-decrease.service.ts';
import {
    type AgreementProviderAmount,
    readAgreementProviderAmount
} from './read-agreement-provider-amount.ts';
import { readApplyingAgreementVersion } from './read-applying-agreement-version.ts';
import {
    lockAgreementVersionForSettlement,
    openAgreementAmountDivergence,
    settleAgreementAmountConfirmation
} from './settle-agreement-amount-confirmation.ts';

/** The version was given up: the price in force stays. */
export interface AbandonAgreementVersionResult {
    readonly versionId: string;
    readonly status: 'FAILED';
}

/** The one writing transaction, decided by what the provider holds. */
async function settleAbandon(input: {
    readonly tx: DrizzleClient;
    readonly agreementId: string;
    readonly versionId: string;
    readonly payerId: string;
    readonly authorizationId: string;
    readonly actorId: string;
    readonly read: AgreementProviderAmount;
    readonly now: Date;
}): Promise<'FAILED' | 'PROMOTED' | 'NOT_APPLYING'> {
    const { tx, versionId, payerId, read, now } = input;
    const actor = { type: 'admin' as const, id: input.actorId };
    const held = await lockAgreementVersionForSettlement(input);
    const { scopeLock, version, active } = held;
    if (!held.isApplying || !version || !active) return 'NOT_APPLYING';
    if (read.amountMinor === version.amountMinor) {
        await settleAgreementAmountConfirmation({
            ...input,
            actor,
            confirmation: { outcome: 'CONFIRMED', nextChargeAt: read.nextChargeAt }
        });
        return 'PROMOTED';
    }
    await failAgreementVersionInTx({ tx, scopeLock, payerId, versionId, actor, now });
    // A third amount: the expected one reverts and staff reconciles from the mark.
    if (read.amountMinor !== active.amountMinor)
        await openAgreementAmountDivergence({
            tx,
            payerId,
            actor,
            expectedMinor: active.amountMinor,
            providerMinor: read.amountMinor
        });
    return 'FAILED';
}

/**
 * Staff gives up a price decrease left `APPLYING` and goes back to the price in force (HOS-3380,
 * AC-8.12, AC-8.18). It reads the provider first and sends nothing. The payer need not be
 * `ACTIVE`: an agreement in grace must still be abandonable. The route audits it as `ACC_28`.
 *
 * @param input.actor - The staff member; needs `BILLING_MANAGE_AGREEMENTS` and is never the customer
 * @param ports - Provider and clock
 * @throws {ServiceError} 403, 404; 409 `AGREEMENT_VERSION_NOT_APPLYING`, or
 *   `AGREEMENT_VERSION_ALREADY_APPLIED` after promoting a version the provider already charges;
 *   503 `AGREEMENT_PROVIDER_READ_FAILED`
 */
export async function abandonAgreementVersion(
    input: {
        readonly actor: Actor;
        readonly agreementId: string;
        readonly versionId: string;
    },
    ports: AgreementDecreasePorts
): Promise<AbandonAgreementVersionResult> {
    const { actor, agreementId, versionId } = input;
    const db = getDb();
    const { payerId, payer } = await readApplyingAgreementVersion({ ...input, db }).catch(
        (error: unknown) => mapAgreementQueryError(error)
    );
    const { authorizationId } = payer;
    const read = await readAgreementProviderAmount(
        { authorizationId, payerSubscriptionId: payerId },
        ports
    );
    if (!read) throw agreementProviderReadFailed();
    const outcome = await db
        .transaction((tx) =>
            settleAbandon({
                tx,
                agreementId,
                versionId,
                payerId,
                authorizationId,
                actorId: actor.id,
                read,
                now: ports.clock.now()
            })
        )
        .catch((error: unknown) => mapAgreementQueryError(error));
    if (outcome === 'NOT_APPLYING') throw agreementVersionNotApplying();
    // Thrown after the commit: inside it, the refusal would undo the promotion.
    if (outcome === 'PROMOTED') throw agreementVersionAlreadyApplied();
    return { versionId, status: 'FAILED' };
}
