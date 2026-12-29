/**
 * Billing half of the HOS-2780 translator test kit (PR 3): a fake billing read port
 * backed by a plain "world" description, plus the ids and rows the billing tests
 * share. Every read is recorded in `calls`.
 */
import type {
    IntegrationAddonInstanceSubject,
    IntegrationAgreementVersionTerms,
    IntegrationBillingReadPort,
    IntegrationChain,
    IntegrationComplementAddon,
    IntegrationCredit,
    IntegrationManualPaymentRow,
    IntegrationPaymentRef,
    IntegrationPaymentRow,
    IntegrationPlanOption,
    IntegrationSubscriptionAnchor,
    IntegrationSubscriptionRow
} from '../../../../src/services/integration';

/** The billing state a fake read port answers from. */
export interface FakeBillingWorld {
    readonly subscriptions?: Readonly<Record<string, IntegrationSubscriptionRow>>;
    /** Chain per subscription; default: its own chain. */
    readonly chains?: Readonly<Record<string, IntegrationChain>>;
    /** `covered_period.period_start` values per subscription (ISO), released or not. */
    readonly periodStarts?: Readonly<Record<string, readonly string[]>>;
    /** Anchor per subscription; default: the subscription row's pair. */
    readonly anchors?: Readonly<Record<string, IntegrationSubscriptionAnchor>>;
    /** Billing options by id, amount already "as of" the fact. */
    readonly options?: Readonly<Record<string, IntegrationPlanOption>>;
    readonly complements?: Readonly<Record<string, IntegrationComplementAddon>>;
    /** Agreement version terms per subscription (ACUERDO). */
    readonly agreementVersionTerms?: Readonly<Record<string, IntegrationAgreementVersionTerms>>;
    readonly payments?: Readonly<Record<string, IntegrationPaymentRow>>;
    readonly manualPayments?: Readonly<Record<string, IntegrationManualPaymentRow>>;
    /** Owner and vertical per addon instance id. */
    readonly addonInstances?: Readonly<Record<string, IntegrationAddonInstanceSubject>>;
    /** Credit by payment id or manual payment id. */
    readonly credits?: Readonly<Record<string, IntegrationCredit>>;
    /** Reason per mark id. */
    readonly markReasons?: Readonly<Record<string, string>>;
    /** Payments hung on each mark (`reconciliation_mark_payment`), in hanging order. */
    readonly markPayments?: Readonly<Record<string, readonly IntegrationPaymentRef[]>>;
    /** The payment each mark's opening event names (the one-time addon path). */
    readonly markOpenedPayments?: Readonly<Record<string, IntegrationPaymentRef>>;
    /** Recorded S38 `effective_at` per subscription. */
    readonly appliedEffectiveAt?: Readonly<Record<string, Date>>;
    /**
     * Recorded S38 `plan_migration_subscription_id` per subscription (D-15); absent →
     * null, as for a subscriber's change or an event written before D-15.
     */
    readonly appliedMigrationIds?: Readonly<Record<string, string>>;
    /** Direction per `<fromPlanVersionId>><toPlanVersionId>`. */
    readonly directions?: Readonly<Record<string, 'upgrade' | 'downgrade'>>;
}

/**
 * A billing read port answering from `world`.
 *
 * @param world - The billing state.
 * @param calls - Receives one entry per read.
 */
export function fakeBillingReadPort(
    world: FakeBillingWorld,
    calls: string[]
): IntegrationBillingReadPort {
    const subscription = (id: string) => world.subscriptions?.[id] ?? null;
    return {
        readSubscription: async ({ subscriptionId }) => subscription(subscriptionId),
        readChain: async ({ subscriptionId }) =>
            world.chains?.[subscriptionId] ?? {
                rootId: subscriptionId,
                memberIds: [subscriptionId]
            },
        readCreditedPeriodStarts: async ({ subscriptionIds }) =>
            subscriptionIds.flatMap((id) =>
                (world.periodStarts?.[id] ?? []).map((start) => new Date(start))
            ),
        readAnchorAt: async ({ subscriptionId, at }) => {
            calls.push(`readAnchorAt:${subscriptionId}@${at.toISOString()}`);
            const row = subscription(subscriptionId);
            return (
                world.anchors?.[subscriptionId] ??
                (row?.planVersionId && row.billingOptionId
                    ? { planVersionId: row.planVersionId, billingOptionId: row.billingOptionId }
                    : null)
            );
        },
        readPlanOption: async ({ planVersionId, billingOptionId, asOfFactId }) => {
            calls.push(`readPlanOption:${billingOptionId}@${asOfFactId}`);
            const option = world.options?.[billingOptionId];
            return option?.planVersionId === planVersionId ? option : null;
        },
        readComplementAddon: async ({ subscriptionId, asOfFactId }) => {
            calls.push(`readComplementAddon:${subscriptionId}@${asOfFactId}`);
            return world.complements?.[subscriptionId] ?? null;
        },
        readAgreementVersionTerms: async ({ subscriptionId }) => {
            calls.push(`readAgreementVersionTerms:${subscriptionId}`);
            return world.agreementVersionTerms?.[subscriptionId] ?? null;
        },
        readPayment: async ({ paymentId }) => world.payments?.[paymentId] ?? null,
        readManualPayment: async ({ manualPaymentId }) =>
            world.manualPayments?.[manualPaymentId] ?? null,
        readAddonInstanceSubject: async ({ addonInstanceId }) => {
            calls.push(`readAddonInstanceSubject:${addonInstanceId}`);
            return world.addonInstances?.[addonInstanceId] ?? null;
        },
        readCreditOfPayment: async ({ paymentId, manualPaymentId }) =>
            world.credits?.[paymentId ?? manualPaymentId ?? ''] ?? null,
        readMarkReason: async ({ markId }) => world.markReasons?.[markId] ?? null,
        readMarkPayments: async ({ markId }) => {
            calls.push(`readMarkPayments:${markId}`);
            return world.markPayments?.[markId] ?? [];
        },
        readMarkOpenedPayment: async ({ markId }) => {
            calls.push(`readMarkOpenedPayment:${markId}`);
            return world.markOpenedPayments?.[markId] ?? null;
        },
        readAppliedChange: async ({ subscriptionId, factTxid }) => {
            calls.push(`readAppliedChange:${subscriptionId}@${factTxid}`);
            const effectiveAt = world.appliedEffectiveAt?.[subscriptionId];
            return effectiveAt
                ? {
                      effectiveAt,
                      planMigrationSubscriptionId:
                          world.appliedMigrationIds?.[subscriptionId] ?? null
                  }
                : null;
        },
        readChangeDirection: async ({ fromPlanVersionId, toPlanVersionId }) => {
            const direction = world.directions?.[`${fromPlanVersionId}>${toPlanVersionId}`];
            if (!direction)
                throw new Error(`no direction for ${fromPlanVersionId}>${toPlanVersionId}`);
            return direction;
        }
    };
}

export const USER_ID = 'a3e1c2d4-5b6f-4a7e-8c9d-0e1f2a3b4c5d';
export const SUBSCRIPTION_ID = 'b1c2d3e4-f5a6-4b7c-8d9e-0f1a2b3c4d5e';
export const SUCCESSOR_ID = 'c2d3e4f5-a6b7-4c8d-9e0f-1a2b3c4d5e6f';
export const COMPLEMENT_ID = 'd3e4f5a6-b7c8-4d9e-8f1a-2b3c4d5e6f70';
export const PLAN_ID = 'e4f5a6b7-c8d9-4e0f-9a2b-3c4d5e6f7081';
export const PLAN_VERSION_ID = 'f5a6b7c8-d9e0-4f1a-8b3c-4d5e6f708192';
export const OPTION_ID = '06a7b8c9-d0e1-4a2b-9c4d-5e6f708192a3';
export const ANNUAL_OPTION_ID = '17b8c9d0-e1f2-4b3c-8d5e-6f708192a3b4';
export const PRO_PLAN_VERSION_ID = '28c9d0e1-f2a3-4c4d-9e6f-708192a3b4c5';
export const PRO_OPTION_ID = '39d0e1f2-a3b4-4d5e-8f70-8192a3b4c5d6';
export const PRO_PLAN_ID = 'a0e7f809-1a2b-4c3d-9e4f-5a6b7c8d9e0f';
export const PRO_ANNUAL_OPTION_ID = 'b1f8091a-2b3c-4d4e-8f5a-6b7c8d9e0f1a';
export const PAYMENT_ID = '4ae1f2a3-b4c5-4e6f-9081-92a3b4c5d6e7';
export const MANUAL_PAYMENT_ID = '5bf2a3b4-c5d6-4f70-8192-a3b4c5d6e7f8';
export const CREDIT_ID = '6ca3b4c5-d6e7-4081-92a3-b4c5d6e7f809';
export const ADDON_INSTANCE_ID = '7db4c5d6-e7f8-4192-a3b4-c5d6e7f8091a';
export const ADDON_ID = '8ec5d6e7-f809-4a3b-b4c5-d6e7f8091a2b';

/** A live `PRINCIPAL` card subscription on the basic monthly option. */
export const PRINCIPAL: IntegrationSubscriptionRow = {
    id: SUBSCRIPTION_ID,
    userId: USER_ID,
    vertical: 'accommodation',
    class: 'PRINCIPAL',
    paymentMethod: 'CARD',
    planVersionId: PLAN_VERSION_ID,
    billingOptionId: OPTION_ID,
    agreementVersionId: null
};

/** The basic plan's monthly option, list price 250 000 centavos. */
export const MONTHLY: IntegrationPlanOption = {
    planId: PLAN_ID,
    planSlug: 'basico',
    planName: 'Básico',
    planVersionId: PLAN_VERSION_ID,
    vertical: 'accommodation',
    billingOptionId: OPTION_ID,
    cycle: 'monthly',
    amount: 250000
};

/** The basic plan's annual option. */
export const ANNUAL: IntegrationPlanOption = {
    ...MONTHLY,
    billingOptionId: ANNUAL_OPTION_ID,
    cycle: 'annual',
    amount: 2400000
};

/** The pro plan's monthly option (a plan of its own, not a version of the basic one). */
export const PRO_MONTHLY: IntegrationPlanOption = {
    ...MONTHLY,
    planId: PRO_PLAN_ID,
    planSlug: 'pro',
    planName: 'Pro',
    planVersionId: PRO_PLAN_VERSION_ID,
    billingOptionId: PRO_OPTION_ID,
    amount: 450000
};

/** The pro plan's annual option. */
export const PRO_ANNUAL: IntegrationPlanOption = {
    ...PRO_MONTHLY,
    billingOptionId: PRO_ANNUAL_OPTION_ID,
    cycle: 'annual',
    amount: 4320000
};

/** `PlanRef` of {@link MONTHLY}. */
export const MONTHLY_REF = {
    planId: PLAN_ID,
    planSlug: 'basico',
    planName: 'Básico',
    planVersionId: PLAN_VERSION_ID,
    vertical: 'accommodation',
    billingCycle: 'monthly',
    cycleMonths: 1,
    listAmountMinor: 250000,
    monthlyListAmountMinor: 250000,
    currency: 'ARS'
} as const;

/** `PlanRef` of {@link ANNUAL}. */
export const ANNUAL_REF = {
    ...MONTHLY_REF,
    billingCycle: 'annual',
    cycleMonths: 12,
    listAmountMinor: 2400000,
    monthlyListAmountMinor: 200000
} as const;

/** `PlanRef` of {@link PRO_MONTHLY}. */
export const PRO_MONTHLY_REF = {
    ...MONTHLY_REF,
    planId: PRO_PLAN_ID,
    planSlug: 'pro',
    planName: 'Pro',
    planVersionId: PRO_PLAN_VERSION_ID,
    listAmountMinor: 450000,
    monthlyListAmountMinor: 450000
} as const;

/** `PlanRef` of {@link PRO_ANNUAL}. */
export const PRO_ANNUAL_REF = {
    ...PRO_MONTHLY_REF,
    billingCycle: 'annual',
    cycleMonths: 12,
    listAmountMinor: 4320000,
    monthlyListAmountMinor: 360000
} as const;

/** The subject of every event of {@link PRINCIPAL}. */
export const SUBJECT = { userId: USER_ID, vertical: 'accommodation' } as const;
