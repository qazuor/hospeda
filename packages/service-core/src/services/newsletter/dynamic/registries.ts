import {
    NewsletterDynamicEntityTypeEnum as Entity,
    NewsletterDynamicSourceEnum as Source
} from '@repo/schemas';
import type { CardLoader } from './accommodation-card.loader.js';
import { loadAccommodationCards } from './accommodation-card.loader.js';
import { loadExperienceCards, loadVenueCards } from './listing-card.loader.js';
import { mostViewedSource } from './sources/most-viewed.source.js';
import { newestSource } from './sources/newest.source.js';
import type { SourceResolver } from './sources/source.types.js';
import { topRatedSource } from './sources/top-rated.source.js';

const listingSources = {
    [Source.NEWEST]: newestSource,
    [Source.MOST_VIEWED]: mostViewedSource,
    [Source.TOP_RATED]: topRatedSource
};
const featuredListingSources = { ...listingSources, [Source.FEATURED]: newestSource };

/** Explicit support matrix; disabled entity types deliberately have no sources. */
export const SOURCE_RESOLVERS: Record<
    Entity,
    Partial<Record<Source, SourceResolver | 'external'>>
> = {
    [Entity.ACCOMMODATION]: featuredListingSources,
    [Entity.VENUE]: featuredListingSources,
    [Entity.POST]: {},
    [Entity.EVENT]: {},
    [Entity.EXPERIENCE]: featuredListingSources,
    [Entity.PARTNER]: {},
    [Entity.WHATS_NEW]: { [Source.PUBLISHED_SINCE_LAST_EDITION]: 'external' }
};

/** Explicit card decision for every declared newsletter entity type. */
export const CARD_LOADERS: Record<Entity, CardLoader | 'external' | null> = {
    [Entity.ACCOMMODATION]: loadAccommodationCards,
    [Entity.VENUE]: loadVenueCards,
    [Entity.POST]: null,
    [Entity.EVENT]: null,
    [Entity.EXPERIENCE]: loadExperienceCards,
    [Entity.PARTNER]: null,
    [Entity.WHATS_NEW]: 'external'
};
