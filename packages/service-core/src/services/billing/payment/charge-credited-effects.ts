import {
    agreementVersions,
    billingOptions,
    type DrizzleClient,
    eq,
    LIVE_SUBSCRIPTION_STATUSES,
    type SelectPayment,
    type SelectSubscription
} from '@repo/db';
import { type VerticalEnum, VerticalEnumSchema } from '@repo/schemas';
import { readAgreementFactLines } from '../facts/agreement-facts';
import type { BillingFact } from '../facts/billing-fact-sink';

type Cycle = Extract<BillingFact, { kind: 'CHARGE_CREDITED' }>['cycle'];

/** What a credited charge publishes once its transaction commits. */
export interface ChargeCreditedEffects {
    /** The analytics fact; absent for an add-on, a tombstone or a row without its catalog anchors. */
    readonly chargeFact?: BillingFact;
    /**
     * The verticals an agreement covers, only when its payer is live and this is its first
     * credited payment: each child turns `charged` with it (AC-5.4), so trials must convert.
     */
    readonly agreementCoverage?: {
        readonly userId: string;
        readonly verticals: readonly VerticalEnum[];
    };
}

/**
 * Reads, inside the crediting transaction, what a credited subscription charge publishes after
 * the commit. A principal names its vertical and plan version. An agreement payer has neither: it
 * names the verticals of its lines and takes the cycle from its version (HOS-3560, D23). The money
 * of a payer already closed is still a credited charge, so it keeps its fact, but it covers
 * nothing: no coverage notice.
 *
 * @param input.tx - The crediting transaction
 * @param input.subscription - The charged row, read under its lock
 * @param input.payment - The payment being credited
 * @param input.isFirstCharge - Whether the row had no credited payment before this one
 * @param input.promoApplied - Whether a promotion discounted this charge
 * @returns The fact and, for an agreement, whose coverage changed
 */
export async function readChargeCreditedEffects(input: {
    readonly tx: DrizzleClient;
    readonly subscription: SelectSubscription | undefined;
    readonly payment: SelectPayment;
    readonly isFirstCharge: boolean;
    readonly promoApplied: boolean;
}): Promise<ChargeCreditedEffects> {
    const { tx, subscription, payment, isFirstCharge, promoApplied } = input;
    if (payment.addonInstanceId !== null || !subscription?.userId) return {};
    const common = {
        kind: 'CHARGE_CREDITED' as const,
        userId: subscription.userId,
        subscriptionId: subscription.id,
        actorKind: 'SYSTEM' as const,
        occurredAt: payment.factAt,
        paymentId: payment.id,
        amountMinor: payment.amount,
        currency: payment.currency as 'ARS',
        isFirstCharge,
        promoApplied
    };
    if (subscription.class === 'ACUERDO') {
        if (!subscription.agreementVersionId) return {};
        const [version] = await tx
            .select({ cycle: agreementVersions.cycle })
            .from(agreementVersions)
            .where(eq(agreementVersions.id, subscription.agreementVersionId))
            .limit(1);
        if (!version) return {};
        const lines = await readAgreementFactLines({ tx, payer: subscription });
        const live = (LIVE_SUBSCRIPTION_STATUSES as readonly string[]).includes(
            subscription.status
        );
        return {
            chargeFact: {
                ...common,
                subscriptionClass: 'ACUERDO',
                ...lines,
                cycle: version.cycle as Cycle
            },
            ...(isFirstCharge && live
                ? {
                      agreementCoverage: {
                          userId: subscription.userId,
                          verticals: lines.agreementVerticals
                      }
                  }
                : {})
        };
    }
    const vertical = VerticalEnumSchema.safeParse(subscription.vertical);
    if (
        subscription.class !== 'PRINCIPAL' ||
        !vertical.success ||
        !subscription.planVersionId ||
        !subscription.billingOptionId
    )
        return {};
    const [option] = await tx
        .select({ cycle: billingOptions.cycle })
        .from(billingOptions)
        .where(eq(billingOptions.id, subscription.billingOptionId))
        .limit(1);
    if (!option) return {};
    return {
        chargeFact: {
            ...common,
            vertical: vertical.data,
            subscriptionClass: 'PRINCIPAL',
            cycle: option.cycle as Cycle,
            planVersionId: subscription.planVersionId
        }
    };
}
