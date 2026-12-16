import type { ConversationVertical } from '@repo/schemas';
import { ConversationVerticalSchema, PublicationStatusEnum } from '@repo/schemas';
import type { BusinessListingInput } from '@/lib/account/business-page';
import { hostAnalyticsApi } from '@/lib/api/endpoints-protected';

/** One row for a vertical with owned, non-purged listings. */
export type OwnerInquirySummaryRow = { readonly vertical: ConversationVertical } & (
    | { readonly status: 'ready'; readonly responseRatePct: number; readonly monthlyCount: number }
    | { readonly status: 'locked' | 'error' }
);

/** Read each vertical through the same gated analytics endpoints as the listing screens. */
export async function loadOwnerInquirySummary({
    listings,
    cookieHeader
}: {
    readonly listings: ReadonlyArray<Pick<BusinessListingInput, 'vertical' | 'publicationStatus'>>;
    readonly cookieHeader?: string;
}): Promise<readonly OwnerInquirySummaryRow[]> {
    const verticals = new Set(
        listings
            .filter((listing) => listing.publicationStatus !== PublicationStatusEnum.PURGED)
            .map((listing) => listing.vertical)
    );
    return Promise.all(
        ConversationVerticalSchema.options
            .filter((vertical) => verticals.has(vertical))
            .map(async (vertical): Promise<OwnerInquirySummaryRow> => {
                try {
                    const [rate, trend] = await Promise.all([
                        hostAnalyticsApi.getResponseRate({ vertical, cookieHeader }),
                        hostAnalyticsApi.getInquiryTrend({ vertical, cookieHeader, months: 1 })
                    ]);
                    const locked = [rate, trend].some(
                        (result) => !result.ok && result.error.code === 'ENTITLEMENT_REQUIRED'
                    );
                    if (locked) return { vertical, status: 'locked' };
                    const latest = trend.ok ? trend.data.months[0] : undefined;
                    if (!rate.ok || !latest) return { vertical, status: 'error' };
                    return {
                        vertical,
                        status: 'ready',
                        responseRatePct: rate.data.responseRatePct,
                        monthlyCount: latest.count
                    };
                } catch {
                    return { vertical, status: 'error' };
                }
            })
    );
}
