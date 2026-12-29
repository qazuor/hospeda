/**
 * @file publish-city-picker.ts
 * @description The city search and its "I can't find my city" link, shared by
 * the publish forms.
 */

import type { DestinationPublic } from '@repo/schemas';
import type { SelectableItem } from '@/components/form/SearchableSelect.client';
import { destinationsApi } from '@/lib/api/endpoints';
import type { TranslationFn } from '@/lib/api-errors';
import type { SupportedLocale } from '@/lib/i18n';
import { webLogger } from '@/lib/logger';
import { rankCitySuggestions } from '@/lib/rank-city-suggestions';
import { buildUrlWithParams } from '@/lib/urls';

/** Max suggestions surfaced by the city autocomplete dropdown. */
const CITY_AUTOCOMPLETE_LIMIT = 10;

/**
 * Searches CITY destinations by name, ranked accent-blindly so prefix matches
 * sort above substring matches, the way the endpoint searches (H-136).
 *
 * Takes the bare query because it is passed as `SearchableSelect.loadItems`.
 *
 * @param query - What the owner typed
 * @returns The suggestions; empty when the request fails
 */
export async function loadPublishCityItems(query: string): Promise<ReadonlyArray<SelectableItem>> {
    const response = await destinationsApi.list({
        destinationType: 'CITY',
        q: query,
        searchScope: 'name',
        pageSize: CITY_AUTOCOMPLETE_LIMIT
    });
    if (!response.ok) {
        webLogger.warn('Publish form city autocomplete failed', {
            error: response.error.message
        });
        return [];
    }
    const items = response.data.items
        .filter(
            (item: DestinationPublic): item is DestinationPublic & { id: string } =>
                typeof item.id === 'string'
        )
        .map(
            (item): SelectableItem => ({
                id: item.id,
                label: item.name,
                featured: Boolean(item.isFeatured)
            })
        );
    return rankCitySuggestions({ query, items });
}

/**
 * Builds the link to the contact form, prefilled to ask for a missing city.
 *
 * @param input.locale - Active UI locale
 * @param input.t - Translation function
 * @returns The contact URL
 */
export function buildCityNotFoundHref({
    locale,
    t
}: {
    readonly locale: SupportedLocale;
    readonly t: TranslationFn;
}): string {
    return buildUrlWithParams({
        locale,
        path: 'contacto',
        params: {
            type: 'publish_accommodation',
            subject: t('host.form.sections.ubicacion.cityPicker.contactSubject'),
            message: t('host.form.sections.ubicacion.cityPicker.contactMessage')
        }
    });
}
