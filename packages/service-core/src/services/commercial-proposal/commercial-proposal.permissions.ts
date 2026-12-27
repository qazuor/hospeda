/**
 * @module services/commercial-proposal/commercial-proposal.permissions
 *
 * The one permission check of the commercial proposal service (HOS-3250, spec
 * section 14). Only the permission counts, never a role (P16).
 */

import { PermissionEnum, ServiceErrorCode } from '@repo/schemas';
import type { Actor } from '../../types/index.js';
import { ServiceError } from '../../types/index.js';

/**
 * Requires `COMMERCIAL_PROPOSAL_MANAGE`. Every operation calls it before reading
 * any row, so an existing id and an unknown one answer the same (AC-5.3).
 *
 * @param actor - The actor performing the action
 * @throws {ServiceError} FORBIDDEN when the actor lacks the permission
 */
export function assertCanManageProposals(actor: Actor): void {
    if (actor.permissions.includes(PermissionEnum.COMMERCIAL_PROPOSAL_MANAGE)) return;
    throw new ServiceError(
        ServiceErrorCode.FORBIDDEN,
        `Permission denied: ${PermissionEnum.COMMERCIAL_PROPOSAL_MANAGE} required`
    );
}
