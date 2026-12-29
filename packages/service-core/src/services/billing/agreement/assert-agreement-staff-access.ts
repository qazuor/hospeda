import { type DrizzleClient, eq, subscriptions } from '@repo/db';
import { PermissionEnum } from '@repo/schemas';
import { resolveAdministrativeActionStep } from '@repo/verticals';
import type { Actor } from '../../../types';
import { hasPermission } from '../../../utils/permission';
import { isSystemActor } from '../../../utils/system-actor';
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

/**
 * Reads a subscription's agreement shape and runs {@link assertAgreementStaffAccess} on it. A
 * refund reaches its subject through the payment's `subscription_id`, a mark through its own.
 *
 * @param input.subscriptionId - The subscription the act hangs from; the gate is a no-op when
 *   the id is absent (an add-on payment is never part of an agreement, D20).
 */
export async function assertAgreementStaffAccessForSubscription(input: {
    readonly actor: Actor;
    readonly subscriptionId: string | null;
    readonly tx: DrizzleClient;
}): Promise<void> {
    if (!input.subscriptionId) return;
    const [row] = await input.tx
        .select({
            class: subscriptions.class,
            payerSubscriptionId: subscriptions.payerSubscriptionId
        })
        .from(subscriptions)
        .where(eq(subscriptions.id, input.subscriptionId))
        .limit(1);
    if (!row) return;
    assertAgreementStaffAccess({ actor: input.actor, subject: row });
}

/**
 * Refuses an `ACC_28` act on the actor's own agreement: an administrative action never has its
 * actor as its subject (rule 5 of `docs/17-autorizacion.md`, HOS-1353). Shared by every staff act
 * on an agreement; the rule itself lives in `resolveAdministrativeActionStep`.
 *
 * Call it as soon as the customer is known, before any write and before answering anything about
 * that account.
 *
 * @param input.actor - The staff member performing the act
 * @param input.customerUserId - The account the agreement belongs to
 * @throws ServiceError 403 `ADMINISTRATIVE_ACTION_FORBIDDEN`, without details
 */
export function assertNotOwnAgreement(input: {
    readonly actor: Actor;
    readonly customerUserId: string;
}): void {
    const step = resolveAdministrativeActionStep({
        action: 'ACC_28',
        actorId: input.actor.id,
        subjectId: input.customerUserId,
        permitted: hasPermission(input.actor, PermissionEnum.BILLING_MANAGE_AGREEMENTS),
        isSystemActor: isSystemActor(input.actor)
    });
    if (!step.allowed) throw agreementStaffForbidden();
}
