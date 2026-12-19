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

/** Decide whether an inactive row may be switched on without exceeding a plan rule. */
export function resolveVenueEventActivationBlock(input: {
    readonly entry: EventDraft;
    readonly activeCount: number;
    readonly maxActiveEvents: number;
    readonly recurrenceAllowed: boolean;
}): VenueEventActivationBlock {
    if (input.entry.isActive) return null;
    if (
        input.entry.recurrence === 'weekly' &&
        (!input.recurrenceAllowed || input.entry.isDraftByPlan)
    ) {
        return 'recurrence';
    }
    return isActiveEventCapReached(input) ? 'limit' : null;
}
