/**
 * Uncovered days of a reopened trial (HOS-2966): the days it sat expired
 * between its old `ends_at` and each reopen. They are part of the
 * `started_at`..`ends_at` span but were never granted, so they must not count
 * toward the trial day ceiling. Pure; the readers that supply the reopen
 * events stay in the apps.
 *
 * @module trial/trial-uncovered-days
 */

const DAY_MS = 86_400_000;

/** One reopen of a trial: the `ends_at` it replaced and the instant of the reopen. */
export interface TrialReopenGap {
    readonly previousEndsAt: Date;
    readonly reopenedAt: Date;
}

/**
 * The days a trial sat expired, summed over its reopens (T9): each reopen
 * records the `ends_at` it replaced and the instant of the reopen, and the
 * span between them was covered by nothing. Rounded once over the sum so
 * several reopens do not accumulate rounding error.
 */
export function computeUncoveredDays(input: { readonly reopens: readonly TrialReopenGap[] }): {
    readonly uncoveredDays: number;
} {
    const gapMs = input.reopens.reduce(
        (total, { previousEndsAt, reopenedAt }) =>
            total + Math.max(0, reopenedAt.getTime() - previousEndsAt.getTime()),
        0
    );
    return { uncoveredDays: Math.round(gapMs / DAY_MS) };
}

/**
 * Extracts the gaps from `trial.reopened` domain events: `changes.endsAt.old`
 * is the replaced `ends_at` (ISO string) and `occurredAt` the reopen instant.
 * Events of other types and events with an unreadable `endsAt` are skipped.
 */
export function reopenGapsFromEvents(input: {
    readonly events: readonly {
        readonly eventType: string;
        readonly changes: readonly { readonly field: string; readonly old?: unknown }[];
        readonly occurredAt: Date;
    }[];
}): readonly TrialReopenGap[] {
    return input.events
        .filter((event) => event.eventType === 'trial.reopened')
        .flatMap((event) => {
            const previous = event.changes.find((change) => change.field === 'endsAt')?.old;
            const previousEndsAt = typeof previous === 'string' ? new Date(previous) : null;
            return previousEndsAt && !Number.isNaN(previousEndsAt.getTime())
                ? [{ previousEndsAt, reopenedAt: event.occurredAt }]
                : [];
        });
}
