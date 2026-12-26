/**
 * Refusals and the permission gate of administrative action 28 over private
 * plans (HOS-2211).
 */
import {
    type PrivatePlanComplementRefusal,
    type PrivatePlanRejection,
    ServiceErrorCode
} from '@repo/schemas';
import { isAdministrativeActionPermitted } from '@repo/verticals';
import type { Actor } from '../../types';
import { ServiceError } from '../../types';
import { isSystemActor } from '../../utils/system-actor.js';

/** Administrative action 28 owns commercial agreements and their private plans. */
export const PRIVATE_PLAN_ACTION = 'ACC_28' as const;

const CODES: Readonly<Record<PrivatePlanRejection, ServiceErrorCode>> = {
    ADMINISTRATIVE_ACTION_FORBIDDEN: ServiceErrorCode.FORBIDDEN,
    PRIVATE_PLAN_NOT_FOUND: ServiceErrorCode.NOT_FOUND,
    PRIVATE_PLAN_BASE_NOT_FOUND: ServiceErrorCode.NOT_FOUND,
    PRIVATE_PLAN_SLUG_TAKEN: ServiceErrorCode.ALREADY_EXISTS,
    PRIVATE_PLAN_CONCURRENT_PUBLISH: ServiceErrorCode.ALREADY_EXISTS,
    PRIVATE_PLAN_BASE_VERTICAL_MISMATCH: ServiceErrorCode.VALIDATION_ERROR,
    PRIVATE_PLAN_BASE_HAS_ROLE: ServiceErrorCode.VALIDATION_ERROR,
    PRIVATE_PLAN_COMPLEMENT_NOT_APPLICABLE: ServiceErrorCode.VALIDATION_ERROR,
    PRIVATE_PLAN_INVALID_VALUES: ServiceErrorCode.VALIDATION_ERROR
};

/** Builds one private plan refusal. */
export function privatePlanRejection(input: {
    readonly reason: PrivatePlanRejection;
    readonly message: string;
    readonly details?: unknown;
}): ServiceError {
    return new ServiceError(CODES[input.reason], input.message, input.details, input.reason);
}

/** A complement that cannot be folded, naming the add-on version and why. */
export function complementRefusal(input: {
    readonly addonVersionId: string;
    readonly why: PrivatePlanComplementRefusal;
}): ServiceError {
    return privatePlanRejection({
        reason: 'PRIVATE_PLAN_COMPLEMENT_NOT_APPLICABLE',
        message: 'The add-on cannot be a complement of this private plan',
        details: { addonVersionId: input.addonVersionId, why: input.why }
    });
}

/** Fails closed, before any read, for an actor who cannot perform action 28. */
export function assertPrivatePlanActionPermitted({ actor }: { readonly actor?: Actor }): void {
    if (
        !actor ||
        !Array.isArray(actor.permissions) ||
        isSystemActor(actor) ||
        !isAdministrativeActionPermitted({
            action: PRIVATE_PLAN_ACTION,
            actorPermissions: actor.permissions
        })
    ) {
        throw privatePlanRejection({
            reason: 'ADMINISTRATIVE_ACTION_FORBIDDEN',
            message: 'Forbidden'
        });
    }
}
