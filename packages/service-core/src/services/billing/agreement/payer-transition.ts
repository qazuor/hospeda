import {
    type AgreementEndReason,
    LIVE_SUBSCRIPTION_STATUSES,
    type SUBSCRIPTION_STATUSES
} from '@repo/db';
import type { AgreementScopeLock } from './agreement-scope-lock.ts';

/** Closed subscription status vocabulary used by the pure agreement mappings. */
export type SubscriptionStatus = (typeof SUBSCRIPTION_STATUSES)[number];

/** A payer transition that children must mirror (S41-S50). */
export type PayerTransition =
    | { readonly kind: 'ACTIVATED' }
    | { readonly kind: 'ABANDONED' }
    | { readonly kind: 'CHARGE_DECLINED'; readonly scopeLock: AgreementScopeLock }
    | { readonly kind: 'GRACE_ENTERED'; readonly graceStartedAt: Date; readonly graceEndsAt: Date }
    | { readonly kind: 'GRACE_EXITED' }
    | { readonly kind: 'SUSPENDED'; readonly cause: 'ARREARS' | 'CHARGEBACK' }
    | {
          readonly kind: 'REACTIVATED';
          readonly target: 'ACTIVE' | 'CANCEL_SCHEDULED';
          readonly serviceEndsAt: Date | null;
      }
    | { readonly kind: 'CANCEL_SCHEDULED'; readonly serviceEndsAt: Date }
    | { readonly kind: 'SERVICE_END_MOVED'; readonly serviceEndsAt: Date }
    | {
          readonly kind: 'CANCELLED';
          readonly cause: AgreementEndReason;
          readonly scopeLock: AgreementScopeLock;
      };

/** Columns owned by a propagated transition; absent keys are deliberately untouched. */
export type ChildColumns = {
    readonly graceStartedAt?: Date | null;
    readonly graceEndsAt?: Date | null;
    readonly serviceEndsAt?: Date | null;
};

/** Guarded child transition without database or clock access. */
export type ChildStep = {
    readonly from: readonly SubscriptionStatus[];
    readonly to: SubscriptionStatus;
    readonly columns: ChildColumns;
};

/** Map every payer transition to its exact allowed child origins and column writes. */
export function childStepFor(transition: PayerTransition): ChildStep {
    switch (transition.kind) {
        case 'ACTIVATED':
            return { from: ['PENDING_AUTHORIZATION'], to: 'ACTIVE', columns: {} };
        case 'ABANDONED':
            return { from: ['PENDING_AUTHORIZATION'], to: 'ABANDONED', columns: {} };
        case 'CHARGE_DECLINED':
            return {
                from: ['PENDING_AUTHORIZATION', 'ACTIVE'],
                to: 'CHARGE_DECLINED',
                columns: {}
            };
        case 'GRACE_ENTERED':
            return {
                from: ['ACTIVE'],
                to: 'GRACE_PERIOD',
                columns: {
                    graceStartedAt: transition.graceStartedAt,
                    graceEndsAt: transition.graceEndsAt
                }
            };
        case 'GRACE_EXITED':
            return {
                from: ['GRACE_PERIOD'],
                to: 'ACTIVE',
                columns: { graceStartedAt: null, graceEndsAt: null }
            };
        case 'SUSPENDED':
            return { from: ['ACTIVE', 'GRACE_PERIOD'], to: 'SUSPENDED', columns: {} };
        case 'REACTIVATED':
            return {
                from: ['SUSPENDED'],
                to: transition.target,
                columns: {
                    graceStartedAt: null,
                    graceEndsAt: null,
                    serviceEndsAt: transition.serviceEndsAt
                }
            };
        case 'CANCEL_SCHEDULED':
            return {
                from: ['ACTIVE'],
                to: 'CANCEL_SCHEDULED',
                columns: { serviceEndsAt: transition.serviceEndsAt }
            };
        case 'SERVICE_END_MOVED':
            return {
                from: ['CANCEL_SCHEDULED'],
                to: 'CANCEL_SCHEDULED',
                columns: { serviceEndsAt: transition.serviceEndsAt }
            };
        case 'CANCELLED':
            return { from: LIVE_SUBSCRIPTION_STATUSES, to: 'CANCELLED', columns: {} };
        default: {
            const exhaustive: never = transition;
            throw new Error(`Unsupported payer transition: ${exhaustive}`);
        }
    }
}
