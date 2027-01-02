import type {
    AdminAgreementDetailResponse,
    AdminAgreementEligibilityResponse
} from '@repo/schemas';
import { z } from 'zod';
import { isApiError } from '@/lib/errors';

const conflictSchema = z.object({
    error: z.object({
        reason: z.literal('AGREEMENT_CUSTOMER_EXISTS'),
        details: z.object({ userId: z.string().uuid() })
    })
});

/** The account an offer for a new customer was refused for, or `null` for any other body. */
export function existingCustomerId(body: unknown): string | null {
    const parsed = conflictSchema.safeParse(body);
    return parsed.success ? parsed.data.error.details.userId : null;
}

/** Why an offer that was being replaced is no longer the one on the table. */
export type AgreementOfferGone = 'activated' | 'expired' | 'withdrawn' | 'ended' | 'replaced';

/** What happened to the offer `versionId` according to a detail read now; null while it stands. */
export function agreementOfferGone({
    detail,
    versionId
}: {
    readonly detail: AdminAgreementDetailResponse;
    readonly versionId: string | undefined;
}): AgreementOfferGone | null {
    if (detail.status === 'ACTIVE') return 'activated';
    if (detail.status === 'WITHDRAWN')
        return detail.endReason === 'OFFER_EXPIRED' ? 'expired' : 'withdrawn';
    if (detail.status === 'ENDED') return 'ended';
    const offered = detail.versions.find((version) => version.status === 'OFFERED');
    return offered && offered.versionId === versionId ? null : 'replaced';
}

/** A lost answer or a server failure: the write may or may not have happened. */
export function isUncertainOutcome({ error }: { readonly error: unknown }): boolean {
    return !isApiError(error) || error.status >= 500;
}

/** Titles of the offer being replaced are its own: the server abandons them with it. */
export function replacementEligibility({
    eligibility
}: {
    readonly eligibility: AdminAgreementEligibilityResponse | null;
}): AdminAgreementEligibilityResponse | null {
    if (!eligibility) return null;
    const warnings = eligibility.warnings.filter(({ row }) => row.paymentMethod !== 'AGREEMENT');
    return { ...eligibility, warnings };
}
