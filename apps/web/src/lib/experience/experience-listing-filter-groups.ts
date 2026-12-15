/**
 * @file experience-listing-filter-groups.ts
 * @description Sidebar filter groups shared by the experiences listing and the
 * experience type landings (HOS-3040): one builder, so the landing offers the
 * same combinable filters as `/experiencias/` minus the type control, which is
 * fixed by the URL path there.
 */

import type { AmenityPublic, FeaturePublic } from '@repo/schemas';
import { ExperienceTypeEnum } from '@repo/schemas';
import type { FilterGroup } from '@/components/shared/filters/FilterSidebar.client';
import type { TranslationFn } from '@/lib/i18n';
import { buildExperienceCatalogFilterGroups } from './experience-listing-filters';
import { buildExperiencePriceFilterGroup } from './experience-price-filter';

/** Destination option consumed by the sidebar. */
export interface ExperienceFilterDestination {
    readonly id: string;
    readonly name: string;
    readonly isFeatured?: boolean | null;
}

/**
 * Builds the experiences sidebar groups in display order.
 *
 * @param input.t - Translation function.
 * @param input.destinations - CITY destinations for the destination select.
 * @param input.amenities - Narrowed amenity catalog.
 * @param input.features - Narrowed feature catalog.
 * @param input.includeTypeGroup - `false` on a type landing, where the path fixes the type.
 * @returns The ordered filter groups.
 */
export function buildExperienceListingFilterGroups({
    t,
    destinations,
    amenities,
    features,
    includeTypeGroup
}: {
    readonly t: TranslationFn;
    readonly destinations: readonly ExperienceFilterDestination[];
    readonly amenities: readonly AmenityPublic[];
    readonly features: readonly FeaturePublic[];
    readonly includeTypeGroup: boolean;
}): FilterGroup[] {
    const typeGroup: FilterGroup[] = includeTypeGroup
        ? [
              {
                  id: 'type',
                  label: t('experience.listing.type', 'Tipo de experiencia'),
                  type: 'checkbox',
                  options: (Object.values(ExperienceTypeEnum) as ExperienceTypeEnum[]).map(
                      (value) => ({ value, label: t(`experience.type.${value}`, value) })
                  )
              }
          ]
        : [];

    return [
        {
            id: 'q',
            label: t('experience.listing.search', 'Búsqueda por texto'),
            type: 'search',
            placeholder: t(
                'experience.listing.searchPlaceholder',
                'Buscar por nombre o descripción...'
            )
        },
        {
            id: 'destinationId',
            label: t('experience.listing.destination', 'Destino'),
            type: 'select-search',
            options: destinations.map((d) => ({
                value: d.id,
                label: d.name,
                featured: Boolean(d.isFeatured)
            })),
            maxVisible: 8
        },
        ...typeGroup,
        {
            id: 'isFeatured',
            label: t('experience.listing.featured', 'Solo destacadas'),
            type: 'toggle'
        },
        ...buildExperienceCatalogFilterGroups({ t, amenities, features }),
        buildExperiencePriceFilterGroup({ t }),
        {
            id: 'minRating',
            label: t('experience.listing.minRating', 'Calificación mínima'),
            type: 'stars'
        }
    ];
}
