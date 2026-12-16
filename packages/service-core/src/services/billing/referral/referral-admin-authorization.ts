import { PermissionEnum, type ReferralAdminRejection, ServiceErrorCode } from '@repo/schemas';
import type { Actor } from '../../../types/index.js';
import { ServiceError } from '../../../types/index.js';
import { isSystemActor } from '../../../utils/system-actor.js';

export type { ReferralAdminRejection } from '@repo/schemas';
export { REFERRAL_ADMIN_REJECTIONS } from '@repo/schemas';

const REJECTION_CODES: Readonly<Record<ReferralAdminRejection, ServiceErrorCode>> = {
    REFERRAL_ADMIN_FORBIDDEN: ServiceErrorCode.FORBIDDEN,
    REFERRAL_NOT_FOUND: ServiceErrorCode.NOT_FOUND,
    REFERRAL_REWARD_NOT_FOUND: ServiceErrorCode.NOT_FOUND,
    REFERRAL_NOT_VOIDABLE: ServiceErrorCode.ALREADY_EXISTS,
    REFERRAL_REWARD_NOT_VOIDABLE: ServiceErrorCode.ALREADY_EXISTS,
    REFERRAL_REWARD_IN_FLIGHT: ServiceErrorCode.ALREADY_EXISTS,
    REFERRAL_PROGRAM_STALE: ServiceErrorCode.ALREADY_EXISTS,
    INVALID_REFERRAL_PROGRAM_INPUT: ServiceErrorCode.VALIDATION_ERROR,
    REFERRAL_REWARD_NOT_STUCK: ServiceErrorCode.ALREADY_EXISTS,
    REFERRAL_REWARD_RETRY_UNSAFE: ServiceErrorCode.ALREADY_EXISTS,
    REFERRAL_REWARD_CLAIM_UNREADABLE: ServiceErrorCode.ALREADY_EXISTS
};

/**
 * Builds a typed rejection of the referral admin service.
 * @param args.reason - The closed rejection reason.
 * @param args.message - A safe message; never raw query details.
 * @returns The error to throw.
 */
export function referralAdminRejection(args: {
    readonly reason: ReferralAdminRejection;
    readonly message: string;
}): ServiceError {
    return new ServiceError(REJECTION_CODES[args.reason], args.message, undefined, args.reason);
}

/**
 * Requires `BILLING_MANAGE_REFERRALS` before any database access. System actors are
 * refused: this is a human administrative act.
 * @param args.actor - The acting user.
 * @returns The same actor, narrowed to defined.
 * @throws ServiceError with reason `REFERRAL_ADMIN_FORBIDDEN`.
 */
export function assertReferralAdminPermitted(args: { readonly actor?: Actor }): Actor {
    const actor = args.actor;
    if (
        !actor ||
        !Array.isArray(actor.permissions) ||
        isSystemActor(actor) ||
        !actor.permissions.includes(PermissionEnum.BILLING_MANAGE_REFERRALS)
    ) {
        throw referralAdminRejection({
            reason: 'REFERRAL_ADMIN_FORBIDDEN',
            message: 'Forbidden'
        });
    }
    return actor;
}
