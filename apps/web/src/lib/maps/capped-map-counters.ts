/**
 * @file capped-map-counters.ts
 * @description Counter labels of the map sidebar when its list is capped (P-438).
 */
import { createTranslations, type SupportedLocale } from '@/lib/i18n';
import { LISTING_MAP_DISPLAY_CAP } from '@/lib/maps/listing-map-viewport';

/** The three counters of the map sidebar, each fed with the number of listed cards. */
export interface MapSidebarCounters {
    readonly resultsCount: (visibleCount: number) => string;
    readonly openSheetCount: (visibleCount: number) => string;
    readonly openSheetCountShort: (visibleCount: number) => string;
}

/**
 * Past the display cap the list is a subset of the located total, so every counter
 * says both numbers. Below it the given counters are returned untouched.
 *
 * @returns The counters to render.
 */
export function resolveCappedMapCounters({
    shown,
    total,
    locale,
    counters
}: {
    readonly shown: number;
    readonly total: number | undefined;
    readonly locale: SupportedLocale;
    readonly counters: MapSidebarCounters;
}): MapSidebarCounters {
    if (total === undefined || shown < LISTING_MAP_DISPLAY_CAP || total <= shown) {
        return counters;
    }
    const { t } = createTranslations(locale);
    const params = { shown, total };
    return {
        resultsCount: () =>
            t('maps.sidebar.capped', 'Mostrando {{shown}} de {{total}}; acercá el mapa', params),
        openSheetCount: () =>
            t('maps.sidebar.cappedSheet', 'Mostrando {{shown}} de {{total}}', params),
        openSheetCountShort: () =>
            t('maps.sidebar.cappedSheetShort', '{{shown}} de {{total}}', params)
    };
}
