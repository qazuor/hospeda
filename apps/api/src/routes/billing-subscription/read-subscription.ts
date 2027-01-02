import { billingOptions, eq, getDb, plans, planVersions, subscriptions, users } from '@repo/db';
import type { EntityRef } from '@repo/schemas';
import { buildSubscriptionEntityRef, describeEntityRefPerson } from '@repo/service-core';

/** Read a subscription and its account subject from the persisted row. */
export async function readSubscription(subscriptionId: string) {
    const [found] = await getDb()
        .select({
            id: subscriptions.id,
            userId: subscriptions.userId,
            vertical: subscriptions.vertical,
            billingOptionId: subscriptions.billingOptionId,
            declaredPayerEmail: subscriptions.declaredPayerEmail,
            status: subscriptions.status,
            class: subscriptions.class,
            paymentMethod: subscriptions.paymentMethod,
            nextChargeAt: subscriptions.nextChargeAt,
            serviceEndsAt: subscriptions.serviceEndsAt,
            createdAt: subscriptions.createdAt,
            subjectName: users.displayName,
            subjectEmail: users.email,
            subjectFirstName: users.firstName,
            subjectLastName: users.lastName,
            subjectDeletedAt: users.deletedAt,
            planName: plans.name,
            planSlug: plans.slug,
            planId: plans.id,
            planVersionId: planVersions.id,
            cycle: billingOptions.cycle,
            amountMinor: billingOptions.amount,
            currency: billingOptions.currency
        })
        .from(subscriptions)
        .leftJoin(users, eq(subscriptions.userId, users.id))
        .leftJoin(planVersions, eq(subscriptions.planVersionId, planVersions.id))
        .leftJoin(plans, eq(planVersions.planId, plans.id))
        .leftJoin(billingOptions, eq(subscriptions.billingOptionId, billingOptions.id))
        .where(eq(subscriptions.id, subscriptionId))
        .limit(1);
    if (!found) return null;
    const {
        subjectName,
        subjectEmail,
        subjectFirstName,
        subjectLastName,
        subjectDeletedAt,
        planName,
        planSlug,
        planId,
        planVersionId,
        cycle,
        amountMinor,
        currency,
        ...row
    } = found;
    const person = row.userId
        ? {
              displayName: subjectName,
              firstName: subjectFirstName,
              lastName: subjectLastName,
              email: subjectEmail,
              deletedAt: subjectDeletedAt
          }
        : null;
    const described = describeEntityRefPerson(person);
    // A closed account keeps placeholders instead of data: none of them names anybody.
    const closed = described?.deleted === true && described.name === null;
    return {
        row: { ...row, planVersionId },
        subjectId: row.userId,
        subject: row.userId
            ? {
                  id: row.userId,
                  ...(subjectName && !closed ? { displayName: subjectName } : {}),
                  ...(subjectEmail && !closed ? { email: subjectEmail } : {}),
                  ...(described?.deleted ? { deleted: true } : {})
              }
            : undefined,
        /** What names this subscription to staff; never send it to the owner (HOS-4573). */
        naming: {
            person,
            planName,
            planSlug,
            cycle
        },
        currentPlan: planName && planSlug && cycle ? { planName, planSlug, cycle } : undefined,
        currentBillingOption:
            row.billingOptionId &&
            planName &&
            planSlug &&
            planId &&
            planVersionId &&
            cycle &&
            amountMinor !== null &&
            currency === 'ARS'
                ? {
                      billingOptionId: row.billingOptionId,
                      planId,
                      planName,
                      planSlug,
                      planVersionId,
                      cycle,
                      amountMinor,
                      currency,
                      current: true
                  }
                : undefined
    };
}

/**
 * The reference that tells staff whose subscription they are about to act on: person, email,
 * plan, vertical and cycle (HOS-4573). It reads nothing: every fact comes from `found`.
 *
 * @param found - What {@link readSubscription} answered.
 * @returns The reference.
 */
export function subscriptionRefOf(
    found: NonNullable<Awaited<ReturnType<typeof readSubscription>>>
): Promise<EntityRef> {
    return buildSubscriptionEntityRef({
        ...found.naming,
        id: found.row.id,
        vertical: found.row.vertical,
        status: found.row.status
    });
}
