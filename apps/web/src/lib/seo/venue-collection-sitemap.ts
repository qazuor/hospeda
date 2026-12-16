import { fetchSitemapCatalog } from '../api/sitemap-catalog';
import {
    buildVenueBusinessLineCollectionSitemapPath,
    isVenueCollectionEmpty,
    listVenueBusinessLineCollections
} from '../venue/business-line-collection';

/** Resolve populated venue collections using the same filters as their pages; propagate read failures. */
export async function fetchVenueSitemapCollections({ apiUrl }: { readonly apiUrl: string }) {
    const collections = await Promise.all(
        listVenueBusinessLineCollections().map(async ({ businessLine }) => {
            const items = await fetchSitemapCatalog({
                apiUrl,
                resource: 'venues',
                filters: { businessLine }
            });
            return isVenueCollectionEmpty({ fetchOk: true, total: items.length })
                ? []
                : [{ path: buildVenueBusinessLineCollectionSitemapPath({ businessLine }), items }];
        })
    );
    return collections.flat();
}
