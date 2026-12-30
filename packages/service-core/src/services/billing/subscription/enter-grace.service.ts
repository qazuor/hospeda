import type { Clock, VerticalsForBilling } from '@repo/billing-verticals-contract';
import {
    and,
    type DrizzleClient,
    eq,
    getDb,
    gte,
    inArray,
    payments,
    providerLinks,
    subscriptions
} from '@repo/db';
import { createLogger } from '@repo/logger';
import { actStartInstant, assertFreshForAct, type PaymentProvider } from '@repo/payments';
import { VerticalEnumSchema } from '@repo/schemas';
import { z } from 'zod';
import { propagatePayerTransition } from '../agreement/propagate-payer-transition';
import { resolveGraceDays } from '../agreement/resolve-authorization-terms';
import { isAgreementChild, readAgreementFactLines } from '../facts/agreement-facts';
import type { BillingFactSink } from '../facts/billing-fact-sink';
import { emitBillingFact } from '../facts/billing-fact-sink';
import { enqueueGraceStartedNotice } from './grace-started-notice';
import { isSuccessorOfPayingPredecessor } from './paying-predecessor-successor';
import { noCreditedPayments, type SubscriptionPayments } from './subscription-billing-ports';

const logger = createLogger('enter-grace');
const inputSchema = z.strictObject({ chargeId: z.string().min(1) });
const CREDITED_PAYMENT_STATUSES = [
    'SUCCEEDED',
    'PARTIALLY_REFUNDED',
    'REFUNDED',
    'CHARGED_BACK'
] as const;
const DAY_MS = 86_400_000;

/** Outcomes of applying S4 to a freshly reread rejected charge. */
export type EnterGraceResult =
    | {
          readonly outcome: 'GRACE_STARTED';
          readonly subscriptionId: string;
          readonly graceStartedAt: Date;
          readonly graceEndsAt: Date;
      }
    | { readonly outcome: 'ALREADY_IN_GRACE'; readonly subscriptionId: string }
    | {
          readonly outcome: 'NOT_APPLICABLE';
          readonly reason:
              | 'CHARGE_NOT_REJECTED'
              | 'NO_SUBSCRIPTION'
              | 'NOT_ACTIVE'
              | 'NOT_CARD_PRINCIPAL'
              | 'NO_CREDITED_PAYMENT'
              | 'NOT_CURRENT_PERIOD'
              | 'LOST_RACE';
      };

/** Ports needed by S4; `planPolicy` is registered by the API composition root. */
export interface EnterGracePorts {
    readonly provider: PaymentProvider;
    readonly clock: Clock;
    readonly payments?: SubscriptionPayments;
    readonly planPolicy?: VerticalsForBilling['planPolicy'];
    readonly billingFacts?: BillingFactSink;
}

/** Whether a payment credited at or after the rejected charge already covers its period. */
async function isPeriodPaid(input: {
    readonly db: DrizzleClient;
    readonly subscriptionId: string;
    readonly chargeCreatedAt: Date;
}): Promise<boolean> {
    const [paid] = await input.db
        .select({ id: payments.id })
        .from(payments)
        .where(
            and(
                eq(payments.subscriptionId, input.subscriptionId),
                inArray(payments.status, [...CREDITED_PAYMENT_STATUSES]),
                gte(payments.factAt, input.chargeCreatedAt)
            )
        )
        .limit(1);
    return paid !== undefined;
}

/**
 * S4: re-reads the rejected charge by id and opens grace for a paid card principal, or for a paid
 * card agreement payer and its children with the same grace clock (S45, HOS-3561).
 *
 * A credit takes the payer's row before it writes the payment, so for an agreement the period is
 * checked again under that row's lock: a retry credited meanwhile never leaves it in grace.
 *
 * A row with no credited payment of its own also enters grace when it is the
 * successor of a paying predecessor (AC:B7:4, DEC-SUB-022), read by
 * `isSuccessorOfPayingPredecessor`, the same predicate S16 uses to step aside.
 */
export async function enterGraceOnRejectedCharge(
    input: { readonly chargeId: string },
    ports: EnterGracePorts
): Promise<EnterGraceResult> {
    const value = inputSchema.parse(input);
    const act = { kind: 'decision' as const, startedAt: ports.clock.now() };
    actStartInstant({ act });
    const read = await ports.provider.readCharge({ chargeId: value.chargeId });
    const { snapshot: charge, readAt } = assertFreshForAct({ read, act });
    if (charge.status !== 'rejected')
        return { outcome: 'NOT_APPLICABLE', reason: 'CHARGE_NOT_REJECTED' };
    // A card-validation charge (RP12) belongs to no authorization, so no subscription enters grace.
    if (charge.authorizationId === null)
        return { outcome: 'NOT_APPLICABLE', reason: 'NO_SUBSCRIPTION' };

    const [row] = await getDb()
        .select({ subscription: subscriptions })
        .from(providerLinks)
        .innerJoin(subscriptions, eq(subscriptions.id, providerLinks.subscriptionId))
        .where(eq(providerLinks.providerId, charge.authorizationId))
        .limit(1);
    if (!row) return { outcome: 'NOT_APPLICABLE', reason: 'NO_SUBSCRIPTION' };
    const { subscription } = row;
    if (subscription.status === 'GRACE_PERIOD')
        return { outcome: 'ALREADY_IN_GRACE', subscriptionId: subscription.id };
    if (subscription.status !== 'ACTIVE')
        return { outcome: 'NOT_APPLICABLE', reason: 'NOT_ACTIVE' };
    const isAgreement = subscription.class === 'ACUERDO';
    if (
        (subscription.class !== 'PRINCIPAL' && !isAgreement) ||
        subscription.paymentMethod !== 'CARD'
    )
        return { outcome: 'NOT_APPLICABLE', reason: 'NOT_CARD_PRINCIPAL' };

    const paymentsPort = ports.payments ?? noCreditedPayments;
    // A row without a credited payment of its own enters grace only as the successor of a
    // paying predecessor (AC:B7:4, DEC-SUB-022); S16 reads the same predicate, so the two
    // guards stay complementary (TRANS:B:S4, TRANS:B:S16).
    if (
        !(await paymentsPort.hasCreditedPayment({ subscriptionId: subscription.id })) &&
        !(await isSuccessorOfPayingPredecessor({ subscription, payments: paymentsPort }))
    )
        return { outcome: 'NOT_APPLICABLE', reason: 'NO_CREDITED_PAYMENT' };

    const period = {
        subscriptionId: subscription.id,
        chargeCreatedAt: new Date(charge.createdAt)
    };
    if (await isPeriodPaid({ db: getDb(), ...period }))
        return { outcome: 'NOT_APPLICABLE', reason: 'NOT_CURRENT_PERIOD' };

    const graceDays = await resolveGraceDays({ subscription, tx: getDb() }, ports.planPolicy);
    const graceStartedAt = readAt;
    const graceEndsAt = new Date(graceStartedAt.getTime() + graceDays * DAY_MS);

    const started = await getDb().transaction(async (tx) => {
        if (isAgreement) {
            await tx
                .select({ id: subscriptions.id })
                .from(subscriptions)
                .where(eq(subscriptions.id, subscription.id))
                .for('update');
            if (await isPeriodPaid({ db: tx, ...period }))
                return { refused: 'NOT_CURRENT_PERIOD' as const };
        }
        const [updated] = await tx
            .update(subscriptions)
            .set({
                status: 'GRACE_PERIOD',
                graceStartedAt,
                graceEndsAt,
                updatedAt: ports.clock.now()
            })
            .where(and(eq(subscriptions.id, subscription.id), eq(subscriptions.status, 'ACTIVE')))
            .returning();
        if (!updated) return { refused: 'LOST_RACE' as const };
        if (isAgreement)
            await propagatePayerTransition({
                tx,
                payerSubscriptionId: subscription.id,
                payerPreviousStatus: 'ACTIVE',
                transition: { kind: 'GRACE_ENTERED', graceStartedAt, graceEndsAt },
                now: ports.clock.now(),
                onMismatch: 'MARK'
            });
        await enqueueGraceStartedNotice({
            tx,
            subscription: updated,
            chargeId: value.chargeId,
            graceEndsAt
        });
        return {
            refused: null,
            agreementLines: isAgreement
                ? await readAgreementFactLines({ tx, payer: updated })
                : undefined
        };
    });
    if (started.refused !== null) return { outcome: 'NOT_APPLICABLE', reason: started.refused };

    const vertical = VerticalEnumSchema.safeParse(subscription.vertical);
    const subject = started.agreementLines
        ? { subscriptionClass: 'ACUERDO' as const, ...started.agreementLines }
        : vertical.success
          ? { subscriptionClass: 'PRINCIPAL' as const, vertical: vertical.data }
          : undefined;
    if (subscription.userId && subject && !isAgreementChild(subscription))
        emitBillingFact({
            sink: ports.billingFacts,
            fact: {
                kind: 'GRACE_STARTED',
                userId: subscription.userId,
                ...subject,
                subscriptionId: subscription.id,
                actorKind: 'SYSTEM',
                occurredAt: graceStartedAt,
                graceStartedAt,
                graceEndsAt,
                daysOfGrace: graceDays
            }
        });

    logger.info(
        { subscriptionId: subscription.id },
        'Subscription entered grace after rejected charge'
    );
    return {
        outcome: 'GRACE_STARTED',
        subscriptionId: subscription.id,
        graceStartedAt,
        graceEndsAt
    };
}
