/**
 * @module utils/proposal-error-details
 *
 * What a commercial proposal refusal publishes in `error.details` (HOS-3273,
 * spec section 12). Both error formatters read it, so they cannot drift.
 */

import { COMMERCIAL_PROPOSAL_REASONS, PROPOSAL_PATH_REASONS } from '@repo/schemas';

const PROPOSAL_REASONS: ReadonlySet<string> = new Set(Object.values(COMMERCIAL_PROPOSAL_REASONS));

const PATH_REASONS: ReadonlySet<string> = new Set(PROPOSAL_PATH_REASONS);

/** Whether a reason belongs to the commercial proposal API. */
export function isProposalReason(reason: string | undefined): boolean {
    return reason !== undefined && PROPOSAL_REASONS.has(reason);
}

/**
 * The public details of a proposal refusal: `{ path }` for the content reasons,
 * nothing for any other. Every other field is dropped, so text the user typed
 * never leaves the server, whatever the debug flag says.
 *
 * @param input.reason - The refusal reason
 * @param input.details - The details the service attached
 * @returns `{ path }`, or `undefined`
 */
export function readProposalPublicDetails({
    reason,
    details
}: {
    readonly reason: string | undefined;
    readonly details: unknown;
}): { readonly path: string } | undefined {
    if (reason === undefined || !PATH_REASONS.has(reason)) return undefined;
    if (details === null || typeof details !== 'object') return undefined;
    const { path } = details as { readonly path?: unknown };
    return typeof path === 'string' ? { path } : undefined;
}
