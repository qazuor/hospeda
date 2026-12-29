import { agreementPeriodEnd } from '../../billing/agreement/manual-agreement-calendar';
import { billingPeriodEnd } from '../../billing/subscription/billing-period-end';
import { IntegrationFactUndecidedError } from '../integration-relay.errors';
import type {
    IntegrationEventDraft,
    IntegrationFact,
    IntegrationTranslator
} from '../integration-translator.types';
import { readCreditContext, readPaymentAmount } from './billing-credit';
import { buildPlanRef, cycleMonthsOf } from './billing-values';
import { factDate, factString } from './fact-values';
import type { IntegrationPaymentRef } from './integration-billing-read-port';
import type { IntegrationReadPort } from './integration-read-port';

/** What a credit sold: its plan (a `PRINCIPAL`), its addon (a `COMPLEMENTO`) or an agreement. */
interface CreditTerms {
    readonly plan: ReturnType<typeof buildPlanRef> | null;
    readonly addonInstanceId: string | null;
    readonly cycleMonths: number;
    /** The list price of the period: what a manual payment, which stores none, paid. */
    readonly listAmount: number;
    /** The agreement's method, `null` when the credit is not an agreement payer's. */
    readonly agreementPaymentMethod: 'CARD' | 'MANUAL' | null;
}

/** Reads the plan or addon a credit of `subscriptionId` sold for its period. */
async function readCreditTerms(input: {
    readonly read: IntegrationReadPort;
    readonly fact: IntegrationFact;
    readonly subscriptionId: string;
    readonly subscriptionClass: string;
    readonly periodStart: Date;
}): Promise<CreditTerms> {
    const { read, fact } = input;
    if (input.subscriptionClass === 'COMPLEMENTO') {
        const addon = await read.readComplementAddon({
            subscriptionId: input.subscriptionId,
            asOfFactId: fact.id
        });
        if (!addon?.cycle) {
            throw new IntegrationFactUndecidedError({
                code: 'COMPLEMENT_WITHOUT_PERIODIC_ADDON',
                detail: `credit ${fact.rowId}`
            });
        }
        return {
            plan: null,
            addonInstanceId: addon.addonInstanceId,
            cycleMonths: cycleMonthsOf({ cycle: addon.cycle }),
            listAmount: addon.price,
            agreementPaymentMethod: null
        };
    }
    if (input.subscriptionClass === 'ACUERDO') {
        const terms = await read.readAgreementVersionTerms({
            subscriptionId: input.subscriptionId
        });
        if (!terms) {
            throw new IntegrationFactUndecidedError({
                code: 'CREDIT_WITHOUT_PLAN_OPTION',
                detail: `credit ${fact.rowId}`
            });
        }
        return {
            plan: null,
            addonInstanceId: null,
            cycleMonths: cycleMonthsOf({ cycle: terms.cycle }),
            listAmount: terms.amountMinor,
            agreementPaymentMethod: terms.paymentMethod
        };
    }
    // The option that governed THIS period (HOS-2345), not the subscription's current
    // one: a later S38 change does not rewrite what an earlier period was sold at.
    const anchor = await read.readAnchorAt({
        subscriptionId: input.subscriptionId,
        at: input.periodStart
    });
    const option = anchor ? await read.readPlanOption({ ...anchor, asOfFactId: fact.id }) : null;
    if (!option) {
        throw new IntegrationFactUndecidedError({
            code: 'CREDIT_WITHOUT_PLAN_OPTION',
            detail: `credit ${fact.rowId}`
        });
    }
    const plan = buildPlanRef({ option });
    return {
        plan,
        addonInstanceId: null,
        cycleMonths: plan.cycleMonths,
        listAmount: option.amount,
        agreementPaymentMethod: null
    };
}

/**
 * Translates a `covered_period` fact (HOS-2780 spec 7.3, 7.5; contract v1 events 9
 * and 10).
 *
 * - INSERT → `payment.credited`, at `credited_at`. A covered period exists only for
 *   real money (a CHECK forces exactly one of `payment_id` / `manual_payment_id`;
 *   courtesy grants, permanent grants and promos live in their own tables and are
 *   never captured), so no courtesy, grant or promo ever reaches this (AC-8).
 * - `released_at` set → `payment.released`, at `released_at`. Reason `refund`: the
 *   only two writers of `released_at` are refund paths (`apply-executed-refund` and
 *   `settle-external-refund`); `reimputed` is unused in v1 (D-7).
 *
 * `payment.credited` fields:
 * - `creditId` = the covered period id; `sequence` per spec 7.5 over the chain;
 *   `kind` is always `period` (D-4, guarded by the AC-11b tripwire).
 * - `source`: `card` for a provider payment, `manual` for a manual one.
 * - `chargedAmountMinor`: the provider payment's amount (what was really charged,
 *   promos included, AC-9); for a manual payment, which stores no amount, the list
 *   amount of the period's billing option (AC-10).
 * - `plan`: the `PlanRef` of the option that governed the period (list prices as of
 *   the fact, spec 7.4), null for a `COMPLEMENTO`, whose `addonInstanceId` is set.
 * - `periodEnd` = `periodStart` + the cycle's months (`billingPeriodEnd`).
 *
 * A `LAPIDA` never has a covered period (P1 skips it); one would emit nothing.
 */
export const translateCoveredPeriodFact: IntegrationTranslator<IntegrationReadPort> = async ({
    fact,
    read
}) => {
    const creditId = fact.rowId;
    const subscriptionId = factString({ row: fact.new, column: 'subscription_id' });
    const periodStart = factDate({ row: fact.new, column: 'period_start' });
    const creditedAt = factDate({ row: fact.new, column: 'credited_at' });
    if (subscriptionId === null || periodStart === null || creditedAt === null) return [];
    const releasedAt = factDate({ row: fact.new, column: 'released_at' });
    const releasedNow =
        releasedAt !== null &&
        (fact.op === 'INSERT' || factDate({ row: fact.old, column: 'released_at' }) === null);
    if (fact.op === 'UPDATE' && !releasedNow) return [];

    const context = await readCreditContext({ read, subscriptionId, periodStart });
    if (!context) return [];
    const { subject, chainId, sequence } = context;
    const drafts: IntegrationEventDraft[] = [];

    if (fact.op === 'INSERT') {
        const payment: IntegrationPaymentRef = {
            paymentId: factString({ row: fact.new, column: 'payment_id' }),
            manualPaymentId: factString({ row: fact.new, column: 'manual_payment_id' })
        };
        const terms = await readCreditTerms({
            read,
            fact,
            subscriptionId,
            subscriptionClass: context.subscription.class,
            periodStart
        });
        const chargedAmountMinor = payment.paymentId
            ? await readPaymentAmount({
                  read,
                  payment,
                  anchor: { subscriptionId, periodStart },
                  asOfFactId: fact.id
              })
            : terms.listAmount;
        const { periodEnd } =
            terms.agreementPaymentMethod === null
                ? billingPeriodEnd({ periodStart, everyMonths: terms.cycleMonths })
                : agreementPeriodEnd({
                      paymentMethod: terms.agreementPaymentMethod,
                      cycleMonths: terms.cycleMonths,
                      periodStart
                  });
        drafts.push({
            type: 'payment.credited',
            occurredAt: creditedAt,
            subject,
            naturalKey: `payment.credited:${creditId}`,
            data: {
                creditId,
                paymentId: payment.paymentId,
                manualPaymentId: payment.manualPaymentId,
                source: payment.paymentId ? 'card' : 'manual',
                subscriptionId,
                chainId,
                subscriptionClass: context.subscription.class as
                    | 'PRINCIPAL'
                    | 'COMPLEMENTO'
                    | 'ACUERDO',
                sequence,
                kind: 'period',
                periodStart: periodStart.toISOString(),
                periodEnd: periodEnd.toISOString(),
                creditedAt: creditedAt.toISOString(),
                plan: terms.plan,
                addonInstanceId: terms.addonInstanceId,
                chargedAmountMinor,
                currency: 'ARS'
            }
        });
    }

    if (releasedNow && releasedAt !== null) {
        drafts.push({
            type: 'payment.released',
            occurredAt: releasedAt,
            subject,
            naturalKey: `payment.released:${creditId}`,
            data: {
                creditId,
                subscriptionId,
                chainId,
                sequence,
                reason: 'refund',
                releasedAt: releasedAt.toISOString()
            }
        });
    }
    return drafts;
};
