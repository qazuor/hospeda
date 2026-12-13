import { PermissionEnum } from '@repo/schemas';
import { createSystemActor } from '@repo/service-core';

/**
 * System actor the pending-items conversation unread counts run as (HOS-2756).
 *
 * Same grants as the two existing conversation count routes; every query is
 * scoped to the caller's own id. It lives outside `src/routes` on purpose: it
 * is the service-side actor, not a route permission read, and the staff-bypass
 * guard (`email-unverified-staff-bypass.guard.test.ts`) treats any
 * `PermissionEnum` value in a closed-list route file as a route gate.
 */
export const PENDING_ITEMS_CONVERSATION_ACTOR = createSystemActor({
    jobId: 'user.protected.pending-items',
    permissions: [PermissionEnum.CONVERSATION_VIEW_OWN, PermissionEnum.CONVERSATION_VIEW_ANY]
});
