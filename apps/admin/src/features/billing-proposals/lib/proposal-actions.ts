import type { CommercialProposalStatus } from '@repo/schemas';

/** What can be done with a proposal, in the order a screen should offer it. */
export const PROPOSAL_ACTIONS = [
    'saveDraft',
    'issue',
    'discardDraft',
    'send',
    'accept',
    'reject',
    'undo',
    'convert',
    'renew',
    'newVersion'
] as const;

/** One action of {@link PROPOSAL_ACTIONS}. */
export type ProposalAction = (typeof PROPOSAL_ACTIONS)[number];

/** Input of {@link getProposalActions}. */
export interface GetProposalActionsInput {
    readonly status: CommercialProposalStatus;
    readonly hasDraft: boolean;
    /** The latest issued version, or `null` when nothing was ever issued. */
    readonly lastIssued: { readonly isExpired: boolean } | null;
    /** Whether the actor also manages agreements; without it `convert` is not offered. */
    readonly canCreateAgreement?: boolean;
}

/**
 * The actions of a proposal (HOS-3250, spec section 11). `convert` also needs the permission
 * over agreements (AC-6.8).
 *
 * @param input - Status of the proposal, whether it has a draft, and its latest issued version
 * @returns The available actions, in the order of {@link PROPOSAL_ACTIONS}
 *
 * @example
 * ```ts
 * getProposalActions({ status: 'EXPIRED', hasDraft: false, lastIssued: { isExpired: true } });
 * // => ['reject', 'renew']
 * ```
 */
export function getProposalActions({
    status,
    hasDraft,
    lastIssued,
    canCreateAgreement = false
}: GetProposalActionsInput): readonly ProposalAction[] {
    if (status === 'ERASED') return [];
    const canStartVersion = !hasDraft && status !== 'CONVERTED';
    const available: Readonly<Record<ProposalAction, boolean>> = {
        saveDraft: hasDraft,
        issue: hasDraft,
        discardDraft: hasDraft,
        // An open draft does not block sending what was already issued.
        send: lastIssued !== null && !lastIssued.isExpired,
        accept: status === 'ISSUED',
        reject: status === 'ISSUED' || status === 'EXPIRED',
        undo: status === 'ACCEPTED' || status === 'REJECTED',
        convert: status === 'ACCEPTED' && canCreateAgreement,
        // Only `EXPIRED` renews: one accepted in time has nothing to renew (AC-4.9).
        renew: canStartVersion && status === 'EXPIRED',
        newVersion: canStartVersion && status !== 'EXPIRED'
    };
    return PROPOSAL_ACTIONS.filter((action) => available[action]);
}
