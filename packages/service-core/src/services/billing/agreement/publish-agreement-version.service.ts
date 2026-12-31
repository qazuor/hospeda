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
import {
    type AgreementReplacementResult,
    replaceAgreementOffer
} from './replace-agreement-offer.service.ts';

/**
 * The single entry to publish a version of an agreement (HOS-3391, AC-8.3, AC-8.4, AC-8.10): an
 * `OFFERED` one has its offer replaced, an `ACTIVE` one may only lower its price, and a finished
 * one refuses.
 *
 * @param input.actor - The staff member; needs `BILLING_MANAGE_AGREEMENTS` and is never the customer
 * @param input.agreementId - The agreement
 * @param input.terms - Body of `POST /:id/versions`
 * @param ports - Provider, clock and the after-commit sinks of a replacement
 * @returns The published version and whether it is already in force
 * @throws {ServiceError} 403, 404, 409 `AGREEMENT_NOT_LIVE`, and the refusals of
 *   {@link replaceAgreementOffer} or {@link publishAgreementDecrease}
 */
export async function publishAgreementVersion(
    input: {
        readonly actor: Actor;
        readonly agreementId: string;
        readonly terms: AgreementVersionTerms;
    },
    ports: OfferedCardPayerClosurePorts
): Promise<AgreementReplacementResult | AgreementDecreaseResult> {
    const { agreement } = await readAgreementForVersionAct({ ...input, db: getDb() });
    if (agreement.status === 'OFFERED') return replaceAgreementOffer(input, ports);
    if (agreement.status === 'ACTIVE') return publishAgreementDecrease(input, ports);
    throw agreementNotLive();
}
