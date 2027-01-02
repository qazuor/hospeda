import { getDb } from '@repo/db';
import type { AgreementVersionTerms } from '@repo/schemas';
import type { Actor } from '../../../types';
import { agreementNotLive } from './agreement-errors.ts';
import { readAgreementForVersionAct } from './assert-agreement-version-actor.ts';
import type { OfferedCardPayerClosurePorts } from './close-offered-card-payer.ts';
import {
    type AgreementDecreaseResult,
    publishAgreementDecrease
} from './publish-agreement-decrease.service.ts';
import { publishManualAgreementDecrease } from './publish-manual-agreement-decrease.ts';
import {
    type AgreementReplacementResult,
    replaceAgreementOffer
} from './replace-agreement-offer.service.ts';

/**
 * The single entry to publish a version of an agreement (HOS-3391, AC-8.3, AC-8.4, AC-8.10): an
 * `OFFERED` one has its offer replaced, an `ACTIVE` one may only lower its price (CARD through
 * the provider, MANUAL in one local transaction), and a finished one refuses.
 *
 * @param input.actor - The staff member; needs `BILLING_MANAGE_AGREEMENTS` and is never the customer
 * @param input.agreementId - The agreement
 * @param input.terms - Terms of `POST /:id/versions`
 * @param input.replacingVersionId - The pending offer the caller saw. With it the terms replace that
 *   offer or nothing: an agreement activated meanwhile never turns them into a price decrease
 * @param ports - Provider, clock and the after-commit sinks of a replacement
 * @returns The published version and whether it is already in force
 * @throws {ServiceError} 403, 404, 409 `AGREEMENT_NOT_LIVE`, and the refusals of
 *   {@link replaceAgreementOffer}, {@link publishAgreementDecrease} or
 *   {@link publishManualAgreementDecrease}
 */
export async function publishAgreementVersion(
    input: {
        readonly actor: Actor;
        readonly agreementId: string;
        readonly terms: AgreementVersionTerms;
        readonly replacingVersionId?: string;
    },
    ports: OfferedCardPayerClosurePorts
): Promise<AgreementReplacementResult | AgreementDecreaseResult> {
    const { agreement, terms } = await readAgreementForVersionAct({ ...input, db: getDb() });
    if (input.replacingVersionId) return replaceAgreementOffer(input, ports);
    if (agreement.status === 'OFFERED') return replaceAgreementOffer(input, ports);
    if (agreement.status !== 'ACTIVE') throw agreementNotLive();
    // Each path refuses a method other than the one in force (D35).
    return terms.paymentMethod === 'MANUAL'
        ? publishManualAgreementDecrease(input, ports)
        : publishAgreementDecrease(input, ports);
}
