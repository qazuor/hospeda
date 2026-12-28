import { ServiceErrorCode } from '@repo/schemas';
import { ServiceError } from '../../../types';

/** Closed refusal vocabulary for agreement-managed commercial acts. */
export type AgreementRefusalReason =
    | 'AGREEMENT_CHILD_ACT_ON_PAYER'
    | 'AGREEMENT_PAUSE_NOT_AVAILABLE'
    | 'AGREEMENT_COURTESY_NOT_AVAILABLE'
    | 'AGREEMENT_MANAGED'
    | 'AGREEMENT_ADDONS_NOT_AVAILABLE'
    | 'AGREEMENT_NOT_CARD'
    | 'AGREEMENT_NOT_LIVE'
    | 'AGREEMENT_VERSION_NOT_OFFERED'
    | 'AGREEMENT_ALREADY_OFFERED'
    | 'AGREEMENT_ALREADY_LIVE'
    | 'VERTICAL_IN_AGREEMENT'
    | 'PERMANENT_GRANT_VERTICAL_IN_AGREEMENT'
    | 'AGREEMENT_TOURIST_VIP_REDUNDANT';

function conflict(
    reason: AgreementRefusalReason,
    details?: { readonly payerSubscriptionId: string } | { readonly existingAgreementId: string }
): ServiceError {
    return new ServiceError(ServiceErrorCode.ALREADY_EXISTS, reason, details, reason);
}

/** Redirect an act to the aggregate payer, after ownership has been checked. */
export function agreementChildActOnPayer(input: {
    readonly payerSubscriptionId: string;
}): ServiceError {
    return conflict('AGREEMENT_CHILD_ACT_ON_PAYER', input);
}
/** Agreements do not support pause (D15). */
export const agreementPauseNotAvailable = (): ServiceError =>
    conflict('AGREEMENT_PAUSE_NOT_AVAILABLE');
/** Agreements do not support temporary courtesy (D19). */
export const agreementCourtesyNotAvailable = (): ServiceError =>
    conflict('AGREEMENT_COURTESY_NOT_AVAILABLE');
/** Plans and promotions are managed by immutable agreement versions. */
export const agreementManaged = (): ServiceError => conflict('AGREEMENT_MANAGED');
/** Agreement coverage cannot be extended by add-ons (D20). */
export const agreementAddonsNotAvailable = (): ServiceError =>
    conflict('AGREEMENT_ADDONS_NOT_AVAILABLE');
/** Provider authorization is unavailable for a manual agreement. */
export const agreementNotCard = (): ServiceError => conflict('AGREEMENT_NOT_CARD');
/** The agreement is no longer an open offer. */
export const agreementNotLive = (): ServiceError => conflict('AGREEMENT_NOT_LIVE');
/** The version is not the first terms of an open offer. */
export const agreementVersionNotOffered = (): ServiceError =>
    conflict('AGREEMENT_VERSION_NOT_OFFERED');
/**
 * The customer already has an agreement waiting to be accepted (AC-1.4). Without details when the
 * offer that got there first is no longer open to be named.
 */
export const agreementAlreadyOffered = (input?: {
    readonly existingAgreementId: string;
}): ServiceError => conflict('AGREEMENT_ALREADY_OFFERED', input);
/** The customer already has a live agreement that is not ending (AC-1.4). */
export const agreementAlreadyLive = (input: {
    readonly existingAgreementId: string;
}): ServiceError => conflict('AGREEMENT_ALREADY_LIVE', input);
/** The chosen account is closed, banned or a system account (AC-18.9). */
export const agreementCustomerUnavailable = (): ServiceError =>
    new ServiceError(
        ServiceErrorCode.VALIDATION_ERROR,
        'AGREEMENT_CUSTOMER_UNAVAILABLE',
        undefined,
        'AGREEMENT_CUSTOMER_UNAVAILABLE'
    );
/** An ordinary commitment cannot overlap an agreement vertical. */
export const verticalInAgreement = (): ServiceError => conflict('VERTICAL_IN_AGREEMENT');
/** Permanent grants cannot overlap an agreement vertical (D8). */
export const permanentGrantVerticalInAgreement = (): ServiceError =>
    conflict('PERMANENT_GRANT_VERTICAL_IN_AGREEMENT');
/** An explicit tourist line cannot duplicate inherited VIP benefits. */
export const agreementTouristVipRedundant = (): ServiceError =>
    new ServiceError(
        ServiceErrorCode.VALIDATION_ERROR,
        'AGREEMENT_TOURIST_VIP_REDUNDANT',
        undefined,
        'AGREEMENT_TOURIST_VIP_REDUNDANT'
    );

/** A staff act on an agreement row without the agreements permission (D25). No details. */
export const agreementStaffForbidden = (): ServiceError =>
    new ServiceError(
        ServiceErrorCode.FORBIDDEN,
        'Administrative action forbidden',
        undefined,
        'ADMINISTRATIVE_ACTION_FORBIDDEN'
    );

/** Identify children through their dedicated payment method, never their class. */
export function isAgreementChildRow(row: { readonly paymentMethod: string | null }): boolean {
    return row.paymentMethod === 'AGREEMENT';
}

/** Reject an act on a child when the same act is available on its payer. */
export function assertNotAgreementChild(row: {
    readonly paymentMethod: string | null;
    readonly payerSubscriptionId: string | null;
}): void {
    if (!isAgreementChildRow(row)) return;
    if (!row.payerSubscriptionId) throw new Error('Agreement child has no payer');
    throw agreementChildActOnPayer({ payerSubscriptionId: row.payerSubscriptionId });
}
