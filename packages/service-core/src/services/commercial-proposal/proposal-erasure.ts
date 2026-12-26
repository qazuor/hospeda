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
    /** Proposals that matched the overdue rule before anything ran. */
    readonly candidates: number;
    /** Proposals erased in this run. */
    readonly erased: number;
    /** Proposals whose erase failed and were left untouched. */
    readonly errors: number;
}

/** Default size of one daily batch. */
export const PROPOSAL_ERASURE_BATCH_LIMIT = 100;

/**
 * Erases the personal data of the proposals whose last activity is more than
 * `PROPOSAL_RETENTION_MONTHS` behind `now`, oldest first, at most `limit` per
 * run. One transaction per proposal: a failure rolls back that proposal alone
 * and is counted. The dry run counts candidates and writes nothing.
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
    const candidates = await input.deps.erasureModel.findCandidateIds({ cutoff, limit });
    if (input.dryRun) {
        input.logger.info({
            dryRun: true,
            candidates: candidates.length,
            cutoff: cutoff.toISOString()
        });
        return { candidates: candidates.length, erased: 0, errors: 0 };
    }

    let erased = 0;
    let errors = 0;
    const erasedIds: string[] = [];
    for (const id of candidates) {
        try {
            const done = await withTransaction((tx) =>
                input.deps.erasureModel.eraseProposal({ id, cutoff, now: input.now, tx })
            );
            if (done) {
                erased += 1;
                erasedIds.push(id);
            }
        } catch (error) {
            errors += 1;
            input.logger.error({
                id,
                error: error instanceof Error ? error.message : String(error)
            });
        }
    }
    input.logger.info({ candidates: candidates.length, erased, errors, erasedIds });
    return { candidates: candidates.length, erased, errors };
}
