import type { IntegrationEventType } from '@repo/schemas';
import type { IntegrationBackfillWindow } from './backfill-integration-facts';

/**
 * Chunk planning and pacing of the historical backfill (HOS-2780 spec 7.11, AC-19).
 *
 * Pure helpers of `runIntegrationBackfill`: the windows it reads one per transaction
 * and the check that no draft lands before the window being written.
 */

/**
 * The chunk windows over the synthetic facts' instants: about `chunkSize` facts each,
 * ascending, half-open, the first and the last unbounded (a row written after the
 * planning still falls in one).
 *
 * @param input - `{ instants, chunkSize }`: every fact's window instant, any order.
 * @returns The windows, ascending; one unbounded window when there are few instants.
 */
export function planIntegrationBackfillWindows(input: {
    readonly instants: readonly Date[];
    readonly chunkSize: number;
}): readonly IntegrationBackfillWindow[] {
    const sorted = input.instants.map((at) => at.getTime()).sort((left, right) => left - right);
    const bounds: number[] = [];
    for (let index = input.chunkSize; index < sorted.length; index += input.chunkSize) {
        const bound = sorted[index];
        if (bound !== undefined && bound > (bounds.at(-1) ?? Number.NEGATIVE_INFINITY)) {
            bounds.push(bound);
        }
    }
    const windows: IntegrationBackfillWindow[] = [];
    let from: Date | undefined;
    for (const bound of bounds) {
        windows.push({ ...(from ? { from } : {}), until: new Date(bound) });
        from = new Date(bound);
    }
    windows.push(from ? { from } : {});
    return windows;
}

/**
 * Counts, per type, the drafts dated before `from`. A chunk writes its drafts with
 * `seq` above every earlier chunk's, so such a draft is written out of `occurred_at`
 * order. Each source is dated like its translator dates its events
 * (`backfill-integration-facts.ts`), so this only counts rows whose own instants
 * contradict each other (an `updated_at` earlier than `created_at`, a release before
 * its credit).
 *
 * @param input - `{ drafts, from }`: the drafts about to be written and the window start.
 * @returns The count per type; empty when `from` is absent or nothing is early.
 */
export function countIntegrationDraftsBeforeWindow(input: {
    readonly drafts: ReadonlyArray<{
        readonly draft: { readonly type: IntegrationEventType; readonly occurredAt: Date };
    }>;
    readonly from?: Date;
}): ReadonlyMap<IntegrationEventType, number> {
    const counts = new Map<IntegrationEventType, number>();
    const from = input.from?.getTime();
    if (from === undefined) return counts;
    for (const { draft } of input.drafts) {
        if (draft.occurredAt.getTime() >= from) continue;
        counts.set(draft.type, (counts.get(draft.type) ?? 0) + 1);
    }
    return counts;
}
