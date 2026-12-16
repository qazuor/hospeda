/**
 * @file collection-sitemap.ts
 * @description Single entry point for the facet-collection paths that
 * `/sitemap-dynamic.xml` advertises: venue business-line collections
 * (HOS-1869) and experience type landings (HOS-3040).
 *
 * Both readers are fail-closed and only return populated collections. They are
 * combined here, behind ONE promise, so the sitemap handler (already over the
 * file-size limit, and stubbed positionally by its tests) does not grow when a
 * vertical adds a landing family.
 */

import { fetchPopulatedExperienceTypePaths } from './experience-type-sitemap';
import { fetchPopulatedVenueCollectionPaths } from './venue-collection-sitemap';

/**
 * Returns the locale-agnostic paths of every populated facet collection.
 *
 * @param input.apiUrl - API base URL without a trailing slash.
 * @returns Venue collection paths followed by experience type paths.
 */
export async function fetchPopulatedCollectionPaths({
    apiUrl
}: {
    readonly apiUrl: string;
}): Promise<readonly string[]> {
    const [venue, experience] = await Promise.all([
        fetchPopulatedVenueCollectionPaths({ apiUrl }),
        fetchPopulatedExperienceTypePaths({ apiUrl })
    ]);
    return [...venue, ...experience];
}
