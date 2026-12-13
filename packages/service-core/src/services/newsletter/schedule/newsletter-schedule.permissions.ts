import { PermissionEnum, ServiceErrorCode } from '@repo/schemas';
import type { Actor } from '../../../types/index.js';
import { ServiceError } from '../../../types/index.js';

function requirePermission({
    actor,
    permission
}: {
    readonly actor: Actor;
    readonly permission: PermissionEnum;
}): void {
    if (!actor.id || !actor.permissions.includes(permission)) {
        throw new ServiceError(
            ServiceErrorCode.FORBIDDEN,
            `Permission denied: ${permission} required`
        );
    }
}

/** Require permission to read newsletter templates. */
export function checkCanViewSchedule({ actor }: { readonly actor: Actor }): void {
    requirePermission({ actor, permission: PermissionEnum.NEWSLETTER_SCHEDULE_VIEW });
}

/** Require permission to create or version newsletter templates. */
export function checkCanWriteSchedule({ actor }: { readonly actor: Actor }): void {
    requirePermission({ actor, permission: PermissionEnum.NEWSLETTER_SCHEDULE_WRITE });
}

/** Require permission to control newsletter scheduling. */
export function checkCanManageSchedule({ actor }: { readonly actor: Actor }): void {
    requirePermission({ actor, permission: PermissionEnum.NEWSLETTER_SCHEDULE_MANAGE });
}
