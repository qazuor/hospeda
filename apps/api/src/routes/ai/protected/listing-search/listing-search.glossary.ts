import { trans } from '@repo/i18n';
import { GLOSSARY_LOCALES } from '../search-glossary.js';
import type { ListingCatalogRow } from './listing-search.catalog.js';

/** Builds one `slug: name, name` prompt line per catalog row, with labels in es/en/pt. */
export function buildListingCatalogLines(input: {
    readonly rows: readonly ListingCatalogRow[];
    readonly namespace: 'amenityNames' | 'featureNames';
}): readonly string[] {
    return input.rows.map(({ slug }) => {
        const labels = new Set<string>();
        for (const locale of GLOSSARY_LOCALES) {
            const label = trans[locale]?.[`accommodations.${input.namespace}.${slug}`];
            if (typeof label === 'string' && label.trim() !== '') {
                labels.add(label.trim().toLowerCase());
            }
        }
        return labels.size === 0 ? `  ${slug}` : `  ${slug}: ${[...labels].join(', ')}`;
    });
}
