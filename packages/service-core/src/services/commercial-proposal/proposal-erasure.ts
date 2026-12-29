/**
 * @module services/commercial-proposal/proposal-erasure
 *
 * The retention erasure of commercial proposals (HOS-3322, spec section 17.1):
 * proposals whose personal data is overdue lose it, one transaction per proposal.
 * It has no actor: `erased_at` is the record.
 */

import { withTransaction } from '@repo/db';
import { PROPOSAL_RETENTION_MONTHS } from '@repo/schemas';
import { addCalendarMonths } from '@repo/utils';
import type { ServiceLogger } from '../../types/index.js';
import type { CommercialProposalServiceDeps } from './commercial-proposal.service.js';

/** Result of {@link eraseOverdue}. */
export interface EraseOverdueResult {
    /** Distinct overdue proposals this run selected, however many rounds saw them. */
    readonly candidates: number;
    /** Proposals erased in this run. */
    readonly erased: number;
    /**
     * Failures of the run: each proposal whose erase failed (left untouched), plus one
     * when selecting the next candidates failed and ended the run early.
     */
    readonly errors: number;
}

/** Default size of one daily batch. */
export const PROPOSAL_ERASURE_BATCH_LIMIT = 100;

/**
 * How many times the run re-selects candidates after failures, excluding the
 * ones that already failed, before it stops. Bounds a run where every selected
 * proposal keeps failing, so a batch of permanently failing rows can never
 * starve the healthy rows behind them (HOS-3322, AC-7.5).
 */
export const PROPOSAL_ERASURE_MAX_ROUNDS = 5;

/**
 * Erases the personal data of the proposals whose last activity is more than
 * `PROPOSAL_RETENTION_MONTHS` behind `now`, oldest first, at most `limit` per
 * run. One transaction per proposal: a failure rolls back that proposal alone
 * and is counted, and the run keeps going with the next candidates, excluding
 * the failed ids, up to {@link PROPOSAL_ERASURE_MAX_ROUNDS} re-selections. A
 * failed re-selection ends the run and is counted, so what was already erased is
 * still reported. The dry run counts candidates and writes nothing.
 *
 * Only counts and proposal ids are logged, never names, emails or amounts.
 *
 * @param input - The collaborators, the clock instant, the batch size and the mode
 * @returns The candidate, erased and error counts
 */
export async function eraseOverdue(input: {
    readonly deps: CommercialProposalServiceDeps;
    readonly logger: ServiceLogger;
    readonly now: Date;
    readonly limit?: number;
    readonly dryRun?: boolean;
}): Promise<EraseOverdueResult> {
    const limit = input.limit ?? PROPOSAL_ERASURE_BATCH_LIMIT;
    const cutoff = addCalendarMonths({
        from: input.now,
        months: -PROPOSAL_RETENTION_MONTHS,
        dayOverflow: 'clamp'
    });
    const first = await input.deps.erasureModel.findCandidateIds({ cutoff, limit });
    if (input.dryRun) {
        input.logger.info({
            dryRun: true,
            candidates: first.length,
            cutoff: cutoff.toISOString()
        });
        return { candidates: first.length, erased: 0, errors: 0 };
    }

    let erased = 0;
    let errors = 0;
    const candidateIds = new Set<string>();
    const erasedIds: string[] = [];
    const failedIds: string[] = [];
    let pending = first;
    for (let round = 0; pending.length > 0; round++) {
        const nextFailed: string[] = [];
        let progressed = false;
        for (const id of pending) {
            candidateIds.add(id);
            try {
                const done = await withTransaction((tx) =>
                    input.deps.erasureModel.eraseProposal({ id, cutoff, now: input.now, tx })
                );
                if (done) {
                    erased += 1;
                    erasedIds.push(id);
                    progressed = true;
                }
            } catch (error) {
                errors += 1;
                nextFailed.push(id);
                progressed = true;
                input.logger.error({
                    id,
                    error: error instanceof Error ? error.message : String(error)
                });
            }
        }
        failedIds.push(...nextFailed);
        // Every selected proposal is locked elsewhere: selecting again reads the same ones.
        if (!progressed) break;
        if (failedIds.length === 0 || round === PROPOSAL_ERASURE_MAX_ROUNDS) break;
        // Go past the proposals that failed this run so they do not starve the
        // healthy ones behind them, up to the round cap.
        try {
            pending = await input.deps.erasureModel.findCandidateIds({
                cutoff,
                limit,
                excludeIds: failedIds
            });
        } catch (error) {
            errors += 1;
            input.logger.error({
                step: 'reselect',
                error: error instanceof Error ? error.message : String(error)
            });
            break;
        }
    }
    const candidates = candidateIds.size;
    input.logger.info({ candidates, erased, errors, erasedIds });
    return { candidates, erased, errors };
}
