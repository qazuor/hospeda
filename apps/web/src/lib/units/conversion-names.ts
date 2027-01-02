/**
 * @file conversion-names.ts
 * @description The names the preview of a proposal does not carry (HOS-55): it names amenities,
 * features and cities by id. Server side. All of them go to the page, because the proposal can
 * change while it is open.
 */

import { isMissingTranslation } from '@repo/i18n/web';
import type { ConversionNames } from '@/components/host/conversion/conversion-texts';
import type { AccommodationEditorData } from '@/lib/api/accommodation-editor-data';
import { createTranslations, type SupportedLocale } from '@/lib/i18n';

/**
 * Builds the names by id.
 *
 * @param input.data - The catalogs the editor pages load. An empty one leaves its ids unnamed
 * @param input.locale - Page locale
 */
export function buildConversionNames({
    data,
    locale
}: {
    readonly data: Pick<AccommodationEditorData, 'amenities' | 'features' | 'destinations'>;
    readonly locale: SupportedLocale;
}): ConversionNames {
    const { t } = createTranslations(locale);
    const translate = (
        rows: AccommodationEditorData['amenities'],
        root: string
    ): Readonly<Record<string, string>> =>
        Object.fromEntries(
            rows.flatMap(({ id, slug }) => {
                const key = `accommodations.${root}.${slug}`;
                const value = t(key);
                return isMissingTranslation({ key, value }) ? [] : [[id, value]];
            })
        );
    return {
        destinations: Object.fromEntries(data.destinations.map(({ id, name }) => [id, name])),
        amenities: translate(data.amenities, 'amenityNames'),
        features: translate(data.features, 'featureNames')
    };
}
