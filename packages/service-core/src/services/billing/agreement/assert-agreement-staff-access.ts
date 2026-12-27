import { PermissionEnum } from '@repo/schemas';
import type { Actor } from '../../../types';
import { hasPermission } from '../../../utils/permission';
import { agreementStaffForbidden } from './agreement-errors.ts';

/**
 * The subscription a staff act resolves to. A payment, manual payment or reconciliation mark
 * passes the subscription row it hangs from.
 */
export interface AgreementStaffSubject {
    readonly class: string;
    readonly payerSubscriptionId: string | null;
}

/** Whether a subscription row belongs to a commercial agreement: its payer or one of its children. */
export function isAgreementRow(subject: AgreementStaffSubject): boolean {
    return subject.class === 'ACUERDO' || subject.payerSubscriptionId !== null;
}

/**
 * Agreement staff gate (HOS-2211 D25, AC-10.3): a staff act on an agreement row also needs
 * `BILLING_MANAGE_AGREEMENTS`, on top of the permission its route already asks for.
 *
 * Call it right after the first lookup of the row (the 404) and before any other business rule
 * of the act or preview. Customer acts never call it. Rows outside an agreement pass untouched.
 *
 * @param input.actor - The staff member performing the act
 * @param input.subject - The already loaded subscription the act resolves to
 * @throws ServiceError 403 `ADMINISTRATIVE_ACTION_FORBIDDEN`, without details
 */
export function assertAgreementStaffAccess(input: {
    readonly actor: Actor;
    readonly subject: AgreementStaffSubject;
}): void {
    if (!isAgreementRow(input.subject)) return;
    if (hasPermission(input.actor, PermissionEnum.BILLING_MANAGE_AGREEMENTS)) return;
    throw agreementStaffForbidden();
}
