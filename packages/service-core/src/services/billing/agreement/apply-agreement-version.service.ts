import { getDb } from '@repo/db';
import type { Actor } from '../../../types';
import {
    agreementPayerNotActive,
    agreementProviderAmountUnexpected,
    agreementProviderReadFailed,
    agreementProviderRejectedAmount,
    agreementVersionNotApplying
} from './agreement-errors.ts';
import {
    type AgreementAmountConfirmation,
    confirmAgreementAmount
} from './confirm-agreement-amount.ts';
import { mapAgreementQueryError } from './map-agreement-query-error';
import type { AgreementDecreasePorts } from './publish-agreement-decrease.service.ts';
import { readAgreementProviderAmount } from './read-agreement-provider-amount.ts';
import { readApplyingAgreementVersion } from './read-applying-agreement-version.ts';
import { settleAgreementAmountConfirmation } from './settle-agreement-amount-confirmation.ts';

/** `APPLYING` when the outcome of a re-send is still unknown. */
export interface ApplyAgreementVersionResult {
    readonly versionId: string;
    readonly status: 'ACTIVE' | 'APPLYING';
}

/**
 * Staff applies again a price decrease left `APPLYING` (HOS-3381, AC-8.17, AC-8.18). The provider
 * is read first, without any lock: the new amount promotes; the old one is re-sent; a third one is
 * only re-sent when staff confirms the very amount the read shows. The route audits it as
 * `ACC_28`.
 *
 * @param input.actor - The staff member; needs `BILLING_MANAGE_AGREEMENTS` and is never the customer
 * @param input.confirmResendOverAmountMinor - The third amount staff accepts to overwrite
 * @param ports - Provider and clock
 * @throws {ServiceError} 403, 404; 409 `AGREEMENT_VERSION_NOT_APPLYING`,
 *   `AGREEMENT_PAYER_NOT_ACTIVE` or `AGREEMENT_PROVIDER_AMOUNT_UNEXPECTED`; 422
 *   `AGREEMENT_PROVIDER_REJECTED_AMOUNT`; 503 `AGREEMENT_PROVIDER_READ_FAILED`
 */
export async function applyAgreementVersion(
    input: {
        readonly actor: Actor;
        readonly agreementId: string;
        readonly versionId: string;
        readonly confirmResendOverAmountMinor?: number;
    },
    ports: AgreementDecreasePorts
): Promise<ApplyAgreementVersionResult> {
    const { actor, agreementId, versionId } = input;
    const db = getDb();
    const before = await readApplyingAgreementVersion({ ...input, db }).catch((error: unknown) =>
        mapAgreementQueryError(error)
    );
    const { version, active, payerId, payer } = before;
    if (payer.status !== 'ACTIVE') throw agreementPayerNotActive();
    const { authorizationId } = payer;
    const target = { authorizationId, payerSubscriptionId: payerId };
    const read = await readAgreementProviderAmount(target, ports);
    if (!read) throw agreementProviderReadFailed();

    const applied = read.amountMinor === version.amountMinor;
    let confirmation: AgreementAmountConfirmation;
    if (applied) confirmation = { outcome: 'CONFIRMED', nextChargeAt: read.nextChargeAt };
    else {
        if (
            read.amountMinor !== active.amountMinor &&
            read.amountMinor !== input.confirmResendOverAmountMinor
        )
            throw agreementProviderAmountUnexpected({ providerAmountMinor: read.amountMinor });
        confirmation = await confirmAgreementAmount(
            { ...target, amountMinor: version.amountMinor },
            ports
        );
    }

    const settled = await db
        .transaction((tx) =>
            settleAgreementAmountConfirmation({
                tx,
                agreementId,
                versionId,
                payerId,
                authorizationId,
                actor: { type: 'admin', id: actor.id },
                confirmation,
                // Once a new amount was sent, what the provider did must be recorded anyway.
                requireActivePayer: applied,
                now: ports.clock.now()
            })
        )
        .catch((error: unknown) => mapAgreementQueryError(error));
    if (settled === 'PAYER_NOT_ACTIVE') throw agreementPayerNotActive();
    if (settled === 'NOT_APPLYING') throw agreementVersionNotApplying();
    if (confirmation.outcome === 'REFUSED') throw agreementProviderRejectedAmount({ versionId });
    return { versionId, status: confirmation.outcome === 'CONFIRMED' ? 'ACTIVE' : 'APPLYING' };
}
