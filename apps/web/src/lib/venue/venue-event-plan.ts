import { countActiveVenueEvents, isUnlimitedLimit } from '@repo/schemas';
import { type EventDraft, isCompleteEventDraft } from '@/lib/venue/venue-event-draft';

/** Why switching an inactive event on is blocked on the client. */
export type VenueEventActivationBlock = 'limit' | 'recurrence' | null;

/** Count the persistable draft rows that consume active-event slots right now. */
export function countActiveEventDrafts(input: {
    readonly entries: readonly EventDraft[];
    readonly now: Date;
    readonly recurrenceAllowed: boolean;
}): number {
    return countActiveVenueEvents({
        events: input.entries.filter(isCompleteEventDraft),
        now: input.now,
        recurrenceAllowed: input.recurrenceAllowed
    });
}

/** Whether a finite plan cap is reached. Unlimited values never block adding. */
export function isActiveEventCapReached(input: {
    readonly activeCount: number;
    readonly maxActiveEvents: number;
}): boolean {
    return (
        !isUnlimitedLimit({ value: input.maxActiveEvents }) &&
        input.activeCount >= input.maxActiveEvents
    );
}

/**
 * Whether a weekly row cannot be live under the current plan: the plan has no recurrence, or the
 * API flagged the stored row as a draft by plan. Such a row consumes no slot and is not published,
 * whatever its stored `isActive` says.
 */
export function isWeeklyBlockedByPlan(input: {
    readonly entry: EventDraft;
    readonly recurrenceAllowed: boolean;
}): boolean {
    return (
        input.entry.recurrence === 'weekly' &&
        (!input.recurrenceAllowed || input.entry.isDraftByPlan === true)
    );
}

/**
 * Decide whether a row may be switched on without exceeding a plan rule. A weekly row the plan
 * cannot run is blocked even when its stored flag is on, so the switch never shows it as live.
 */
export function resolveVenueEventActivationBlock(input: {
    readonly entry: EventDraft;
    readonly activeCount: number;
    readonly maxActiveEvents: number;
    readonly recurrenceAllowed: boolean;
}): VenueEventActivationBlock {
    if (isWeeklyBlockedByPlan(input)) return 'recurrence';
    if (input.entry.isActive) return null;
    return isActiveEventCapReached(input) ? 'limit' : null;
}
