/**
 * HOS-3206: a running free trial counts as an add-on title of its vertical (owner decision).
 * The purchase (`hasTitle`) and the orphanhood predicate read it from here, so a pack can
 * never be sold on a title that the orphan check then ignores.
 */
import { and, type DrizzleClient, eq, trials } from '@repo/db';

/**
 * Whether the user has a trial in `TRIAL_ACTIVE` in the vertical. An expired, converted or
 * missing trial is not a title.
 *
 * @param input.tx - The caller's transaction
 * @param input.userId - The owner
 * @param input.vertical - The vertical asked about
 * @returns True when the trial is running; writes nothing
 */
export async function hasLiveTrial(input: {
    readonly tx: DrizzleClient;
    readonly userId: string;
    readonly vertical: string;
}): Promise<boolean> {
    const [trial] = await input.tx
        .select({ id: trials.id })
        .from(trials)
        .where(
            and(
                eq(trials.userId, input.userId),
                eq(trials.vertical, input.vertical),
                eq(trials.status, 'TRIAL_ACTIVE')
            )
        )
        .limit(1);
    return trial !== undefined;
}
