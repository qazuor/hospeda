/**
 * Audit entry of a commercial proposal mutation (HOS-3284, spec section 14).
 *
 * @module routes/commercial-proposals/admin/audit
 */

import { AuditEventType, auditLog } from '../../../utils/audit-logger';

/** Input of {@link auditProposalMutation}. */
export interface AuditProposalMutationInput {
    readonly actorId: string;
    readonly proposalId: string;
    readonly action: 'create' | 'update' | 'delete';
    /** For example `save_draft`. */
    readonly operation: string;
    /** The version the mutation touched; linking an account has none. */
    readonly versionNumber?: number;
}

/**
 * Writes the audit entry. Its metadata carries only the operation and, when it
 * applies, the version number: never a name, an email, an amount or a message.
 *
 * @param input - Who did what to which proposal
 */
export function auditProposalMutation({
    actorId,
    proposalId,
    action,
    operation,
    versionNumber
}: AuditProposalMutationInput): void {
    auditLog({
        auditEvent: AuditEventType.BILLING_MUTATION,
        actorId,
        action,
        resourceType: 'commercial_proposal',
        resourceId: proposalId,
        metadata: { operation, ...(versionNumber === undefined ? {} : { versionNumber }) }
    });
}
