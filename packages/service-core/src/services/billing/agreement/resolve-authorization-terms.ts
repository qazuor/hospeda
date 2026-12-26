import type { VerticalsForBilling } from '@repo/billing-verticals-contract';
import {
    agreements,
    agreementVersions,
    and,
    billingOptions,
    type DrizzleClient,
    eq,
    plans,
    planVersions,
    type SelectSubscription,
    subscriptions
} from '@repo/db';
import {
    BILLING_CYCLE_MONTHS,
    type BillingCycle,
    BillingCycleSchema,
    ServiceErrorCode
} from '@repo/schemas';
import { ServiceError } from '../../../types';
import { buildProviderReason } from '../plan-display-name';
import { isAgreementChildRow } from './agreement-errors.ts';

/** Provider-independent immutable terms, before any principal promo composition. */
export interface AuthorizationTerms {
    readonly paymentMethod: 'CARD' | 'MANUAL';
    readonly amountMinor: number;
    readonly currency: string;
    readonly cycle: BillingCycle;
    readonly cycleMonths: number;
    readonly reason: string;
}

/** Resolve the payer's anchored version or the principal's anchored billing option. */
export async function resolveAuthorizationTerms({
    subscriptionId,
    tx
}: {
    readonly subscriptionId: string;
    readonly tx: DrizzleClient;
}): Promise<AuthorizationTerms> {
    const [row] = await tx.select().from(subscriptions).where(eq(subscriptions.id, subscriptionId));
    if (!row || isAgreementChildRow(row))
        throw new Error('Authorization terms require a payer, not a child');
    if (row.paymentMethod !== 'CARD' && row.paymentMethod !== 'MANUAL')
        throw new Error('Unsupported authorization payment method');
    if (row.class === 'ACUERDO') {
        if (!row.agreementVersionId) throw new Error('Agreement payer has no version');
        const [terms] = await tx
            .select({ version: agreementVersions, tradeName: agreements.tradeName })
            .from(agreementVersions)
            .innerJoin(agreements, eq(agreements.id, agreementVersions.agreementId))
            .where(eq(agreementVersions.id, row.agreementVersionId));
        if (!terms) throw new Error('Agreement version missing');
        if (terms.version.paymentMethod !== 'CARD' && terms.version.paymentMethod !== 'MANUAL')
            throw new Error('Unsupported agreement payment method');
        const cycle = BillingCycleSchema.parse(terms.version.cycle);
        return {
            paymentMethod: terms.version.paymentMethod,
            amountMinor: terms.version.amountMinor,
            currency: terms.version.currency,
            cycle,
            cycleMonths: BILLING_CYCLE_MONTHS[cycle],
            reason: `Hospeda · ${terms.tradeName}`
        };
    }
    if (row.class !== 'PRINCIPAL' || !row.billingOptionId || !row.planVersionId)
        throw new Error('Principal billing anchor missing');
    const [terms] = await tx
        .select({ option: billingOptions, plan: plans })
        .from(billingOptions)
        .innerJoin(planVersions, eq(planVersions.id, billingOptions.planVersionId))
        .innerJoin(plans, eq(plans.id, planVersions.planId))
        .where(
            and(
                eq(billingOptions.id, row.billingOptionId),
                eq(billingOptions.planVersionId, row.planVersionId)
            )
        );
    if (!terms) throw new Error('Principal billing option missing');
    const cycle = BillingCycleSchema.parse(terms.option.cycle);
    return {
        paymentMethod: row.paymentMethod,
        amountMinor: terms.option.amount,
        currency: terms.option.currency,
        cycle,
        cycleMonths: BILLING_CYCLE_MONTHS[cycle],
        reason: await buildProviderReason({ vertical: terms.plan.vertical, plan: terms.plan })
    };
}

/** CARD agreement grace belongs to its version; ordinary subscriptions keep the plan policy. */
export async function resolveGraceDays(
    {
        subscription,
        tx
    }: {
        readonly subscription: Pick<
            SelectSubscription,
            'class' | 'paymentMethod' | 'planVersionId' | 'agreementVersionId'
        >;
        readonly tx: DrizzleClient;
    },
    planPolicy?: VerticalsForBilling['planPolicy']
): Promise<number> {
    if (isAgreementChildRow(subscription))
        throw new Error('Grace terms cannot be resolved for an agreement child');
    if (subscription.class === 'ACUERDO') {
        if (subscription.paymentMethod === 'MANUAL')
            throw new Error('Manual agreement grace uses the installment calendar');
        if (!subscription.agreementVersionId) throw new Error('Agreement payer has no version');
        const [version] = await tx
            .select()
            .from(agreementVersions)
            .where(eq(agreementVersions.id, subscription.agreementVersionId));
        if (!version || version.graceDays === null)
            throw new Error('Card agreement grace policy missing');
        return version.graceDays;
    }
    if (!planPolicy)
        throw new ServiceError(
            ServiceErrorCode.INTERNAL_ERROR,
            'Plan policy is not registered for grace entry',
            undefined,
            'PLAN_POLICY_NOT_REGISTERED'
        );
    if (!subscription.planVersionId)
        throw new ServiceError(
            ServiceErrorCode.INTERNAL_ERROR,
            'Principal subscription has no plan version for grace policy',
            undefined,
            'SUBSCRIPTION_PLAN_VERSION_MISSING'
        );
    return (await planPolicy({ planVersionId: subscription.planVersionId })).graceDays;
}
