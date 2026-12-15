/**
 * @file experience-type-sitemap.ts
 * @description Resolves which experience type landings are non-empty, so
 * `/sitemap-dynamic.xml` only advertises landings with at least one published
 * listing (HOS-3040). Same fail-closed rules as `venue-collection-sitemap.ts`:
 * a non-2xx answer, malformed body, missing total, timeout or rejected fetch
 * excludes the landing until the next render.
 */

import {
    buildExperienceTypeCollectionSitemapPath,
    listExperienceTypeCollections
} from '@/lib/experience/experience-type-collection';

/** Minimal response shape read from `GET /api/v1/public/experiences`. */
interface ExperienceTypeCountResponse {
    readonly success?: boolean;
    readonly data?: { readonly pagination?: { readonly total?: number } };
}

/** Per-request timeout, matching the venue collection reader. */
const TYPE_TIMEOUT_MS = 15_000;

/**
 * Returns the locale-agnostic paths of the experience type landings that
 * currently have at least one published listing.
 *
 * @param input.apiUrl - API base URL without a trailing slash.
 * @returns The populated landing paths, in enum order.
 */
export async function fetchPopulatedExperienceTypePaths({
    apiUrl
}: {
    readonly apiUrl: string;
}): Promise<readonly string[]> {
    const paths = await Promise.all(
        listExperienceTypeCollections().map(async ({ type }): Promise<string | null> => {
            const searchParams = new URLSearchParams({ page: '1', pageSize: '1', type });
            try {
                const response = await fetch(
                    `${apiUrl}/api/v1/public/experiences?${searchParams.toString()}`,
                    { signal: AbortSignal.timeout(TYPE_TIMEOUT_MS) }
                );
                if (!response.ok) return null;
                const json = (await response.json()) as ExperienceTypeCountResponse;
                const total = json.data?.pagination?.total;
                if (json.success !== true || typeof total !== 'number' || total <= 0) return null;
                return buildExperienceTypeCollectionSitemapPath({ type });
            } catch {
                return null;
            }
        })
    );
    return paths.filter((path): path is string => path !== null);
}
