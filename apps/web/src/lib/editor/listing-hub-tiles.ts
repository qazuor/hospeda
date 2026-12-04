/**
 * @file listing-hub-tiles.ts
 * @description The six most-used sections of each vertical, shown as big tiles
 * on the listing hub (HOS-2756 section 6.6, board `C-host-4`).
 *
 * Static data, one list per vertical. Every entry names a catalog section id,
 * typed per vertical (`ListingSectionId<V>`): a renamed or removed section stops
 * the build instead of leaving a tile that leads nowhere. The route and the
 * label are NOT repeated here; they come from the vertical's editor registry
 * (see `listing-hub-model.ts`), so a tile can never disagree with the full list.
 *
 * Mapping notes, where the requested wording has no section of its own:
 * - accommodation «Contacto y redes»: the `contact` section (it absorbs social
 *   links);
 * - venue «Contacto»: the `contact` section;
 * - experience «Precio»: the `price` section.
 * Every other tile maps one to one.
 *
 * @module lib/editor/listing-hub-tiles
 */

import {
    CalendarIcon,
    ChatIcon,
    ClockIcon,
    CoffeeIcon,
    FileTextIcon,
    type IconProps,
    ImageIcon,
    InfoIcon,
    LocationIcon,
    MapIcon,
    PriceIcon,
    UsersIcon
} from '@repo/icons';
import type { ListingSectionId } from '@repo/schemas';
import type { ComponentType } from 'react';

/** The verticals that have a listing hub. */
export type ListingHubVertical = 'accommodation' | 'venue' | 'experience';

/** One big tile: a catalog section id and its icon. */
export interface ListingHubTile<S extends string = string> {
    /** Catalog section id; resolves to a route through the editor registry. */
    readonly sectionId: S;
    readonly icon: ComponentType<IconProps>;
}

const ACCOMMODATION_TILES = [
    { sectionId: 'basicInfo', icon: InfoIcon },
    { sectionId: 'photos', icon: ImageIcon },
    { sectionId: 'capacityPricing', icon: UsersIcon },
    { sectionId: 'calendar', icon: CalendarIcon },
    { sectionId: 'location', icon: LocationIcon },
    { sectionId: 'contact', icon: ChatIcon }
] as const satisfies readonly ListingHubTile<ListingSectionId<'accommodation'>>[];

const VENUE_TILES = [
    { sectionId: 'basicInfo', icon: InfoIcon },
    { sectionId: 'media', icon: ImageIcon },
    { sectionId: 'openingHours', icon: ClockIcon },
    { sectionId: 'menu', icon: FileTextIcon },
    { sectionId: 'dailySpecials', icon: CoffeeIcon },
    { sectionId: 'contact', icon: ChatIcon }
] as const satisfies readonly ListingHubTile<ListingSectionId<'venue'>>[];

const EXPERIENCE_TILES = [
    { sectionId: 'basicInfo', icon: InfoIcon },
    { sectionId: 'media', icon: ImageIcon },
    { sectionId: 'price', icon: PriceIcon },
    { sectionId: 'meetingPoint', icon: MapIcon },
    { sectionId: 'openingHours', icon: ClockIcon },
    { sectionId: 'contact', icon: ChatIcon }
] as const satisfies readonly ListingHubTile<ListingSectionId<'experience'>>[];

/** The tile set of every vertical, in display order. */
export const LISTING_HUB_TILES: Readonly<Record<ListingHubVertical, readonly ListingHubTile[]>> = {
    accommodation: ACCOMMODATION_TILES,
    venue: VENUE_TILES,
    experience: EXPERIENCE_TILES
};
