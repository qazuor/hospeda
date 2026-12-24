/**
 * @file public-stats-db-port.ts
 * @description Adapter of {@link PublicStatsDbPort} over `PublicStatsReaderModel`
 * (HOS-3217 T-7): turns the reader's raw buckets into the metrics of one snapshot
 * row, zero-filling the inquiries series.
 */

import { PublicStatsReaderModel } from '@repo/db';
import type { PublicStatsDbMetrics, PublicStatsDbPort } from './public-stats-ports.js';
import { fillSeries } from './public-stats-series.js';

/**
 * Creates the DB port of the snapshot.
 *
 * @param input.reader - The reader (injectable for tests)
 */
export function createPublicStatsDbPort({
    reader = new PublicStatsReaderModel()
}: {
    readonly reader?: PublicStatsReaderModel;
} = {}): PublicStatsDbPort {
    return {
        async readMetrics({ scope, range, unit }): Promise<PublicStatsDbMetrics> {
            const window = { from: range.from, to: range.to };
            const [
                publishedListings,
                inquiries,
                clicks,
                publishedReviews,
                categories,
                destinations
            ] = await Promise.all([
                reader.countPublishedListings({ scope }),
                reader.countInquiries({ scope, window, unit }),
                reader.countContactClicks({ scope, window }),
                reader.countPublishedReviews({ scope, window }),
                reader.topCategories({ scope, window }),
                scope === 'all'
                    ? reader.topDestinations({ window })
                    : Promise.resolve({ rows: [], granularity: 'day' as const })
            ]);
            return {
                publishedListings,
                inquiries: {
                    value: inquiries.total,
                    points: fillSeries({
                        window,
                        unit,
                        points: inquiries.buckets.map((b) => ({ t: b.key, value: b.value }))
                    })
                },
                contactClicks: { rows: clicks.rows, granularity: clicks.granularity },
                publishedReviews,
                topDestinations: { rows: destinations.rows, granularity: destinations.granularity },
                topCategories: { rows: categories.rows, granularity: categories.granularity }
            };
        }
    };
}
