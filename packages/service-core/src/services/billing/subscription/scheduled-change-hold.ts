/** Why the owner can no longer take back or replace a queued plan change. */
export type ScheduledChangeHold = 'MIGRATION_CHANGE_QUEUED' | 'SCHEDULED_CHANGE_DUE';

/**
 * The single rule for touching a queued plan change. An announced plan migration is not the
 * owner's to undo (ACC:17). A change whose date has arrived is not either, even while the cron
 * has not applied it yet: its cycle was already charged at the new price.
 *
 * @param input.change - The queued row.
 * @param input.now - The instant of the act or of the read.
 * @returns The reason it is held, or `null` when the owner may change it.
 */
export function resolveScheduledChangeHold(input: {
    readonly change: {
        readonly effectiveAt: Date;
        readonly planMigrationSubscriptionId: string | null;
    };
    readonly now: Date;
}): ScheduledChangeHold | null {
    if (input.change.planMigrationSubscriptionId) return 'MIGRATION_CHANGE_QUEUED';
    return input.change.effectiveAt.getTime() <= input.now.getTime()
        ? 'SCHEDULED_CHANGE_DUE'
        : null;
}
