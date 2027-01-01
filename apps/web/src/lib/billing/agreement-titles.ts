/**
 * The activated agreement as the customer's plan (HOS-3460, AC-3.20), read from their own
 * agreements. One entry per included vertical; an offer not yet activated is not a plan.
 * Client-only: it reads through the signed-in session.
 *
 * @module lib/billing/agreement-titles
 */
import type { AgreementsMineResponse, VerticalEnum } from '@repo/schemas';
import { agreementsApi } from '@/lib/api/endpoints-protected-agreements';

/** The customer's agreed plan in one vertical. */
export interface AgreementTitle {
    readonly vertical: `${VerticalEnum}`;
    readonly planName: string;
    /** The state of the agreement's payer. */
    readonly status: string;
    readonly nextCharge: { readonly at: string } | null;
    readonly graceEndsAt: string | null;
    readonly serviceEndsAt: string | null;
}

/** The agreed plans carried by the own read of agreements. */
export function toAgreementTitles({
    response
}: {
    readonly response: AgreementsMineResponse;
}): readonly AgreementTitle[] {
    return response.agreements.flatMap(({ status, payer, version }) => {
        if (status !== 'ACTIVE' || !payer) return [];
        // Only an ACTIVE card payer is charged on its own; a manual one has no automatic date.
        const chargedAt =
            version.paymentMethod === 'CARD' && payer.status === 'ACTIVE'
                ? payer.nextChargeAt
                : null;
        return version.lines.map((line) => ({
            vertical: line.vertical,
            planName: line.planName,
            status: payer.status,
            nextCharge: chargedAt ? { at: chargedAt } : null,
            graceEndsAt: payer.graceEndsAt,
            serviceEndsAt: payer.serviceEndsAt
        }));
    });
}

/** Whether the agreed plan gives service today: a suspension gives none. */
export function agreementGivesService({ status }: { readonly status: string }): boolean {
    return ['ACTIVE', 'CANCEL_SCHEDULED', 'GRACE_PERIOD'].includes(status);
}

/**
 * Reads the signed-in customer's agreed plans. Never rejects.
 *
 * @returns The agreed plans (empty when there are none), or `null` when they could not be
 * read: a caller must not then claim the customer has no plan.
 */
export async function readAgreementTitles(): Promise<readonly AgreementTitle[] | null> {
    try {
        const result = await agreementsApi.mine({});
        return result.ok ? toAgreementTitles({ response: result.data }) : null;
    } catch {
        return null;
    }
}
