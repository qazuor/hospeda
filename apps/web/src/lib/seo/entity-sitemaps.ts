import { CACHE_TAG_COLLECTIONS, CACHE_TAG_HOME } from '@repo/cache-tags';
import { fetchSitemapCatalog, type SitemapCatalogItem } from '../api/sitemap-catalog';
import { getApiUrl, getSiteUrl } from '../env';
import { annualAgendaPath, discoverAgendaYears } from '../events/annual-agenda';
import { isSupersededEvent } from '../events/event-succession';
import { ACCOMMODATION_TYPE_SLUG_BY_ENUM, EVENT_CATEGORY_SLUG_BY_ENUM } from '../facet-slugs';
import { webLogger } from '../logger';
import { groupSitemapCollection } from './collection-sitemap';
import {
    groupPublicSubtreeIds,
    resolveDestinationSubtreeCounts
} from './destination-subtree-counts';
import { ENTITY_PUBLIC_PATHS } from './entity-public-urls';
import { resolveExperienceTypeSitemapCollections } from './experience-type-sitemap';
import { publicAssetUrl } from './jsonld-output';
import { isListingIndexable } from './listing-indexability';
import { evaluatePartnerIndexability } from './partner-indexable';
import {
    buildLocalizedUrlEntries,
    buildUrlsetDocument,
    getSitemapResponseHeaders,
    latestSitemapLastmod,
    sitemapUnavailable
} from './sitemap-xml';
import {
    type DestinationCounts,
    destinationListItemCounts,
    groupDepartmentChildCities,
    isThinDestinationWithChildren
} from './thin-destination';
import { resolveTranslatedLocales } from './translation-indexability';
import { fetchVenueSitemapCollections } from './venue-collection-sitemap';

const entities = {
    accommodations: {
        kind: 'accommodation',
        listing: '/alojamientos/',
        images: true,
        tags: [CACHE_TAG_COLLECTIONS.accommodation, CACHE_TAG_COLLECTIONS.destination]
    },
    destinations: {
        kind: 'destination',
        listing: '/destinos/',
        images: true,
        tags: [
            CACHE_TAG_COLLECTIONS.destination,
            CACHE_TAG_COLLECTIONS.accommodation,
            CACHE_TAG_COLLECTIONS.event
        ]
    },
    events: {
        kind: 'event',
        listing: '/eventos/',
        images: false,
        tags: [CACHE_TAG_COLLECTIONS.event, CACHE_TAG_COLLECTIONS.destination]
    },
    posts: {
        kind: 'post',
        listing: '/publicaciones/',
        images: false,
        tags: [CACHE_TAG_COLLECTIONS.post]
    },
    venues: {
        kind: 'venue',
        listing: '/comer-y-salir/',
        images: true,
        tags: [CACHE_TAG_COLLECTIONS.venue]
    },
    experiences: {
        kind: 'experience',
        listing: '/experiencias/',
        images: true,
        tags: [CACHE_TAG_COLLECTIONS.experience]
    },
    attractions: { tags: [CACHE_TAG_COLLECTIONS.destination] },
    'points-of-interest': { tags: [CACHE_TAG_COLLECTIONS.destination] },
    authors: { tags: [CACHE_TAG_COLLECTIONS.post, CACHE_TAG_COLLECTIONS.event, CACHE_TAG_HOME] },
    partners: { tags: [CACHE_TAG_HOME] }
} as const;

/** The entity names shared by the index and its child endpoint. */
export const ENTITY_SITEMAP_KINDS = Object.keys(entities) as (keyof typeof entities)[];
type SitemapKind = (typeof ENTITY_SITEMAP_KINDS)[number];
type Resource = SitemapKind | 'event-locations' | 'event-details';
type Items = readonly SitemapCatalogItem[];
type ReadCatalog = (resource: Resource) => Promise<Items>;

function imageUrls({ item, siteUrl }: { item: SitemapCatalogItem; siteUrl: string }) {
    // Use raw public media (no UI placeholder or card-sized transformation).
    const media = item.media as { featuredImage?: unknown; gallery?: unknown } | null | undefined;
    const candidates = [
        media?.featuredImage,
        ...(Array.isArray(media?.gallery) ? media.gallery : [])
    ];
    const images = new Set<string>();
    for (const candidate of candidates) {
        const value: unknown = typeof candidate === 'string' ? candidate : candidate?.url;
        const url =
            typeof value === 'string' && value.trim()
                ? publicAssetUrl({ value: value.trim(), siteUrl })
                : undefined;
        if (url) images.add(url);
        if (images.size === 10) break;
    }
    return [...images];
}

/**
 * Resolves, for every DEPARTMENT in the list, the counts of its child cities
 * (HOS-3154), via the shared {@link groupDepartmentChildCities} (path match with
 * the separator included). The thin predicate uses this to index a department
 * that holds no listings of its own but has an indexable city.
 *
 * @param items - The full public destination catalog (fetched with
 *   `includeEventCount=true`).
 * @returns Counts of child cities keyed by department id.
 */
export function departmentChildCityCounts(
    items: readonly SitemapCatalogItem[]
): ReadonlyMap<string, readonly DestinationCounts[]> {
    const counts = new Map<string, readonly DestinationCounts[]>();
    for (const [id, cities] of groupDepartmentChildCities({ rows: items })) {
        counts.set(id, cities.map(destinationListItemCounts));
    }
    return counts;
}

/**
 * Groups catalog items under the destination LISTING page that shows them
 * (`/destinos/<slug>/alojamientos/` or `/eventos/`). A department or a province
 * lists its whole public subtree (HOS-3154), every other destination its own rows,
 * the same population each page reads.
 *
 * @param params.destinations - The whole public destination catalog.
 * @param params.byDestination - The items already grouped by their exact destination id.
 * @returns The items each destination's listing page shows, keyed by destination id.
 */
export function groupDestinationListingItems({
    destinations,
    byDestination
}: {
    readonly destinations: Items;
    readonly byDestination: ReadonlyMap<string, Items>;
}): ReadonlyMap<string, Items> {
    const subtrees = groupPublicSubtreeIds({ rows: destinations });
    const grouped = new Map<string, Items>();
    for (const { id } of destinations) {
        if (!id) continue;
        grouped.set(
            id,
            (subtrees.get(id) ?? [id]).flatMap((member) => byDestination.get(member) ?? [])
        );
    }
    return grouped;
}

function buildGroupEntries({
    siteUrl,
    apiUrl,
    read
}: {
    siteUrl: string;
    apiUrl: string;
    read: ReadCatalog;
}) {
    const listing = (path: string, items: Items, changefreq = 'weekly', priority = 0.7) =>
        buildLocalizedUrlEntries({
            path,
            siteUrl,
            lastmod: latestSitemapLastmod({ items }),
            changefreq,
            priority
        });
    const nonemptyListing = (path: string, items: Items = [], changefreq = 'weekly') =>
        isListingIndexable({ fetchOk: true, total: items.length })
            ? listing(path, items, changefreq)
            : [];

    return async (kind: SitemapKind): Promise<string[]> => {
        const [items, eventDetails] = await Promise.all([
            read(kind),
            kind === 'events' ? read('event-details') : undefined
        ]);
        const config = entities[kind];
        if (!('kind' in config)) {
            if (kind === 'attractions') {
                const destinations = await read('destinations');
                const byAttraction = new Map<string, SitemapCatalogItem[]>();
                for (const destination of destinations) {
                    for (const { id } of destination.attractions ?? []) {
                        if (!id) continue;
                        const group = byAttraction.get(id);
                        if (group) group.push(destination);
                        else byAttraction.set(id, [destination]);
                    }
                }
                return items.flatMap(({ id, slug }) => {
                    const matches = id ? byAttraction.get(id) : undefined;
                    return slug && matches
                        ? listing(`/destinos/atraccion/${slug}/`, matches, 'monthly', 0.6)
                        : [];
                });
            }

            return items.flatMap((item) => {
                if (!item.slug) return [];
                if (kind === 'authors')
                    return listing(`/autores/${item.slug}/`, [item], 'weekly', 0.6);
                if (kind === 'partners' && evaluatePartnerIndexability(item).isIndexable) {
                    return listing(`/partners/${item.slug}/`, [item], 'monthly', 0.6);
                }
                return kind === 'points-of-interest' && item.hasOwnPage
                    ? listing(`/destinos/lugar/${item.slug}/`, [item], 'monthly', 0.6)
                    : [];
            });
        }

        const { kind: entityKind } = config;
        const entries = listing(config.listing, items);
        const departmentCities =
            entityKind === 'destination'
                ? departmentChildCityCounts(items)
                : new Map<string, readonly DestinationCounts[]>();
        // HOS-3154: a department or a province is judged by its subtree's listings.
        const destinationCounts =
            entityKind === 'destination'
                ? resolveDestinationSubtreeCounts({
                      rows: items,
                      countsOf: destinationListItemCounts
                  })
                : new Map<string, DestinationCounts>();
        for (const item of eventDetails ?? items) {
            if (!item.slug) continue;
            if (
                entityKind === 'destination' &&
                isThinDestinationWithChildren({
                    counts: destinationCounts.get(item.id ?? '') ?? destinationListItemCounts(item),
                    destinationType: item.destinationType,
                    childCityCounts: departmentCities.get(item.id ?? '')
                })
            )
                continue;
            // HOS-3086: a superseded edition answers 301 to its successor, so it is not canonical.
            if (entityKind === 'event' && isSupersededEvent({ event: item })) continue;
            entries.push(
                ...buildLocalizedUrlEntries({
                    path: ENTITY_PUBLIC_PATHS[entityKind](item.slug),
                    siteUrl,
                    lastmod: item.updatedAt ?? item.updated_at ?? undefined,
                    changefreq: 'weekly',
                    priority: 0.8,
                    locales: resolveTranslatedLocales({ entity: item, kind: entityKind }),
                    images: config.images ? imageUrls({ item, siteUrl }) : undefined
                })
            );
        }

        if (kind === 'accommodations') {
            const byType = groupSitemapCollection({ items, keyOf: (item) => item.type });
            for (const [type, slug] of Object.entries(ACCOMMODATION_TYPE_SLUG_BY_ENUM)) {
                entries.push(
                    ...nonemptyListing(`/alojamientos/tipo/${slug}/`, byType.get(type), 'monthly')
                );
            }
            const destinations = await read('destinations');
            const byListing = groupDestinationListingItems({
                destinations,
                byDestination: groupSitemapCollection({
                    items,
                    keyOf: (item) => item.destinationId
                })
            });
            for (const { id, slug } of destinations) {
                if (id && slug)
                    entries.push(
                        ...nonemptyListing(`/destinos/${slug}/alojamientos/`, byListing.get(id))
                    );
            }
        }

        if (kind === 'events') {
            const [destinations, locations, agenda] = await Promise.all([
                read('destinations'),
                read('event-locations'),
                discoverAgendaYears({ now: new Date() })
            ]);
            if (agenda.degraded) throw new Error('Sitemap annual agenda discovery failed');
            for (const year of agenda.years)
                entries.push(...listing(annualAgendaPath({ year }), [], 'weekly', 0.8));
            // Match the public event search default used by destination, location and category pages.
            const byDestination = groupSitemapCollection({
                items,
                keyOf: (item) => item.location?.destinationId
            });
            const byListing = groupDestinationListingItems({ destinations, byDestination });
            for (const { id, slug } of destinations) {
                if (id && slug)
                    entries.push(
                        ...nonemptyListing(`/destinos/${slug}/eventos/`, byListing.get(id))
                    );
            }
            for (const { destinationId, slug } of locations) {
                if (destinationId && slug)
                    entries.push(
                        ...nonemptyListing(`/eventos/en/${slug}/`, byDestination.get(destinationId))
                    );
            }
            const byCategory = groupSitemapCollection({
                items,
                keyOf: (item) => (typeof item.category === 'string' ? item.category : undefined)
            });
            for (const [category, slug] of Object.entries(EVENT_CATEGORY_SLUG_BY_ENUM)) {
                // The category page is noindex when it has no events, so an empty
                // category is left out (same population as the destination listings).
                entries.push(
                    ...nonemptyListing(
                        `/eventos/categoria/${slug}/`,
                        byCategory.get(category),
                        'monthly'
                    )
                );
            }
        }

        const collections =
            kind === 'experiences'
                ? resolveExperienceTypeSitemapCollections({ items })
                : kind === 'venues'
                  ? await fetchVenueSitemapCollections({ apiUrl })
                  : [];
        for (const collection of collections)
            entries.push(...listing(collection.path, collection.items));
        return entries;
    };
}

/** Render a child sitemap, or the legacy aggregate when no kind is specified. */
export async function renderEntitySitemap({
    kind
}: {
    readonly kind?: string;
} = {}): Promise<Response> {
    const selected = ENTITY_SITEMAP_KINDS.find((candidate) => candidate === kind);
    if (kind !== undefined && !selected) {
        return new Response(null, { status: 404, headers: { 'Cache-Control': 'no-store' } });
    }

    try {
        const siteUrl = getSiteUrl();
        const apiUrl = getApiUrl();
        const reads = new Map<Resource, Promise<Items>>();
        const read: ReadCatalog = (resource) => {
            const existing = reads.get(resource);
            if (existing) return existing;
            const pending = fetchSitemapCatalog({
                apiUrl,
                resource: resource === 'event-details' ? 'events' : resource,
                filters:
                    resource === 'event-details'
                        ? { startDateAfter: '1970-01-01T00:00:00.000Z' }
                        : resource === 'destinations'
                          ? { includeEventCount: 'true' }
                          : undefined
            });
            reads.set(resource, pending);
            return pending;
        };
        const render = buildGroupEntries({ siteUrl, apiUrl, read });
        const groups = await Promise.all(
            (selected ? [selected] : ENTITY_SITEMAP_KINDS).map(render)
        );
        const tags = selected
            ? entities[selected].tags
            : ([CACHE_TAG_HOME, ...Object.values(CACHE_TAG_COLLECTIONS)] as const);
        return new Response(buildUrlsetDocument(groups.flat()), {
            headers: getSitemapResponseHeaders({ tags })
        });
    } catch (error) {
        webLogger.error('[sitemap] Failed to render complete catalog', {
            kind: kind ?? 'dynamic',
            error
        });
        return sitemapUnavailable();
    }
}
