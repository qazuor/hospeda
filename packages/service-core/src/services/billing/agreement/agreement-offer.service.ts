import type { Clock } from '@repo/billing-verticals-contract';
import {
    accountAccessGrantModel,
    agreementModel,
    type DrizzleClient,
    getDb,
    subscriptionModel
} from '@repo/db';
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
import { closeDeclinedAttempts } from '../subscription/close-declined-attempts';
import type { StartSubscriptionPorts } from '../subscription/start-subscription.service';
import {
    agreementAlreadyLive,
    agreementAlreadyOffered,
    agreementCustomerExists,
    agreementCustomerUnavailable,
    agreementPreviousNotEnded,
    agreementStaffForbidden
} from './agreement-errors.ts';
import { assertNotOwnAgreement } from './assert-agreement-staff-access.ts';
import { issueManualAgreementPayer } from './issue-manual-agreement-payer.ts';
import { lockCustomerRow } from './lock-customer-row.ts';
import { openAgreementRefusals } from './open-agreement-refusals.ts';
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
    /** The parsed `NEW` customer: the email is already normalized by the request schema. */
    readonly data: NewAgreementCustomer;
    readonly now: Date;
}) => Promise<
    | { readonly userId: string }
    | { readonly conflict: 'ACCOUNT_EXISTS'; readonly userId: string | null }
>;

/**
 * What the offer needs from outside. The provider and the notice close the declined card attempts
 * of a MANUAL offer's customer; the offer itself never creates anything at the provider.
 */
export interface AgreementOfferPorts
    extends Pick<StartSubscriptionPorts, 'provider' | 'beforeCancelNotice'> {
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

/** Refuses a second agreement (AC-1.4, D34) with the first reason the preview lists. */
async function assertNoAgreementInTheWay(input: {
    readonly tx: DrizzleClient;
    readonly customerUserId: string;
    readonly paymentMethod: 'CARD' | 'MANUAL';
}): Promise<void> {
    const open = await readCustomerOpenAgreements(input);
    const [refusal] = openAgreementRefusals({ open, paymentMethod: input.paymentMethod });
    if (!refusal) return;
    if (refusal.code === 'AGREEMENT_PREVIOUS_NOT_ENDED')
        throw agreementPreviousNotEnded(refusal.params);
    if (refusal.code === 'AGREEMENT_ALREADY_OFFERED') throw agreementAlreadyOffered(refusal.params);
    throw agreementAlreadyLive(refusal.params);
}

/**
 * Re-reads the declined attempts under the offer's lock: one that appeared after the provider was
 * asked may still charge, so the offer waits (as the card authorize does).
 */
async function assertNoUnclosedAttempt(input: {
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

/**
 * A raw query error carries its bound parameters, the new customer's email among them: of a
 * database failure only the SQLSTATE travels on. Every other error is rethrown as it came.
 */
function mapAccountCreationError(error: unknown): never {
    const cause = extractPostgresErrorCause(error);
    if (cause || (error instanceof Error && 'params' in error))
        throw new ServiceError(
            ServiceErrorCode.INTERNAL_ERROR,
            `Agreement customer account query failed (sqlstate: ${cause?.code ?? 'unknown'})`,
            undefined,
            'AGREEMENT_ACCOUNT_WRITE_FAILED'
        );
    throw error;
}

/**
 * Creates the unclaimed account of a `NEW` customer inside the offer's transaction (D47). A taken
 * email refuses the whole offer with the id alone: the server never carries on with the existing
 * account, whose subscriptions could change what may be offered.
 */
async function createNewCustomer(input: {
    readonly tx: DrizzleClient;
    readonly actor: Actor;
    readonly customer: NewAgreementCustomer;
    readonly now: Date;
    readonly createCustomerAccount: CreateAgreementCustomerAccount;
}): Promise<string> {
    const { tx, actor, customer, now, createCustomerAccount } = input;
    const account = await createCustomerAccount({
        tx,
        operatorId: actor.id,
        data: customer,
        now
    }).catch(mapAccountCreationError);
    if ('conflict' in account) throw agreementCustomerExists({ userId: account.userId });
    assertNotOwnAgreement({ actor, customerUserId: account.userId });
    return account.userId;
}

/** Turns the lost race on the `OFFERED` index into the refusal of the ordinary check. */
async function mapOfferWriteError(input: {
    readonly error: unknown;
    /** `null` for a new customer, whose account no other offer can see. */
    readonly customerUserId: string | null;
}): Promise<never> {
    const { error, customerUserId } = input;
    const cause = extractPostgresErrorCause(error);
    if (customerUserId === null || cause?.code !== '23505') throw error;
    if (cause.constraint !== ONE_OFFERED_INDEX) throw error;
    // The offer's transaction is already rolled back: this reads what the winner committed.
    const open = await readCustomerOpenAgreements({ customerUserId });
    const winner = open.find(({ status }) => status === 'OFFERED');
    // The winner may be withdrawn or accepted by now: the refusal is the same, naming nothing.
    throw agreementAlreadyOffered(winner && { existingAgreementId: winner.agreementId });
}

/**
 * Offers an agreement (AG1, AV1; US-1, US-12): one transaction writes the agreement, its
 * `INITIAL` version, its lines and its free items, or nothing at all. For a `NEW` customer the
 * same transaction first creates the unclaimed account (D47), and no account mail leaves.
 *
 * A CARD offer writes no subscription (the customer's authorization does, AC-3.2) and sends no
 * mail. A MANUAL one also writes the payer, its children and the first installment, with the
 * staff and customer mails, through {@link issueManualAgreementPayer} (D28): it runs here the
 * checks CARD runs at authorize, and creates nothing at the provider.
 *
 * It never reads the paid-signups freeze (D36) nor the payment methods of a plan version (D27).
 * The route that exposes it audits the act as {@link AGREEMENT_OFFER_ACTION}, like every other
 * administrative action.
 *
 * @param input.actor - The staff member; needs `BILLING_MANAGE_AGREEMENTS`
 * @param input.request - Body of `POST /`
 * @param ports - Clock, account creation of a new customer, and the declined-attempt closing
 * @returns The new agreement and version ids
 * @throws ServiceError 403 without the permission or for the actor's own account; 404 for an
 *   unknown customer; 422 `AGREEMENT_CUSTOMER_UNAVAILABLE` or a term problem; 409
 *   `AGREEMENT_ALREADY_OFFERED`, `AGREEMENT_ALREADY_LIVE`, `AGREEMENT_CUSTOMER_EXISTS` or a
 *   blocked vertical; MANUAL also 409 `AGREEMENT_PREVIOUS_NOT_ENDED` or
 *   `PREVIOUS_ATTEMPT_CLOSING`; `CONFIGURATION_ERROR` for a new customer without the account port;
 *   `INTERNAL_ERROR` without customer data when creating that account fails in the database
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
    const existingUserId = customer.kind === 'EXISTING' ? customer.userId : null;
    if (existingUserId !== null) assertNotOwnAgreement({ actor, customerUserId: existingUserId });
    else if (typeof ports.createCustomerAccount !== 'function')
        throw new ServiceError(
            ServiceErrorCode.CONFIGURATION_ERROR,
            'Offering to a new customer needs the account creation port'
        );
    const manual = terms.paymentMethod === 'MANUAL';
    const verticals = terms.lines.map(({ vertical }) => vertical);
    // It calls the provider, so it runs before the transaction: never under a lock.
    const confirmedDeclinedIds =
        manual && existingUserId !== null
            ? await closeDeclinedAttempts({ userId: existingUserId, verticals }, ports)
            : [];
    try {
        return await getDb().transaction(async (tx) => {
            if (existingUserId !== null) await lockCustomerRow({ tx, userId: existingUserId });
            // Read under the lock: a timed ban may have ended while the offer waited.
            const now = ports.clock.now();
            // A new account is a row of this transaction: nothing to lock or to check yet.
            const customerUserId =
                customer.kind === 'NEW'
                    ? await createNewCustomer({
                          tx,
                          actor,
                          customer,
                          now,
                          createCustomerAccount: ports.createCustomerAccount
                      })
                    : customer.userId;
            await assertCustomerAvailable({ tx, userId: customerUserId, now });
            await assertNoAgreementInTheWay({
                tx,
                customerUserId,
                paymentMethod: terms.paymentMethod
            });
            assertAgreementTermsValid(
                await validateAgreementTerms({ tx, customerUserId, terms, at: 'OFFER' })
            );
            if (manual)
                await assertNoUnclosedAttempt({
                    tx,
                    userId: customerUserId,
                    verticals,
                    confirmedDeclinedIds
                });
            const offer = await agreementModel.insertOffer({
                tx,
                customerUserId,
                tradeName,
                internalNotes: internalNotes ?? null,
                createdBy: actor.id,
                now,
                terms
            });
            if (manual)
                await issueManualAgreementPayer({
                    tx,
                    agreement: { id: offer.agreementId, customerUserId },
                    version: { id: offer.versionId },
                    lines: terms.lines,
                    now
                });
            return offer;
        });
    } catch (error) {
        return await mapOfferWriteError({ error, customerUserId: existingUserId });
    }
}
