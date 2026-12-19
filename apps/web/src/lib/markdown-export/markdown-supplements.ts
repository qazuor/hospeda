/**
 * @file markdown-export/markdown-supplements.ts
 * @description The reads a Markdown twin needs BESIDES its detail payload,
 * each one the same read its HTML page makes (HOS-962 review round 1):
 *
 * - venue and experience: the dedicated FAQ endpoint, used when the detail
 *   payload embeds no FAQs (the page does exactly that);
 * - destination: the three count reads behind `resolveDestinationNoindex`, so a
 *   destination with too little content is `noindex` in its twin as on its page,
 *   and a failed count read degrades the twin's cache as it degrades the page's;
 *   for a department, also the child-city read its page makes (HOS-3154).
 *
 * Every dependency is injected, so the decisions are testable without the API.
 */

import {
    type DestinationCountReads,
    readDepartmentCityCounts,
    resolveDestinationNoindex,
    settledLoadFailed
} from '@/lib/seo/destination-noindex';
import { DESTINATION_TYPE_DEPARTMENT } from '@/lib/seo/thin-destination';

/** What a supplement adds to the twin's decisions. */
export interface MarkdownSupplement {
    /** The raw data of the dedicated FAQ endpoint, when the page would use it. */
    readonly fetchedFaqs?: unknown;
    /** The page's content-based `noindex` (a destination with too little content). */
    readonly contentNoindex?: boolean;
    /** A read the HTML page treats as degrading failed: never cache the twin. */
    readonly degraded?: boolean;
}

/** Loads the supplement of one twin from its raw public detail payload. */
export type MarkdownSupplementLoader = (params: {
    readonly payload: Readonly<Record<string, unknown>>;
}) => Promise<MarkdownSupplement>;

/** The minimal result shape of a web API call read here. */
interface ApiReadResult {
    readonly ok: boolean;
    readonly data?: unknown;
    /** A 2xx the API marked `no-store` (HOS-2009): its content is not cacheable. */
    readonly degraded?: true;
}

/**
 * The FAQ supplement of a venue or an experience: the dedicated endpoint is
 * read only when the detail payload embeds no FAQ, the same rule the HTML page
 * applies (`resolveExperienceFaqs`, and its inline twin in `comer-y-salir`).
 *
 * When that read is needed and it fails (a non-2xx, a throw, or a 2xx the API
 * marked degraded), the twin is incomplete: it is served, with no FAQ section,
 * but marked `degraded` so it is never cached (HOS-962 review round 2). A
 * successful empty list is complete: the listing has no FAQ.
 *
 * @param params.fetchFaqs - The listing's public FAQ endpoint.
 * @returns The loader.
 */
export function createListingFaqSupplement({
    fetchFaqs
}: {
    readonly fetchFaqs: (params: { readonly id: string }) => Promise<ApiReadResult>;
}): MarkdownSupplementLoader {
    return async ({ payload }) => {
        const inline = payload.faqs;
        if (Array.isArray(inline) && inline.length > 0) return {};
        const id = typeof payload.id === 'string' ? payload.id : '';
        if (!id) return { degraded: true };
        try {
            const result = await fetchFaqs({ id });
            if (!result.ok) return { degraded: true };
            return {
                fetchedFaqs: result.data,
                ...(result.degraded === true && { degraded: true })
            };
        } catch {
            return { degraded: true };
        }
    };
}

/** The three reads behind the destination counts, as the page makes them. */
export interface DestinationCountFetchers {
    readonly getAccommodations: (params: { readonly destinationId: string }) => Promise<unknown>;
    readonly listEvents: (params: { readonly destinationId: string }) => Promise<unknown>;
    readonly getStats: (params: { readonly id: string }) => Promise<unknown>;
    /**
     * A department's CITY descendants, the read its page makes (HOS-3154):
     * `destinationsApi.list({ ancestorId, destinationType: 'CITY',
     * includeEventCount: true, pageSize: 100 })`. Never called for other types.
     */
    readonly listDepartmentCities: (params: { readonly ancestorId: string }) => Promise<unknown>;
}

/** Items of a settled list read (`[]` on failure), probing the page's wrapper keys. */
function settledItems(settled: PromiseSettledResult<unknown>): readonly unknown[] {
    if (settled.status === 'rejected') return [];
    const value = settled.value as ApiReadResult | undefined;
    if (!value?.ok) return [];
    const data = value.data;
    if (Array.isArray(data)) return data;
    if (data && typeof data === 'object') {
        for (const key of ['items', 'data', 'accommodations', 'children', 'posts', 'events']) {
            const list = (data as Record<string, unknown>)[key];
            if (Array.isArray(list)) return list;
        }
    }
    return [];
}

/** Total of a settled list read: `pagination.total`, else the item count. */
function settledTotal(settled: PromiseSettledResult<unknown>): number {
    if (settled.status === 'rejected') return 0;
    const value = settled.value as ApiReadResult | undefined;
    if (!value?.ok) return 0;
    const total = (value.data as { pagination?: { total?: unknown } } | undefined)?.pagination
        ?.total;
    return typeof total === 'number' ? total : settledItems(settled).length;
}

/** A count of the stats payload: `null` when the read failed, `0` when absent. */
function statsCount(settled: PromiseSettledResult<unknown>, key: string): number | null {
    if (settled.status === 'rejected') return null;
    const value = settled.value as ApiReadResult | undefined;
    if (!value?.ok) return null;
    const count = (value.data as Record<string, unknown> | undefined)?.[key];
    return typeof count === 'number' ? count : 0;
}

/**
 * The destination's counts exactly as its page derives them: the stats
 * endpoint first, the list reads as a floor (the page keeps the larger of the
 * aggregate, the list total and the preview cards it shows, at most 3).
 */
export function measureDestinationCounts({
    reads,
    attractionsCount
}: {
    readonly reads: DestinationCountReads;
    readonly attractionsCount: number;
}): {
    readonly accommodationsCount: number;
    readonly attractionsCount: number;
    readonly eventsCount: number;
} {
    const accTotal = settledTotal(reads.accResult);
    const accShown = Math.min(3, settledItems(reads.accResult).length);
    const eventsTotal = settledTotal(reads.eventsResult);
    const eventsShown = Math.min(3, settledItems(reads.eventsResult).length);
    const statsAcc = statsCount(reads.statsResult, 'accommodationsCount');
    const statsAttractions = statsCount(reads.statsResult, 'attractionsCount');
    const statsEvents = statsCount(reads.statsResult, 'eventsCount');
    return {
        accommodationsCount: Math.max(statsAcc ?? accTotal, accTotal, accShown),
        eventsCount: Math.max(statsEvents ?? eventsTotal, eventsTotal, eventsShown),
        attractionsCount: Math.max(statsAttractions ?? attractionsCount, attractionsCount)
    };
}

/**
 * The destination supplement: the page's own `noindex` decision
 * (`resolveDestinationNoindex`, the function the page calls) and its degraded
 * signal (any count read failed).
 *
 * @param params.fetchers - The three count reads.
 * @returns The loader.
 */
export function createDestinationSupplement({
    fetchers
}: {
    readonly fetchers: DestinationCountFetchers;
}): MarkdownSupplementLoader {
    return async ({ payload }) => {
        const destinationId = typeof payload.id === 'string' ? payload.id : '';
        if (!destinationId) return { degraded: true };
        const isDepartment = payload.destinationType === DESTINATION_TYPE_DEPARTMENT;
        const [accResult, eventsResult, statsResult, departmentCitiesResult] =
            await Promise.allSettled([
                fetchers.getAccommodations({ destinationId }),
                fetchers.listEvents({ destinationId }),
                fetchers.getStats({ id: destinationId }),
                isDepartment
                    ? fetchers.listDepartmentCities({ ancestorId: destinationId })
                    : Promise.resolve({ ok: false } as const)
            ]);
        const reads: DestinationCountReads = { accResult, eventsResult, statsResult };
        const attractions = payload.attractions;
        const counts = measureDestinationCounts({
            reads,
            attractionsCount: Array.isArray(attractions) ? attractions.length : 0
        });
        const childCityCounts = isDepartment
            ? readDepartmentCityCounts({ settled: departmentCitiesResult })
            : null;
        return {
            contentNoindex: resolveDestinationNoindex({
                reads,
                counts,
                destinationType: isDepartment ? DESTINATION_TYPE_DEPARTMENT : null,
                childCityCounts
            }),
            degraded:
                [accResult, eventsResult, statsResult].some((settled) =>
                    settledLoadFailed({ settled })
                ) ||
                (isDepartment && childCityCounts === null)
        };
    };
}
