import type { Clock } from '@repo/billing-verticals-contract';
import {
    and,
    type DrizzleClient,
    eq,
    getDb,
    gte,
    inArray,
    integrationEvents,
    lt,
    or,
    subscriptions,
    users
} from '@repo/db';
import {
    type IntegrationPlanChangeDirection,
    ServiceErrorCode,
    type SubscriptionPlanChangedData,
    SubscriptionPlanChangedDataSchema,
    type SubscriptionStatusChangedData,
    SubscriptionStatusChangedDataSchema
} from '@repo/schemas';
import { alias } from 'drizzle-orm/pg-core';
import type { Actor } from '../../../types/index.js';
import { ServiceError } from '../../../types/index.js';
import { assertAdminSubscriptionReadPermitted } from '../subscription/admin-subscription-read-authorization.js';
import { parseInsightsMonth } from './insights-month.js';
import { liveSubscriptionEvent, type MovementGap, readMovementGap } from './movement-coverage.js';

/** How many times each status change happened. */
export interface StatusMovement {
    readonly signups: number;
    readonly reactivations: number;
    readonly suspended: number;
    readonly paused: number;
    readonly cancelScheduled: number;
    /** Cancelled while being charged, or at the end of a scheduled cancellation. */
    readonly cancelled: number;
    /** Cancelled while suspended or paused: they were not paying any more. */
    readonly cancelledWhileStopped: number;
}

/** How many plan changes there were, by what they were. */
export interface PlanChangeMovement {
    readonly upgrades: number;
    readonly downgrades: number;
    readonly cycleChanges: number;
    readonly migrations: number;
}

/** The changes of a month. Quantities only: an event does not carry the price of that day. */
export interface MovementCounts {
    readonly principals: StatusMovement & { readonly planChanges: PlanChangeMovement };
    readonly addons: StatusMovement;
}

/** What {@link readSubscriptionMovement} answers. */
export type SubscriptionMovement = {
    /** `YYYY-MM`. */
    readonly month: string;
    /** The month is not over: it counts up to now. */
    readonly partial: boolean;
} & (
    | { readonly complete: true; readonly counts: MovementCounts }
    | { readonly complete: false; readonly reason: MovementGap; readonly counts: null }
);

type MovementEvent =
    | { readonly kind: 'STATUS'; readonly data: SubscriptionStatusChangedData }
    | { readonly kind: 'PLAN'; readonly data: SubscriptionPlanChangedData };

interface MovedSubscription {
    readonly class: string;
    /** False for a signup nobody finished, declined on its first charge included. */
    readonly started: boolean;
    /** It took over from a started one: its start is a plan change, not a signup. */
    readonly succeeds: boolean;
    /**
     * Its end is no loss: a started one took over, or it never replaced the one it was going to
     * and the customer keeps that one.
     */
    readonly endsInSuccession: boolean;
}

const PLAN_CHANGE = {
    upgrade: 'upgrades',
    downgrade: 'downgrades',
    cycle_change: 'cycleChanges',
    plan_migration: 'migrations'
} as const satisfies Record<IntegrationPlanChangeDirection, keyof PlanChangeMovement>;

/** Where a cancellation counts, by the status it left. Null: the customer never got to pay it. */
const CANCELLED_FROM = {
    ACTIVE: 'cancelled',
    GRACE_PERIOD: 'cancelled',
    CANCEL_SCHEDULED: 'cancelled',
    SUSPENDED: 'cancelledWhileStopped',
    PAUSED: 'cancelledWhileStopped',
    PENDING_AUTHORIZATION: null,
    ABANDONED: null,
    CHARGE_DECLINED: null,
    CANCELLED: null
} as const satisfies Record<SubscriptionStatusChangedData['from'], keyof StatusMovement | null>;

/** As the subscriber population tells an unfinished signup. */
const isStarted = (status: string): boolean =>
    !['PENDING_AUTHORIZATION', 'ABANDONED', 'CHARGE_DECLINED'].includes(status);

const isCharging = (status: string): boolean => status === 'ACTIVE' || status === 'GRACE_PERIOD';

/** What a status change counts as; null when it is no movement. */
function movementOf(
    { from, to }: SubscriptionStatusChangedData,
    { started, succeeds, endsInSuccession }: MovedSubscription
): keyof StatusMovement | null {
    if (isCharging(to)) {
        if (from === 'PENDING_AUTHORIZATION') return started && !succeeds ? 'signups' : null;
        return from === 'SUSPENDED' || from === 'PAUSED' || from === 'CANCEL_SCHEDULED'
            ? 'reactivations'
            : null;
    }
    if (to === 'CANCELLED') return endsInSuccession ? null : CANCELLED_FROM[from];
    if (!isCharging(from)) return null;
    if (to === 'SUSPENDED') return 'suspended';
    if (to === 'PAUSED') return 'paused';
    return to === 'CANCEL_SCHEDULED' ? 'cancelScheduled' : null;
}

/** The changes recorded in the month; null when one of them does not fit its contract. */
async function readEvents(input: {
    readonly monthStart: Date;
    readonly end: Date;
    readonly db: DrizzleClient;
}): Promise<readonly MovementEvent[] | null> {
    const rows = await input.db
        .select({ type: integrationEvents.type, data: integrationEvents.data })
        .from(integrationEvents)
        .where(
            and(
                liveSubscriptionEvent(),
                inArray(integrationEvents.type, [
                    'subscription.status_changed',
                    'subscription.plan_changed'
                ]),
                gte(integrationEvents.occurredAt, input.monthStart),
                lt(integrationEvents.occurredAt, input.end)
            )
        );
    const events: MovementEvent[] = [];
    for (const { type, data } of rows) {
        if (type === 'subscription.plan_changed') {
            const parsed = SubscriptionPlanChangedDataSchema.safeParse(data);
            if (!parsed.success) return null;
            events.push({ kind: 'PLAN', data: parsed.data });
        } else {
            const parsed = SubscriptionStatusChangedDataSchema.safeParse(data);
            if (!parsed.success) return null;
            events.push({ kind: 'STATUS', data: parsed.data });
        }
    }
    return events;
}

const subscriptionIdOf = (event: MovementEvent): string =>
    event.kind === 'PLAN' ? event.data.toSubscriptionId : event.data.subscriptionId;

/** The subscriptions as they are now, without those of accounts that are internal today. */
async function readMoved(input: {
    readonly ids: readonly string[];
    readonly db: DrizzleClient;
}): Promise<ReadonlyMap<string, MovedSubscription>> {
    const { db } = input;
    const ids = [...input.ids];
    if (ids.length === 0) return new Map();
    const successor = alias(subscriptions, 'successor');
    const rows = await db
        .select({
            id: subscriptions.id,
            class: subscriptions.class,
            status: subscriptions.status,
            succeedsId: subscriptions.succeedsId,
            succeededById: subscriptions.succeededById,
            successorStatus: successor.status
        })
        .from(subscriptions)
        .innerJoin(users, eq(users.id, subscriptions.userId))
        .leftJoin(successor, eq(successor.id, subscriptions.succeededById))
        .where(
            and(
                eq(users.isInternalAccount, false),
                or(inArray(subscriptions.id, ids), inArray(subscriptions.succeededById, ids))
            )
        );
    const successors = new Set(
        rows.filter((row) => isStarted(row.status)).map((row) => row.succeededById)
    );
    return new Map(
        rows.map((row) => [
            row.id,
            {
                class: row.class,
                started: isStarted(row.status),
                succeeds: row.succeedsId !== null || successors.has(row.id),
                // Closing a succession clears `succeeds_id`: whoever keeps it never took over.
                endsInSuccession:
                    row.succeedsId !== null ||
                    (row.successorStatus !== null && isStarted(row.successorStatus))
            }
        ])
    );
}

function countMovement(input: {
    readonly events: readonly MovementEvent[];
    readonly moved: ReadonlyMap<string, MovedSubscription>;
}): MovementCounts {
    const none = (): Record<keyof StatusMovement, number> => ({
        signups: 0,
        reactivations: 0,
        suspended: 0,
        paused: 0,
        cancelScheduled: 0,
        cancelled: 0,
        cancelledWhileStopped: 0
    });
    const principals = none();
    const addons = none();
    const planChanges = { upgrades: 0, downgrades: 0, cycleChanges: 0, migrations: 0 };
    for (const event of input.events) {
        const subscription = input.moved.get(subscriptionIdOf(event));
        if (!subscription) continue;
        if (event.kind === 'PLAN') {
            // A succession links the new one while it is still pending: no change until it starts.
            const inPlace = event.data.fromSubscriptionId === event.data.toSubscriptionId;
            if (subscription.started && (inPlace || subscription.succeeds))
                planChanges[PLAN_CHANGE[event.data.direction]] += 1;
            continue;
        }
        const movement = movementOf(event.data, subscription);
        if (movement) (subscription.class === 'COMPLEMENTO' ? addons : principals)[movement] += 1;
    }
    return { principals: { ...principals, planChanges }, addons };
}

/**
 * HOS-3733 (M8): what changed in a month: signups, reactivations, plan changes, suspensions,
 * pauses and cancellations. Counted over the changes recorded as they happened, so a month they
 * do not cover whole answers `counts: null` and why.
 *
 * A plan change made by succession closes one subscription and starts another. The rows as they
 * are now tell so, whatever month it closes in: it counts once, as a change. Until the new one
 * starts, or if it never does, the old one counts as the loss it is.
 *
 * @param input.actor - Whoever reads; needs `BILLING_SUBSCRIPTION_INSPECT`.
 * @param input.month - `YYYY-MM` in Argentina; the current month without one.
 * @param ports - The clock, and an optional transaction, which must be a snapshot of its own.
 * @returns The counts, or the reason there are none.
 * @throws {ServiceError} `FORBIDDEN` without the permission, `VALIDATION_ERROR` for a month that
 *   is not one or has not started.
 */
export async function readSubscriptionMovement(
    input: { readonly actor?: Actor; readonly month?: string },
    ports: { readonly clock: Clock; readonly executor?: DrizzleClient }
): Promise<SubscriptionMovement> {
    assertAdminSubscriptionReadPermitted({ actor: input.actor });
    const now = ports.clock.now();
    const window = parseMonth({ month: input.month, now });
    const { monthStart } = window;
    const partial = window.nextMonthStart > now;
    const end = partial ? now : window.nextMonthStart;
    const base = { month: window.monthLabel.slice(0, 7), partial };

    const read = async (db: DrizzleClient): Promise<SubscriptionMovement> => {
        const gap = await readMovementGap({ monthStart, end, now, db });
        const events = gap ? null : await readEvents({ monthStart, end, db });
        if (!events)
            return { ...base, complete: false, reason: gap ?? 'INVALID_EVENTS', counts: null };
        const moved = await readMoved({ ids: [...new Set(events.map(subscriptionIdOf))], db });
        return { ...base, complete: true, counts: countMovement({ events, moved }) };
    };
    return ports.executor
        ? read(ports.executor)
        : getDb().transaction(read, {
              isolationLevel: 'repeatable read',
              accessMode: 'read only'
          });
}

function parseMonth(input: { readonly month?: string; readonly now: Date }) {
    const invalid = () =>
        new ServiceError(ServiceErrorCode.VALIDATION_ERROR, 'Invalid movement month');
    try {
        const window = parseInsightsMonth(input);
        if (window.monthStart <= input.now) return window;
    } catch {
        throw invalid();
    }
    throw invalid();
}
