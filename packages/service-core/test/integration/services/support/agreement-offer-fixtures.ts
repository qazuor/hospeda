import { type DrizzleClient, plans, planVersions } from '@repo/db';
import { type AgreementCreateRequest, PermissionEnum, type VerticalValue } from '@repo/schemas';
import type { Actor } from '../../../../src/types/index.js';

/** Seeds a private plan of a vertical with one current version, ready to be offered. */
export async function seedPrivatePlanVersion(
    tx: DrizzleClient,
    input: {
        readonly vertical: VerticalValue;
        readonly current?: boolean;
        readonly inheritsTouristVip?: boolean;
        readonly paymentMethods?: ('CARD' | 'MANUAL')[];
    }
): Promise<string> {
    const { vertical } = input;
    const originPlanId = crypto.randomUUID();
    const planId = crypto.randomUUID();
    const planVersionId = crypto.randomUUID();
    await tx
        .insert(plans)
        .values({ id: originPlanId, vertical, slug: originPlanId, name: 'Public origin' });
    await tx.insert(plans).values({
        id: planId,
        vertical,
        slug: planId,
        name: 'Private plan',
        visibility: 'PRIVATE',
        originPlanId
    });
    await tx.insert(planVersions).values({
        id: planVersionId,
        planId,
        vertical,
        visibility: 'PRIVATE',
        rank: 0,
        sellable: false,
        current: input.current ?? true,
        trialDays: 0,
        allowsPause: false,
        inheritsTouristVip: input.inheritsTouristVip ?? false,
        ...(input.paymentMethods ? { paymentMethods: input.paymentMethods } : {})
    });
    return planVersionId;
}

/** A staff member who holds the agreements permission and no role that would imply it. */
export function agreementStaff(
    id: string,
    permissions: readonly PermissionEnum[] = [PermissionEnum.BILLING_MANAGE_AGREEMENTS]
): Actor {
    return { id, roles: [], permissions };
}

/** A valid CARD monthly offer to an existing customer. */
export function offerRequest(
    input: Pick<AgreementCreateRequest, 'lines'> &
        Partial<AgreementCreateRequest> & { readonly userId: string }
): AgreementCreateRequest {
    const { userId, ...overrides } = input;
    return {
        customer: { kind: 'EXISTING', userId },
        tradeName: 'Costa Group',
        paymentMethod: 'CARD',
        cycle: 'monthly',
        amountMinor: 50_000,
        graceDays: 5,
        items: [],
        ...overrides
    };
}
