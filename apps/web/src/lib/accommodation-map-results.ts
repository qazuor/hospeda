import type { AccommodationPublic } from '@repo/schemas';
import { accommodationsApi } from '@/lib/api/endpoints';
import type { ApiResult, PaginatedResponse } from '@/lib/api/types';

type ListFilters = Omit<
    NonNullable<Parameters<typeof accommodationsApi.list>[0]>,
    'page' | 'pageSize'
>;

/**
 * Hard ceiling on upstream page reads per map render (100 rows each). The
 * public inventory is far below it; the ceiling bounds the fan-out a crafted
 * filter combination can trigger. Past it the counts cover the pages read.
 */
export const MAP_RESULTS_MAX_PAGES = 10;

interface MapResults<T> {
    readonly items: readonly T[];
    readonly locatedCount: number;
    readonly unlocatedCount: number;
}

/** Count the complete filtered inventory while retaining only a capped set of located rows. */
export async function loadAccommodationMapResults({
    filters,
    displayCap
}: {
    readonly filters: ListFilters;
    readonly displayCap: number;
}): Promise<ApiResult<MapResults<AccommodationPublic>>> {
    return loadListingMapResults({
        list: (pagination) => accommodationsApi.list({ ...filters, ...pagination }),
        project: (item) => (item.approximateLocation ? item : null),
        displayCap
    });
}

/** Walk bounded public listing pages, projecting only rows with usable map points. */
export async function loadListingMapResults<Row, Point>({
    list,
    project,
    displayCap
}: {
    readonly list: (pagination: {
        readonly page: number;
        readonly pageSize: number;
    }) => Promise<ApiResult<PaginatedResponse<Row>>>;
    readonly project: (row: Row) => Point | null;
    readonly displayCap?: number;
}): Promise<ApiResult<MapResults<Point>>> {
    const items: Point[] = [];
    let locatedCount = 0;
    let unlocatedCount = 0;
    let totalPages = 1;
    let degraded: true | undefined;

    for (let page = 1; page <= Math.min(totalPages, MAP_RESULTS_MAX_PAGES); page += 1) {
        const result = await list({ page, pageSize: 100 });
        if (!result.ok) return result;
        degraded ||= result.degraded;
        if (page === 1) totalPages = result.data.pagination.totalPages;

        for (const item of result.data.items) {
            const point = project(item);
            if (point === null) {
                unlocatedCount += 1;
            } else {
                locatedCount += 1;
                if (displayCap === undefined || items.length < displayCap) items.push(point);
            }
        }
    }

    return {
        ok: true,
        data: { items, locatedCount, unlocatedCount },
        ...(degraded && { degraded })
    };
}
