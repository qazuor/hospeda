import type { VerticalEnum } from '@repo/schemas';

/** Reconciles publication surplus after an applied scheduled plan change. */
export interface SurplusStep {
    /** Applies the owner's keep selection to the new effective publication limits. */
    reconcile(input: {
        readonly userId: string;
        readonly vertical: VerticalEnum;
        /** The common listings to keep. Empty when the owner chose none. */
        readonly keepListingIds: readonly string[];
        /** The units of complexes and hotels to keep. Empty when the owner chose none. */
        readonly keepUnitIds: readonly string[];
    }): Promise<void>;
}
