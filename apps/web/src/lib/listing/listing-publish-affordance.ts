/**
 * Resolves the server's publish decision once per listed business vertical.
 * A missing session or failed read always leaves the affordance fail-closed.
 */
import { PublicationStatusEnum } from '@repo/schemas';
import { type PublishVerticalSlug, publishApi } from '@/lib/api/endpoints-protected';
import type { OwnerListingSummaryWithState } from '@/lib/listing/owner-listings';
import { webLogger } from '@/lib/logger';
import {
    type PublishAffordance,
    resolvePublishAffordance,
    UNKNOWN_PUBLISH_AFFORDANCE
} from '@/lib/publish/subscribe-button';

/** API boundary injected by tests; production uses the protected endpoint client. */
type SubscribeDestinationApi = Pick<typeof publishApi, 'subscribeDestination'>;

/**
 * Reads subscribe-destination for each vertical with a draft or a billing-unpublished listing.
 * HOS-2023: billing-unpublished venues also need the server publish decision to show republish.
 *
 * @param input.listings - The cards rendered by the owner index.
 * @param input.cookieHeader - Authenticated SSR cookie header, if present.
 * @param input.api - Optional endpoint implementation for isolated tests.
 * @returns A per-vertical server-derived affordance map.
 */
export async function resolveListingPublishAffordances({
    listings,
    cookieHeader,
    api = publishApi
}: {
    readonly listings: readonly OwnerListingSummaryWithState[];
    readonly cookieHeader?: string;
    readonly api?: SubscribeDestinationApi;
}): Promise<Map<PublishVerticalSlug, PublishAffordance>> {
    const verticals = [
        ...new Set(
            listings
                .filter(
                    (listing) =>
                        listing.publicationStatus === PublicationStatusEnum.DRAFT ||
                        listing.publicationStatus === PublicationStatusEnum.UNPUBLISHED_BY_BILLING
                )
                .map((listing) => listing.vertical)
        )
    ];

    const pairs = await Promise.all(
        verticals.map(
            async (vertical) =>
                [
                    vertical,
                    await resolveVerticalPublishAffordance({ vertical, cookieHeader, api })
                ] as const
        )
    );

    return new Map(pairs);
}

/**
 * Reads the server's publish decision for ONE vertical. A missing session or a
 * failed read always yields the fail-closed affordance, never a throw.
 *
 * @param input.vertical - The listing vertical.
 * @param input.cookieHeader - Authenticated SSR cookie header, if present.
 * @param input.api - Optional endpoint implementation for isolated tests.
 * @returns The server-derived affordance, or {@link UNKNOWN_PUBLISH_AFFORDANCE}.
 */
export async function resolveVerticalPublishAffordance({
    vertical,
    cookieHeader,
    api = publishApi
}: {
    readonly vertical: PublishVerticalSlug;
    readonly cookieHeader?: string;
    readonly api?: SubscribeDestinationApi;
}): Promise<PublishAffordance> {
    if (!cookieHeader) return UNKNOWN_PUBLISH_AFFORDANCE;
    try {
        const result = await api.subscribeDestination({ vertical, cookieHeader });
        const affordance = resolvePublishAffordance({ result });
        if (!result.ok) {
            webLogger.warn('[comercio] subscribe-destination read failed', {
                vertical,
                error: result.error
            });
        }
        return affordance;
    } catch (error) {
        webLogger.warn('[comercio] subscribe-destination request failed', {
            vertical,
            error: error instanceof Error ? error.message : String(error)
        });
        return UNKNOWN_PUBLISH_AFFORDANCE;
    }
}
