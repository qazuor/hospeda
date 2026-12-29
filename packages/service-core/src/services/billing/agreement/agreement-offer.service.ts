import type { Clock } from '@repo/billing-verticals-contract';
import { accountAccessGrantModel, agreementModel, type DrizzleClient, getDb } from '@repo/db';
import {
    type AgreementCreateRequest,
    AgreementCreateRequestSchema,
    type AgreementCustomer,
    ServiceErrorCode
} from '@repo/schemas';
import { isAdministrativeActionPermitted } from '@repo/verticals';
import type { Actor } from '../../../types';
import { ServiceError } from '../../../types';
import { extractPostgresErrorCause } from '../../../utils/postgres-error-cause';
import { isSystemActor } from '../../../utils/system-actor';
import { isAccountUsable } from '../../accountAccess/account-access.policy';
import {
    agreementAlreadyLive,
    agreementAlreadyOffered,
    agreementCustomerUnavailable,
    agreementStaffForbidden
} from './agreement-errors.ts';
import { assertNotOwnAgreement } from './assert-agreement-staff-access.ts';
import { lockCustomerRow } from './lock-customer-row.ts';
import { readCustomerOpenAgreements } from './read-customer-open-agreements.ts';
import { assertAgreementTermsValid, validateAgreementTerms } from './validate-agreement-terms.ts';

/** The administrative action that offers an agreement (D46); its route audits under this id. */
export const AGREEMENT_OFFER_ACTION = 'ACC_28' as const;

/** The partial unique index that leaves one `OFFERED` agreement per customer. */
const ONE_OFFERED_INDEX = 'uq_agreement_one_offered_per_customer';

/** Data of a customer who has no account yet (D47). */
export type NewAgreementCustomer = Extract<AgreementCustomer, { readonly kind: 'NEW' }>;

/**
 * Creates the unclaimed account of a new customer inside the offer's transaction (D47). It is a
 * port because the account code lives in `apps/api`, which this package cannot import.
 */
export type CreateAgreementCustomerAccount = (input: {
    readonly tx: DrizzleClient;
    readonly operatorId: string;
    readonly customer: NewAgreementCustomer;
    readonly now: Date;
}) => Promise<
    | { readonly userId: string }
    | { readonly conflict: 'ACCOUNT_EXISTS'; readonly userId: string | null }
>;

/** What the offer needs from outside. */
export interface AgreementOfferPorts {
    readonly clock: Clock;
    readonly createCustomerAccount: CreateAgreementCustomerAccount;
}

/** Fails closed, before any read, for an actor without the agreements permission. */
function assertOfferPermitted(actor: Actor | undefined): asserts actor is Actor {
    if (
        !actor ||
        isSystemActor(actor) ||
        !isAdministrativeActionPermitted({
            action: AGREEMENT_OFFER_ACTION,
            actorPermissions: actor.permissions
        })
    )
        throw agreementStaffForbidden();
}

/**
 * Reads the account AFTER its lock, so a ban or a closure that committed while the offer waited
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

/**
 * Refuses a second agreement (AC-1.4). An `ACTIVE` one whose payer is already ending does not
 * refuse a CARD offer: the customer authorizes it once the old one is over (D14, AC-8.7).
 */
async function assertNoAgreementInTheWay(input: {
    readonly tx: DrizzleClient;
    readonly customerUserId: string;
}): Promise<void> {
    const open = await readCustomerOpenAgreements(input);
    const offered = open.find(({ status }) => status === 'OFFERED');
    if (offered) throw agreementAlreadyOffered({ existingAgreementId: offered.agreementId });
    const live = open.find(({ payerStatus }) => payerStatus !== 'CANCEL_SCHEDULED');
    if (live) throw agreementAlreadyLive({ existingAgreementId: live.agreementId });
}

/** Turns the lost race on the `OFFERED` index into the refusal of the ordinary check. */
async function mapOfferWriteError(input: {
    readonly error: unknown;
    readonly customerUserId: string;
}): Promise<never> {
    const { error, customerUserId } = input;
    const cause = extractPostgresErrorCause(error);
    if (cause?.code !== '23505' || cause.constraint !== ONE_OFFERED_INDEX) throw error;
    // The offer's transaction is already rolled back: this reads what the winner committed.
    const open = await readCustomerOpenAgreements({ customerUserId });
    const winner = open.find(({ status }) => status === 'OFFERED');
    // The winner may be withdrawn or accepted by now: the refusal is the same, naming nothing.
    throw agreementAlreadyOffered(winner && { existingAgreementId: winner.agreementId });
}

/**
 * Offers a CARD agreement to an existing customer (AG1, AV1; US-1): one transaction writes the
 * agreement, its `INITIAL` version, its lines and its free items, or nothing at all.
 *
 * It writes no subscription (the customer's authorization does, AC-3.2) and sends no mail. It
 * never reads the paid-signups freeze (D36) nor the payment methods of a plan version (D27).
 * The route that exposes it audits the act as {@link AGREEMENT_OFFER_ACTION}, like every other
 * administrative action.
 *
 * @param input.actor - The staff member; needs `BILLING_MANAGE_AGREEMENTS`
 * @param input.request - Body of `POST /`
 * @param ports - Clock and the account creation of a new customer
 * @returns The new agreement and version ids
 * @throws ServiceError 403 without the permission or for the actor's own account; 404 for an
 *   unknown customer; 422 `AGREEMENT_CUSTOMER_UNAVAILABLE` or a term problem; 409 `AGREEMENT_ALREADY_OFFERED`,
 *   `AGREEMENT_ALREADY_LIVE` or a blocked vertical; `INTERNAL_ERROR` for a MANUAL offer or a new
 *   customer, which no route reaches yet
 */
export async function createAgreementOffer(
    input: { readonly actor: Actor; readonly request: AgreementCreateRequest },
    ports: AgreementOfferPorts
): Promise<{ readonly agreementId: string; readonly versionId: string }> {
    const { actor } = input;
    assertOfferPermitted(actor);
    const parsed = AgreementCreateRequestSchema.safeParse(input.request);
    if (!parsed.success)
        throw new ServiceError(
            ServiceErrorCode.VALIDATION_ERROR,
            'Invalid agreement offer',
            parsed.error.issues
        );
    const { customer, tradeName, internalNotes, ...terms } = parsed.data;
    if (terms.paymentMethod !== 'CARD')
        throw new ServiceError(
            ServiceErrorCode.INTERNAL_ERROR,
            'MANUAL agreement offers are not available yet'
        );
    if (customer.kind !== 'EXISTING')
        throw new ServiceError(
            ServiceErrorCode.INTERNAL_ERROR,
            'Agreement offers to a new customer are not available yet'
        );
    const customerUserId = customer.userId;
    assertNotOwnAgreement({ actor, customerUserId });
    try {
        return await getDb().transaction(async (tx) => {
            await lockCustomerRow({ tx, userId: customerUserId });
            // Read under the lock: a timed ban may have ended while the offer waited.
            const now = ports.clock.now();
            await assertCustomerAvailable({ tx, userId: customerUserId, now });
            await assertNoAgreementInTheWay({ tx, customerUserId });
            assertAgreementTermsValid(
                await validateAgreementTerms({ tx, customerUserId, terms, at: 'OFFER' })
            );
            return agreementModel.insertOffer({
                tx,
                customerUserId,
                tradeName,
                internalNotes: internalNotes ?? null,
                createdBy: actor.id,
                now,
                terms
            });
        });
    } catch (error) {
        return await mapOfferWriteError({ error, customerUserId });
    }
}
