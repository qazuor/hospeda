import type { SitemapCatalogItem } from '../api/sitemap-catalog';
import {
    buildExperienceTypeCollectionSitemapPath,
    isExperienceTypeCollectionEmpty,
    listExperienceTypeCollections
} from '../experience/experience-type-collection';
import { groupSitemapCollection } from './collection-sitemap';

/** Resolve populated experience-type landings from a complete public catalog. */
export function resolveExperienceTypeSitemapCollections({
    items
}: {
    readonly items: readonly SitemapCatalogItem[];
}) {
    const byType = groupSitemapCollection({ items, keyOf: (item) => item.type });
    return listExperienceTypeCollections().flatMap(({ type }) => {
        const matches = byType.get(type) ?? [];
        return isExperienceTypeCollectionEmpty({ fetchOk: true, total: matches.length })
            ? []
            : [{ path: buildExperienceTypeCollectionSitemapPath({ type }), items: matches }];
    });
}
