/**
 * @module services/commercial-proposal/proposal-status
 *
 * Derived status and validity of a commercial proposal (HOS-3250, spec section
 * 11). Expiry is read, never written: no scheduled job touches it. Every
 * function takes the clock as a parameter.
 */

import type {
    CommercialProposalOutcome,
    CommercialProposalStatus,
    CommercialProposalVersionStatus
} from '@repo/schemas';
import { getLocalDateString } from '@repo/utils';

/** The stored fields of a proposal its status depends on. */
export interface ProposalStatusProposal {
    /** Set once the proposal became an agreement (phase 5). */
    readonly agreementId?: string | null;
    /** Set by the retention job. */
    readonly erasedAt: Date | null;
    /** The recorded answer of the customer. */
    readonly outcome: CommercialProposalOutcome | null;
}

/** The stored fields of a version the status depends on. */
export interface ProposalStatusVersion {
    readonly versionNumber: number;
    readonly status: CommercialProposalVersionStatus;
    /** `YYYY-MM-DD`, set when issued. */
    readonly validUntil: string | null;
}

/** Input of {@link resolveProposalStatus}. */
export interface ResolveProposalStatusInput<TVersion extends ProposalStatusVersion> {
    readonly proposal: ProposalStatusProposal;
    readonly versions: readonly TVersion[];
    readonly now: Date;
}

/** Output of {@link resolveProposalStatus}. */
export interface ResolveProposalStatusOutput<TVersion extends ProposalStatusVersion> {
    readonly status: CommercialProposalStatus;
    /** The stored answer to show beside the status: only for `ERASED`. */
    readonly showsOutcome: CommercialProposalOutcome | null;
    /** The issued version with the highest number, if any. */
    readonly lastIssuedVersion: TVersion | null;
}

/**
 * Last day a version issued at `issuedAt` is valid, inclusive: the issue date in
 * Argentina plus the validity days.
 *
 * @param input.issuedAt - The issue instant
 * @param input.validityDays - Days of validity
 * @returns The date as `YYYY-MM-DD`
 */
export function computeProposalValidUntil({
    issuedAt,
    validityDays
}: {
    readonly issuedAt: Date;
    readonly validityDays: number;
}): string {
    const [year = 0, month = 1, day = 1] = getLocalDateString({ instant: issuedAt })
        .split('-')
        .map(Number);
    const date = new Date(Date.UTC(year, month - 1, day));
    date.setUTCDate(date.getUTCDate() + validityDays);
    return date.toISOString().slice(0, 10);
}

/**
 * Whether today in Argentina is after the last valid day.
 *
 * @param input.validUntil - Last valid day, `YYYY-MM-DD`
 * @param input.now - The current instant
 * @returns `true` once the validity ended
 */
export function isProposalPastValidity({
    validUntil,
    now
}: {
    readonly validUntil: string;
    readonly now: Date;
}): boolean {
    return getLocalDateString({ instant: now }) > validUntil;
}

/**
 * Derives the status shown to staff. Precedence: `CONVERTED`, `ERASED`, `DRAFT`,
 * `ACCEPTED` or `REJECTED` (whatever the date), `EXPIRED`, `ISSUED`.
 *
 * @param input - The proposal, its versions and the clock
 * @returns The status, the outcome to show beside it and the last issued version
 */
export function resolveProposalStatus<TVersion extends ProposalStatusVersion>({
    proposal,
    versions,
    now
}: ResolveProposalStatusInput<TVersion>): ResolveProposalStatusOutput<TVersion> {
    const lastIssuedVersion = versions.reduce<TVersion | null>(
        (latest, version) =>
            version.status === 'ISSUED' &&
            (latest === null || version.versionNumber > latest.versionNumber)
                ? version
                : latest,
        null
    );
    const result = (
        status: CommercialProposalStatus,
        showsOutcome: CommercialProposalOutcome | null = null
    ): ResolveProposalStatusOutput<TVersion> => ({ status, showsOutcome, lastIssuedVersion });

    if (proposal.agreementId) return result('CONVERTED');
    if (proposal.erasedAt) return result('ERASED', proposal.outcome);
    if (versions.some((version) => version.status === 'DRAFT')) return result('DRAFT');
    if (proposal.outcome) return result(proposal.outcome);

    const validUntil = lastIssuedVersion?.validUntil;
    if (validUntil && isProposalPastValidity({ validUntil, now })) return result('EXPIRED');
    return result('ISSUED');
}
