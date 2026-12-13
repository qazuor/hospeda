import { reconciliationMarks, sql } from '@repo/db';

/**
 * Columns a test cleanup writes when it lifts reconciliation marks in bulk, bypassing S15.
 *
 * HOS-2780 D-6 requires every lifted `CONTRACARGO` mark to carry a `chargeback_outcome`
 * (`ck_reconciliation_mark_chargeback_outcome_reason`). A bulk cleanup cannot know which
 * subjects a sweep or a chargeback notice marked, so it records `UPHELD` (the conservative
 * reading the migration backfill also uses) on chargeback marks and nothing on the rest.
 *
 * @param input Instant and lifter written on every matched mark.
 * @returns The `set` payload for `update(reconciliationMarks)`.
 */
export function liftedMarkColumns(input: {
    readonly liftedAt: Date;
    readonly liftedBy: string | null;
}) {
    return {
        liftedAt: input.liftedAt,
        liftedBy: input.liftedBy,
        chargebackOutcome: sql<
            string | null
        >`CASE WHEN ${reconciliationMarks.reason} = 'CONTRACARGO' THEN 'UPHELD' END`
    };
}
