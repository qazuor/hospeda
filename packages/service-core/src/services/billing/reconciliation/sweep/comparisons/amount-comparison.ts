import type { Clock } from '@repo/billing-verticals-contract';
import { getDb, type ReconciliationMarkReason } from '@repo/db';
import { createLogger } from '@repo/logger';
import type { PaymentProvider } from '@repo/payments';
import {
    actStartInstant,
    assertFreshForAct,
    confirmAuthorizationMutation,
    PaymentProviderError
} from '@repo/payments';
import {
    type AgreementAmountRetry,
    decideAgreementAmountRetry
} from '../../../agreement/agreement-amount-retry-rule.ts';
import { readAgreementAmountRetryFacts } from '../../../agreement/read-agreement-amount.ts';
import type {
    ReconciliationComparison,
    ReconciliationDivergence
} from '../reconciliation-divergence.js';
import {
    type AmountMutationDecisions,
    noAmountMutationDecisions
} from './amount-mutation-decisions.port.js';
import {
    createCutExpectedAmountPolicy,
    type ExpectedAmount,
    type ExpectedAmountPolicy
} from './expected-amount.js';

const logger = createLogger('billing-reconciliation-amount');
const AMOUNT_DIVERGENCE = 'DIVERGENCIA_DE_MONTO' as const satisfies ReconciliationMarkReason;
const DAY_MS = 86_400_000;
/** MOT:5 retry window from the transition; this is not a key in the deadlines table. */
export const AMOUNT_MUTATION_RETRY_WINDOW_MS = 3 * DAY_MS;

/** Statuses whose authorization amount is not ours to compare or correct. */
export const AMOUNT_NOT_COMPARED_STATUSES: readonly string[] = [
    'PAUSED',
    'CANCELLED',
    'ABANDONED',
    'CHARGE_DECLINED'
];

type AmountDecision = NonNullable<Awaited<ReturnType<AmountMutationDecisions['findLatest']>>>;

type ComparableAmount = Extract<ExpectedAmount, { readonly kind: 'COMPARABLE' }>;

/**
 * What the sweep does with the decided amount of an agreement payer. `NOTHING` also covers an act
 * that moved the versions after the expected amount was read: the next run compares again.
 */
async function agreementRetry(input: {
    readonly decision: AmountDecision;
    readonly expected: ComparableAmount;
    readonly shown: { readonly amountMinor: number; readonly currency: string };
}): Promise<AgreementAmountRetry> {
    const { decision, expected, shown } = input;
    const facts = decision.agreementVersionId
        ? await readAgreementAmountRetryFacts({
              tx: getDb(),
              versionId: decision.agreementVersionId
          })
        : null;
    if (!facts) return 'DIVERGENCE';
    const due =
        facts.versionStatus === 'APPLYING' ? facts.versionAmountMinor : facts.activeAmountMinor;
    if (due !== expected.amountMinor) return 'NOTHING';
    if (shown.currency !== expected.currency) return 'DIVERGENCE';
    return decideAgreementAmountRetry({ ...facts, providerAmountMinor: shown.amountMinor });
}

/**
 * Reads the decision and its version again right before sending, holding the agreement and its
 * versions only for that read: the transaction ends before the provider is called, so an abandon
 * committed meanwhile is seen and no lock is held during the call.
 */
async function isDecreaseStillApplying(input: {
    readonly subscriptionId: string;
    readonly decision: AmountDecision;
    readonly mutations: AmountMutationDecisions;
}): Promise<boolean> {
    const { subscriptionId, decision, mutations } = input;
    const versionId = decision.agreementVersionId;
    if (!versionId) return false;
    return getDb().transaction(async (tx) => {
        const facts = await readAgreementAmountRetryFacts({ tx, versionId, lock: 'share' });
        const latest = await mutations.findLatest({ subscriptionId, tx });
        return (
            facts?.versionStatus === 'APPLYING' &&
            latest?.agreementVersionId === versionId &&
            latest.decidedAt.getTime() === decision.decidedAt.getTime()
        );
    });
}

/** Compares the authorization amount, retrying only mutations recorded as ours (AC:B11:9). */
export function createAmountComparison(ports: {
    readonly provider: PaymentProvider;
    readonly clock: Clock;
    readonly expectedAmounts?: ExpectedAmountPolicy;
    readonly mutations?: AmountMutationDecisions;
}): ReconciliationComparison {
    const expectedAmounts = ports.expectedAmounts ?? createCutExpectedAmountPolicy();
    const mutations = ports.mutations ?? noAmountMutationDecisions;
    return async ({ subscription, providerLink, read, act }) => {
        if (AMOUNT_NOT_COMPARED_STATUSES.includes(subscription.status)) return [];

        const { snapshot } = assertFreshForAct({ read, act });
        if (snapshot.status === 'cancelled') return [];

        const expected = await expectedAmounts.expectedAmount({
            subscription,
            purpose: { kind: 'AUTHORIZATION' }
        });
        if (expected.kind === 'NOT_COMPARABLE') return [];
        if (
            expected.amountMinor === snapshot.amount.amountMinor &&
            expected.currency === snapshot.amount.currency
        )
            return [];

        const divergence = {
            reason: AMOUNT_DIVERGENCE,
            detail: [
                { field: 'reconciliation_mark.expected_minor', new: expected.amountMinor },
                {
                    field: 'provider.authorization_amount_minor',
                    new: snapshot.amount.amountMinor
                }
            ]
        } satisfies ReconciliationDivergence;
        const decision = await mutations.findLatest({ subscriptionId: subscription.id });
        const actStartedAt = actStartInstant({ act }).at.getTime();
        const retryUntil = decision
            ? decision.decidedAt.getTime() + AMOUNT_MUTATION_RETRY_WINDOW_MS
            : null;
        if (decision && retryUntil !== null && actStartedAt < retryUntil) {
            if (subscription.class === 'ACUERDO') {
                const retry = await agreementRetry({ decision, expected, shown: snapshot.amount });
                if (retry === 'DIVERGENCE') return [divergence];
                if (
                    retry === 'NOTHING' ||
                    !(await isDecreaseStillApplying({
                        subscriptionId: subscription.id,
                        decision,
                        mutations
                    }))
                )
                    return [];
            }
            const amount = { amountMinor: expected.amountMinor, currency: expected.currency };
            try {
                const acknowledgement = await ports.provider.changeAmount({
                    authorizationId: providerLink.providerId,
                    amount
                });
                await confirmAuthorizationMutation({
                    provider: ports.provider,
                    acknowledgement,
                    sent: { amount }
                });
            } catch (error) {
                if (!(error instanceof PaymentProviderError)) throw error;
                logger.warn(
                    { err: error, subscriptionId: subscription.id },
                    'Could not retry our authorization amount mutation'
                );
            }
            return [];
        }

        return [divergence];
    };
}
