import { type AccommodationFamily, PermissionEnum } from '@repo/schemas';
import { accommodationTabs } from '@/components/layout/PageTabs';
import type { TabConfig } from '@/lib/sections/types';

/** The tab of the groups and units of a complex or hotel (HOS-55). */
const UNITS_TAB: TabConfig = {
    id: 'units',
    label: 'Unidades',
    labelKey: 'admin-tabs.units',
    href: '/units',
    permissions: [PermissionEnum.ACCOMMODATION_VIEW_ALL]
};

/** The tab of the common areas of a complex or hotel (HOS-55). */
const COMMON_AREAS_TAB: TabConfig = {
    id: 'common-areas',
    label: 'Áreas comunes',
    labelKey: 'admin-tabs.commonAreas',
    href: '/common-areas',
    permissions: [PermissionEnum.ACCOMMODATION_VIEW_ALL]
};

/**
 * The tabs of an accommodation. Only a complex or hotel has units and common areas: a common listing, or one that is
 * still loading, keeps exactly the usual ones.
 *
 * @param input.family - What the listing is
 * @returns The tabs, in order
 */
export function getAccommodationTabs({
    family
}: {
    readonly family: AccommodationFamily | null | undefined;
}): TabConfig[] {
    if (!family || family === 'SINGLE') return accommodationTabs;
    const [overview, ...rest] = accommodationTabs;
    const own = [UNITS_TAB, COMMON_AREAS_TAB];
    return overview ? [overview, ...own, ...rest] : own;
}
