import { type AnalyticsEventName, AnalyticsEvents } from '@repo/analytics';
import { createLogger } from '@repo/logger';
import {
    type AddonFact,
    type BillingFact,
    type BillingFactSink,
    isAddonFact
} from '@repo/service-core';
import { captureServerAnalyticsEvent } from '../../lib/analytics-client.js';
import { deriveAnalyticsEventUuid } from '../../lib/analytics-event-uuid.js';
import { translateAddonFact } from './analytics-facts-addon.js';

const logger = createLogger('analytics-facts');
/** A persisted trial fact translated into a catalog analytics event. */
export type TrialFact =
    | {
          kind: 'TRIAL_STARTED';
          userId: string;
          vertical: string;
          actorKind: 'USER' | 'ADMIN' | 'SYSTEM';
          trialId: string;
          trialDays?: number;
          activationEvent: 'listing_published' | 'start_button_pressed';
          occurredAt: Date;
      }
    | {
          kind: 'TRIAL_CONVERTED';
          userId: string;
          vertical: string;
          actorKind: 'USER' | 'ADMIN' | 'SYSTEM';
          trialId: string;
          transition: 'T2' | 'T5' | 'T8';
          trialStateBefore: 'ACTIVE' | 'EXPIRED' | 'NONE';
          daysIntoTrial?: number;
          daysSinceExpiry?: number;
          occurredAt: Date;
      }
    | {
          kind: 'TRIAL_EXPIRED';
          userId: string;
          vertical: string;
          actorKind: 'USER' | 'ADMIN' | 'SYSTEM';
          trialId: string;
          trialDays: number;
          hadPaidIntent?: boolean;
          occurredAt: Date;
      };
type CheckoutStartedFact = {
    kind: 'CHECKOUT_STARTED';
    userId: string;
    vertical: string;
    subscriptionId: string;
    subscriptionClass: 'PRINCIPAL' | 'COMPLEMENTO';
    actorKind: 'USER' | 'ADMIN' | 'SYSTEM';
    planVersionId: string;
    billingOptionId: string;
    cycle: 'monthly' | 'quarterly' | 'semiannual' | 'annual';
    amountMinor: number;
    currency: 'ARS';
    isSuccession?: boolean;
    occurredAt: Date;
};
type Fact = BillingFact | TrialFact | CheckoutStartedFact;
/** Every fact the sink accepts: HOS-1878's and the add-on facts (HOS-1883). */
type AnyFact = Fact | AddonFact;
type Capture = (input: {
    distinctId: string;
    name: AnalyticsEventName;
    properties: Record<string, unknown>;
    uuid: string;
    timestamp: Date;
}) => void;
type AnyFactSink = { emit(fact: AnyFact): void };

/** Classes that emit to `billing_*`; complements emit the `addon_*` family (HOS-1883). */
const BILLING_EVENT_CLASSES: ReadonlySet<string> = new Set(['PRINCIPAL', 'ACUERDO']);

/**
 * What a billing event is about. An agreement has no `vertical` KEY at all: it carries the
 * verticals of its lines, sorted here and nowhere else, whatever order the emitter read them in.
 */
function billingSubject(fact: BillingFact | CheckoutStartedFact): Record<string, unknown> {
    if (fact.subscriptionClass === 'ACUERDO')
        return {
            subscription_class: fact.subscriptionClass,
            agreement_verticals: [...fact.agreementVerticals].sort().join(','),
            line_count: fact.lineCount
        };
    return { vertical: fact.vertical, subscription_class: fact.subscriptionClass };
}

function toEvent(fact: Fact): {
    event: AnalyticsEventName;
    dedupeKey: string;
    properties: Record<string, unknown>;
    timestamp: Date;
} | null {
    const common =
        'subscriptionId' in fact
            ? {
                  ...billingSubject(fact),
                  actor_kind: fact.actorKind,
                  subscription_id: fact.subscriptionId
              }
            : { vertical: fact.vertical, actor_kind: fact.actorKind };
    switch (fact.kind) {
        case 'CHECKOUT_STARTED':
            return {
                event: AnalyticsEvents.billingCheckoutStarted,
                dedupeKey: fact.subscriptionId,
                properties: {
                    ...common,
                    plan_version_id: fact.planVersionId,
                    billing_option_id: fact.billingOptionId,
                    cycle: fact.cycle,
                    amount_minor: fact.amountMinor,
                    currency: fact.currency,
                    is_succession: fact.isSuccession
                },
                timestamp: fact.occurredAt
            };
        case 'CHECKOUT_ABANDONED':
            return {
                event: AnalyticsEvents.billingCheckoutAbandoned,
                dedupeKey: fact.subscriptionId,
                properties: {
                    ...common,
                    reason: fact.reason,
                    seconds_in_pending: fact.secondsInPending
                },
                timestamp: fact.occurredAt
            };
        case 'SUBSCRIPTION_ACTIVATED': {
            const activated = {
                event: AnalyticsEvents.billingSubscriptionActivated,
                dedupeKey: fact.subscriptionId,
                properties: {
                    ...common,
                    plan_version_id: fact.planVersionId,
                    billing_option_id: fact.billingOptionId,
                    cycle: fact.cycle,
                    amount_minor: fact.amountMinor,
                    currency: fact.currency,
                    trial_active_at_activation: fact.trialActiveAtActivation
                },
                timestamp: fact.occurredAt
            };
            return activated;
        }
        case 'CHARGE_CREDITED':
            return {
                event: AnalyticsEvents.billingChargeSucceeded,
                dedupeKey: fact.paymentId,
                properties: {
                    ...common,
                    payment_id: fact.paymentId,
                    amount_minor: fact.amountMinor,
                    currency: fact.currency,
                    is_first_charge: fact.isFirstCharge,
                    cycle: fact.cycle,
                    plan_version_id: fact.planVersionId,
                    promo_applied: fact.promoApplied
                },
                timestamp: fact.occurredAt
            };
        case 'CHARGE_REJECTED':
            return {
                event: AnalyticsEvents.billingChargeDeclined,
                dedupeKey: fact.paymentId,
                properties: {
                    ...common,
                    payment_id: fact.paymentId,
                    amount_minor: fact.amountMinor,
                    currency: fact.currency,
                    is_first_charge: fact.isFirstCharge,
                    next_state: fact.nextState,
                    has_retry_window: fact.hasRetryWindow
                },
                timestamp: fact.occurredAt
            };
        case 'GRACE_STARTED':
            return {
                event: AnalyticsEvents.billingGraceEntered,
                dedupeKey: `${fact.subscriptionId}:${fact.graceStartedAt.toISOString()}`,
                properties: {
                    ...common,
                    grace_ends_at: fact.graceEndsAt.toISOString(),
                    days_of_grace: fact.daysOfGrace
                },
                timestamp: fact.occurredAt
            };
        case 'SUSPENDED_FOR_ARREARS':
            return {
                event: AnalyticsEvents.billingSubscriptionSuspended,
                dedupeKey: `${fact.subscriptionId}:${fact.occurrenceId}`,
                properties: { ...common, trigger: fact.trigger, days_in_grace: fact.daysInGrace },
                timestamp: fact.occurredAt
            };
        case 'RECOVERED':
            return {
                event: AnalyticsEvents.billingSubscriptionRecovered,
                dedupeKey: `${fact.subscriptionId}:${fact.paymentId}`,
                properties: {
                    ...common,
                    recovered_from: fact.recoveredFrom,
                    payment_id: fact.paymentId,
                    days_in_state: fact.daysInState
                },
                timestamp: fact.occurredAt
            };
        case 'CANCEL_SCHEDULED':
            return {
                event: AnalyticsEvents.billingCancelScheduled,
                dedupeKey: `${fact.subscriptionId}:${fact.serviceEndsAt.toISOString()}`,
                properties: {
                    ...common,
                    service_ends_at: fact.serviceEndsAt.toISOString(),
                    basis: fact.basis,
                    ...(fact.reason ? { reason: fact.reason } : {})
                },
                timestamp: fact.occurredAt
            };
        case 'SUBSCRIPTION_CANCELLED':
            return {
                event: AnalyticsEvents.billingSubscriptionCancelled,
                dedupeKey: fact.subscriptionId,
                properties: {
                    ...common,
                    cancelled_by: fact.cancelledBy,
                    path: fact.path,
                    was_scheduled: fact.wasScheduled,
                    lifetime_days: fact.lifetimeDays,
                    ...(fact.reason ? { reason: fact.reason } : {})
                },
                timestamp: fact.occurredAt
            };
        case 'TRIAL_STARTED':
            return {
                event: AnalyticsEvents.trialStarted,
                dedupeKey: `${fact.userId}:${fact.vertical}`,
                properties: {
                    ...common,
                    activation_event: fact.activationEvent,
                    trial_days: fact.trialDays
                },
                timestamp: fact.occurredAt
            };
        case 'TRIAL_CONVERTED':
            return {
                event: AnalyticsEvents.trialConverted,
                dedupeKey: `${fact.userId}:${fact.vertical}`,
                properties: {
                    ...common,
                    transition: fact.transition,
                    trial_state_before: fact.trialStateBefore,
                    days_into_trial: fact.daysIntoTrial,
                    days_since_expiry: fact.daysSinceExpiry
                },
                timestamp: fact.occurredAt
            };
        case 'TRIAL_EXPIRED':
            return {
                event: AnalyticsEvents.trialExpired,
                dedupeKey: `${fact.userId}:${fact.vertical}`,
                properties: {
                    ...common,
                    trial_days: fact.trialDays,
                    had_paid_intent: fact.hadPaidIntent
                },
                timestamp: fact.occurredAt
            };
        default: {
            const neverFact: never = fact;
            return neverFact;
        }
    }
}

/** Creates an analytics sink that converts domain facts to catalog events.
 * @param options.capture - Transport used to submit the prepared event.
 * @returns A sink that does not propagate transport failures.
 */
export function createAnalyticsFactSink(options: { capture: Capture }): AnyFactSink {
    return {
        emit(fact) {
            if (
                ('subscriptionClass' in fact &&
                    (!BILLING_EVENT_CLASSES.has(fact.subscriptionClass) || !fact.userId)) ||
                ('kind' in fact && !('subscriptionClass' in fact) && !fact.userId)
            ) {
                logger.debug(
                    {
                        kind: fact.kind,
                        subscriptionId: 'subscriptionId' in fact ? fact.subscriptionId : undefined
                    },
                    'Analytics fact excluded'
                );
                return;
            }
            // HOS-1883: add-on facts go to the `addon_*` family only (P-10). They carry no
            // `subscriptionClass`, so the class filter above never lets a HOS-1878 kind with
            // `COMPLEMENTO` through, and an add-on fact never reaches `toEvent`.
            const translated = isAddonFact(fact) ? translateAddonFact(fact) : toEvent(fact);
            if (!translated) return;
            try {
                options.capture({
                    distinctId: fact.userId,
                    name: translated.event,
                    properties: translated.properties,
                    uuid: deriveAnalyticsEventUuid({
                        event: translated.event,
                        dedupeKey: translated.dedupeKey
                    }),
                    timestamp: translated.timestamp
                });
                if (fact.kind === 'SUBSCRIPTION_ACTIVATED' && fact.predecessor) {
                    const event = AnalyticsEvents.billingPlanChanged;
                    const dedupeKey = fact.subscriptionId;
                    options.capture({
                        distinctId: fact.userId,
                        name: event,
                        properties: {
                            vertical: fact.vertical,
                            subscription_class: fact.subscriptionClass,
                            actor_kind: fact.actorKind,
                            subscription_id: fact.subscriptionId,
                            from_plan_version_id: fact.predecessor.planVersionId,
                            to_plan_version_id: fact.planVersionId,
                            from_cycle: fact.predecessor.cycle,
                            to_cycle: fact.cycle,
                            direction: fact.predecessor.direction,
                            from_amount_minor: fact.predecessor.amountMinor,
                            to_amount_minor: fact.amountMinor
                        },
                        uuid: deriveAnalyticsEventUuid({ event, dedupeKey }),
                        timestamp: translated.timestamp
                    });
                }
            } catch (error) {
                logger.warn(
                    { kind: fact.kind, error },
                    'Analytics fact capture failed (non-blocking)'
                );
            }
        }
    };
}

let testSink: AnyFactSink | undefined;
const productionSink = createAnalyticsFactSink({ capture: captureServerAnalyticsEvent });
/** Returns the active billing analytics sink.
 * @returns The test sink when installed, otherwise the production sink.
 */
export function getAnalyticsFactSink(): BillingFactSink {
    return testSink ?? (productionSink as BillingFactSink);
}
/** Installs an analytics sink for tests.
 * @param sink - Sink to use until reset.
 */
export function setAnalyticsFactSinkForTests(sink: AnyFactSink): void {
    testSink = sink;
}
/** Restores the production analytics sink after a test override.
 */
export function resetAnalyticsFactSinkForTests(): void {
    testSink = undefined;
}

/** Emits a trial analytics fact without allowing capture failures to affect its caller. */
export function emitTrialAnalyticsFact(fact: TrialFact): void {
    try {
        (testSink ?? productionSink).emit(fact);
    } catch (error) {
        logger.warn({ kind: fact.kind, error }, 'Trial analytics capture failed (non-blocking)');
    }
}
