import type { DrizzleClient } from '@repo/db';

/**
 * Records whether this system decided a subscription amount mutation. S30 in
 * B9b, S37 and S10 record their decisions; S53 is an agreement price decrease
 * (HOS-2211).
 */
export interface AmountMutationDecisions {
    findLatest(input: {
        readonly subscriptionId: string;
        /** Reads inside the caller's transaction; without it, the process connection. */
        readonly tx?: DrizzleClient;
    }): Promise<{
        readonly transition: 'S30' | 'S37' | 'S10' | 'S53';
        readonly decidedAt: Date;
        /** The agreement version an S53 applies; `null` for every other transition. */
        readonly agreementVersionId: string | null;
    } | null>;
}

/** No amount-mutation decision reader is registered. */
export const noAmountMutationDecisions: AmountMutationDecisions = {
    async findLatest() {
        return null;
    }
};
