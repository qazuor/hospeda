/**
 * @module services/platformSettings/proposal-defaults
 *
 * How the stored `commercial.proposalDefaults` row reads (HOS-3250).
 */

import type { PlatformSettingRecord } from '@repo/db';
import {
    COMMERCIAL_PROPOSAL_DEFAULTS,
    type CommercialProposalDefaults,
    CommercialProposalDefaultsSchema
} from '@repo/schemas';

/** Input of {@link parseProposalDefaults}. */
export interface ParseProposalDefaultsInput {
    readonly row: PlatformSettingRecord | null | undefined;
    /** Called when a row exists but does not pass the schema. */
    readonly onInvalid: (issues: readonly unknown[]) => void;
}

/**
 * The defaults in force: the stored ones, or the built-in ones when the row is
 * missing or invalid.
 *
 * @param input - The stored row and what to do when it is invalid
 * @returns The validity and conditions new drafts start with
 */
export function parseProposalDefaults({
    row,
    onInvalid
}: ParseProposalDefaultsInput): CommercialProposalDefaults {
    if (!row) return COMMERCIAL_PROPOSAL_DEFAULTS;
    const parsed = CommercialProposalDefaultsSchema.safeParse(row.value);
    if (parsed.success) return parsed.data;
    onInvalid(parsed.error.issues);
    return COMMERCIAL_PROPOSAL_DEFAULTS;
}
