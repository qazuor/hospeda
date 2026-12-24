/**
 * @file public-stats-detail-db-port.ts
 * @description Adapter of {@link PublicStatsDetailDbPort} over `PublicStatsReaderModel`
 * (HOS-3217 F2 T-17): the same reader as the snapshot, asked for every interaction
 * kind, longer lists and the stock by listing type.
 */

import { PUBLIC_STATS_ALL_INTERACTION_KINDS, PublicStatsReaderModel } from '@repo/db';
import { PUBLIC_STATS_DETAIL_ROWS, type PublicStatsDetailDbPort } from './public-stats-detail.js';
import { fillSeries } from './public-stats-series.js';

/**
 * Creates the DB port of the detailed mode.
 *
 * @param input.reader - The reader (injectable for tests)
 */
export function createPublicStatsDetailDbPort({
    reader = new PublicStatsReaderModel()
}: {
    readonly reader?: PublicStatsReaderModel;
} = {}): PublicStatsDetailDbPort {
    return {
        async readDetail({ scope, window, unit }) {
            const limit = PUBLIC_STATS_DETAIL_ROWS;
            const [listings, byType, inquiries, clicks, reviews, categories, destinations] =
                await Promise.all([
                    reader.countPublishedListings({ scope }),
                    reader.countPublishedListingsByType({ scope }),
                    reader.countInquiries({ scope, window, unit }),
                    reader.countContactClicks({
                        scope,
                        window,
                        kinds: PUBLIC_STATS_ALL_INTERACTION_KINDS,
                        limit
                    }),
                    reader.countPublishedReviews({ scope, window }),
                    reader.topCategories({ scope, window, limit }),
                    scope === 'all'
                        ? reader.topDestinations({ window, limit })
                        : Promise.resolve({ rows: [], granularity: 'day' as const })
                ]);
            return {
                publishedListings: listings,
                publishedListingsByType: byType,
                inquiries: {
                    value: inquiries.total,
                    points: fillSeries({
                        window,
                        unit,
                        points: inquiries.buckets.map((b) => ({ t: b.key, value: b.value }))
                    })
                },
                contactClicks: { rows: clicks.rows, granularity: clicks.granularity },
                publishedReviews: reviews,
                topDestinations: { rows: destinations.rows, granularity: destinations.granularity },
                topCategories: { rows: categories.rows, granularity: categories.granularity }
            };
        }
    };
}
