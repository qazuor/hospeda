/**
 * The checks of `POST /` that refuse an offer (AC-1.3 to AC-1.9, AC-18.6), shared by the offer and
 * by the replacement of a pending one (M4, AC-8.15), so both name the same reason in one order.
 *
 * @module services/billing/agreement/assert-agreement-offerable
 */
import { accountAccessGrantModel, type DrizzleClient, subscriptionModel } from '@repo/db';
import { type AgreementVersionTerms, ServiceErrorCode } from '@repo/schemas';
import { ServiceError } from '../../../types';
import { isAccountUsable } from '../../accountAccess/account-access.policy';
import {
    agreementAlreadyLive,
    agreementAlreadyOffered,
    agreementCustomerUnavailable,
    agreementPreviousNotEnded
} from './agreement-errors.ts';
import type { AgreementOfferWarning } from './classify-agreement-offer-warnings.ts';
import { openAgreementRefusals } from './open-agreement-refusals.ts';
import { readCustomerOpenAgreements } from './read-customer-open-agreements.ts';
import { assertAgreementTermsValid, validateAgreementTerms } from './validate-agreement-terms.ts';

/**
 * Reads the account AFTER its lock, so a ban or a closure that committed while the act waited
 * is seen here (AC-18.6, AC-18.9).
 */
async function assertCustomerAvailable(input: {
    readonly tx: DrizzleClient;
    readonly userId: string;
    readonly now: Date;
}): Promise<void> {
    const account = await accountAccessGrantModel.findAccountById({ id: input.userId }, input.tx);
    if (!account) throw new ServiceError(ServiceErrorCode.NOT_FOUND, 'Customer not found');
    if (!isAccountUsable({ account, now: input.now })) throw agreementCustomerUnavailable();
}

/** Refuses a second agreement (AC-1.4, D34) with the first reason the preview lists. */
async function assertNoAgreementInTheWay(input: {
    readonly tx: DrizzleClient;
    readonly customerUserId: string;
    readonly paymentMethod: 'CARD' | 'MANUAL';
    readonly replacingAgreementId?: string;
}): Promise<void> {
    const open = await readCustomerOpenAgreements(input);
    const [refusal] = openAgreementRefusals({
        open: open.filter(({ agreementId }) => agreementId !== input.replacingAgreementId),
        paymentMethod: input.paymentMethod
    });
    if (!refusal) return;
    if (refusal.code === 'AGREEMENT_PREVIOUS_NOT_ENDED')
        throw agreementPreviousNotEnded(refusal.params);
    if (refusal.code === 'AGREEMENT_ALREADY_OFFERED') throw agreementAlreadyOffered(refusal.params);
    throw agreementAlreadyLive(refusal.params);
}

/**
 * Throws the first refusal of an offer: the customer, the other agreements, the terms and then the
 * hard blockers. Titles that only have to be settled before activation come back as warnings.
 *
 * @param input.tx - The act's transaction, which holds its locks
 * @param input.replacing - The offer being replaced: neither its agreement nor the children of its
 *   live payer are in the way
 */
export async function assertAgreementOfferable(input: {
    readonly tx: DrizzleClient;
    readonly customerUserId: string;
    readonly terms: AgreementVersionTerms;
    readonly now: Date;
    readonly replacing?: { readonly agreementId: string; readonly versionId: string };
}): Promise<{ readonly warnings: readonly AgreementOfferWarning[] }> {
    const { tx, customerUserId, terms, now, replacing } = input;
    await assertCustomerAvailable({ tx, userId: customerUserId, now });
    await assertNoAgreementInTheWay({
        tx,
        customerUserId,
        paymentMethod: terms.paymentMethod,
        replacingAgreementId: replacing?.agreementId
    });
    const validated = await validateAgreementTerms({
        tx,
        customerUserId,
        terms,
        at: 'OFFER',
        replacingVersionId: replacing?.versionId
    });
    assertAgreementTermsValid(validated);
    return { warnings: validated.warnings };
}

/**
 * Re-reads the declined attempts under a MANUAL offer's lock: one that appeared after the provider
 * was asked may still charge, so the offer waits (as the card authorize does).
 *
 * @throws {ServiceError} 409 `PREVIOUS_ATTEMPT_CLOSING`
 */
export async function assertNoUnclosedAttempt(input: {
    readonly tx: DrizzleClient;
    readonly userId: string;
    readonly verticals: readonly string[];
    readonly confirmedDeclinedIds: readonly string[];
}): Promise<void> {
    const declined = await subscriptionModel.findDeclinedWithProviderLinks(input);
    if (declined.some(({ subscription }) => !input.confirmedDeclinedIds.includes(subscription.id)))
        throw new ServiceError(
            ServiceErrorCode.ALREADY_EXISTS,
            'Previous attempt is closing; try again in a few minutes',
            undefined,
            'PREVIOUS_ATTEMPT_CLOSING'
        );
}
