/**
 * @file llms-catalog.ts
 * @description Reads the public, indexable entity catalog that `llms.txt` and
 * `llms-full.txt` describe (HOS-3085).
 *
 * FAIL-CLOSED, unlike `sitemap-dynamic.xml` (which degrades to a partial list).
 * An AI assistant that reads a `llms.txt` missing every destination has no way
 * to tell "the region has no destinations" from "the API was down", and both
 * files bypass middleware, so nothing downstream could correct a partial 200
 * that the edge then caches for an hour. Any failed read therefore rejects the
 * whole load with {@link LlmsCatalogUnavailableError}, and the route answers
 * 503 + `no-store` — the same reasoning `lib/feeds.ts` documents for RSS
 * (HOS-1381).
 *
 * WHAT COUNTS AS INDEXABLE is decided with the same predicates the pages use:
 *
 *   - the public list endpoints return only published content;
 *   - defensively, an item whose payload still says it is not public
 *     ({@link isPubliclyListed}) is dropped;
 *   - a thin destination is `noindex` on its page, so it is dropped here too
 *     (`isThinDestination`, shared with the page and the sitemap);
 *   - only `/es/` URLs are emitted, and Spanish is the source locale, so it is
 *     always "translated" under HOS-3081's `isTranslated`.
 */

import {
    type DestinationListItem,
    destinationListItemCounts,
    isThinDestination
} from './thin-destination';

/** Why the catalog could not be read. All of them mean "answer 503". */
export type LlmsCatalogFailure =
    /** The request never completed: DNS, connection refused or the timeout. */
    | 'unreachable'
    /** The API answered with a status outside 2xx. */
    | 'http-error'
    /** A 2xx whose envelope reported failure or carried no readable item list. */
    | 'bad-payload'
    /** The list kept returning full pages past {@link MAX_PAGES}. */
    | 'too-many-pages';

/** Thrown by {@link loadLlmsCatalog} when any entity list could not be read. */
export class LlmsCatalogUnavailableError extends Error {
    /** Which failure mode stopped the read. */
    readonly failure: LlmsCatalogFailure;
    /** The API path whose read failed. */
    readonly path: string;

    constructor({
        failure,
        path
    }: { readonly failure: LlmsCatalogFailure; readonly path: string }) {
        super(`llms catalog unavailable: ${failure} reading ${path}`);
        this.name = 'LlmsCatalogUnavailableError';
        this.failure = failure;
        this.path = path;
    }
}

/** Page size of every list read; the public list endpoints reject more than 100. */
const PAGE_SIZE = 100;

/** Hard stop for paging: 100 pages × 100 items. Past it the read fails closed. */
const MAX_PAGES = 100;

/** Per-request timeout, matching the sitemap and the RSS feeds. */
const REQUEST_TIMEOUT_MS = 15_000;

/** A raw list item as the public API returns it. */
type RawItem = Readonly<Record<string, unknown>>;

/** Fields shared by every entity the llms files list. */
export interface LlmsEntity {
    /** URL slug of the entity's public page. */
    readonly slug: string;
    /** Display name (or title, for posts). */
    readonly name: string;
    /** Short public summary; empty when the entity has none. */
    readonly summary: string;
}

/** A public accommodation and its type. */
export interface LlmsAccommodation extends LlmsEntity {
    /** `AccommodationTypeEnum` value, when present. */
    readonly type: string | null;
}

/** A public event with its schedule and place. */
export interface LlmsEvent extends LlmsEntity {
    /** Start of the event, when the payload carries a parseable one. */
    readonly startsAt: Date | null;
    /** End of the event, when the payload carries a parseable one. */
    readonly endsAt: Date | null;
    /** Human-readable place (`Teatro, Colón`), empty when unknown. */
    readonly place: string;
}

/** A public post with its publication date. */
export interface LlmsPost extends LlmsEntity {
    /** Publication date, when the payload carries a parseable one. */
    readonly publishedAt: Date | null;
}

/** Everything the two llms files describe. */
export interface LlmsCatalog {
    readonly destinations: readonly LlmsEntity[];
    readonly accommodations: readonly LlmsAccommodation[];
    readonly events: readonly LlmsEvent[];
    readonly posts: readonly LlmsPost[];
    /** Read only for `llms-full.txt`; empty for the index. */
    readonly venues: readonly LlmsEntity[];
    /** Read only for `llms-full.txt`; empty for the index. */
    readonly experiences: readonly LlmsEntity[];
}

/** Which file is being built: the index skips the venue and experience reads. */
export type LlmsCatalogScope = 'index' | 'full';

function readString(value: unknown): string {
    return typeof value === 'string' ? value.trim() : '';
}

function readDate(value: unknown): Date | null {
    if (typeof value !== 'string' && !(value instanceof Date)) return null;
    const date = new Date(value);
    return Number.isNaN(date.getTime()) ? null : date;
}

function readObject(value: unknown): RawItem | null {
    return typeof value === 'object' && value !== null ? (value as RawItem) : null;
}

/**
 * Whether a list item is publicly listed. The public endpoints already return
 * only published rows; this drops an item whose own payload still says
 * otherwise, so a regression in an endpoint cannot leak a private row into a
 * file meant for AI assistants. Absent fields are not a reason to drop.
 *
 * @param item - Raw public list item.
 * @returns `false` when `visibility` is set and not `PUBLIC`, or
 *   `lifecycleState` is set and not `ACTIVE`.
 */
export function isPubliclyListed(item: RawItem): boolean {
    const visibility = item.visibility;
    if (typeof visibility === 'string' && visibility !== 'PUBLIC') return false;
    const lifecycle = item.lifecycleState;
    if (typeof lifecycle === 'string' && lifecycle !== 'ACTIVE') return false;
    return true;
}

/**
 * The only slugs a URL is built from. A slug outside it (`/`, spaces, `..`,
 * markdown) could escape its path segment or the link it is written in, so the
 * entity is dropped rather than encoded: a public page never has such a slug.
 */
const SAFE_SLUG = /^[a-z0-9-]+$/;

/**
 * Whether a slug is safe to build an `/es/<kind>/<slug>/` URL from.
 *
 * @param slug - Raw slug.
 * @returns `true` for lowercase ASCII letters, digits and hyphens only.
 */
export function isSafeSlug(slug: string): boolean {
    return SAFE_SLUG.test(slug);
}

function toEntity(item: RawItem): LlmsEntity | null {
    const slug = readString(item.slug);
    const name = readString(item.name) || readString(item.title);
    if (!slug || !name || !isSafeSlug(slug) || !isPubliclyListed(item)) return null;
    return { slug, name, summary: readString(item.summary) };
}

function toEvent(item: RawItem): LlmsEvent | null {
    const entity = toEntity(item);
    if (!entity) return null;
    const date = readObject(item.date);
    const location = readObject(item.location);
    const city = readObject(location?.cityDestination);
    const place = [readString(location?.placeName), readString(city?.name)]
        .filter(Boolean)
        .join(', ');
    return {
        ...entity,
        startsAt: readDate(date?.start),
        endsAt: readDate(date?.end),
        place
    };
}

function readCount(value: unknown): number | null {
    return typeof value === 'number' && Number.isFinite(value) ? value : null;
}

/** Narrows a raw destination list item to the shape the thin predicate reads. */
function toCountsItem(item: RawItem): DestinationListItem {
    return {
        accommodationsCount: readCount(item.accommodationsCount),
        attractions: Array.isArray(item.attractions) ? item.attractions : null,
        eventsCount: readCount(item.eventsCount)
    };
}

function compact<T>(items: ReadonlyArray<T | null>): readonly T[] {
    return items.filter((item): item is T => item !== null);
}

async function fetchPage({
    apiUrl,
    path,
    params,
    page
}: {
    readonly apiUrl: string;
    readonly path: string;
    readonly params: Readonly<Record<string, string>>;
    readonly page: number;
}): Promise<readonly RawItem[]> {
    const query = new URLSearchParams({
        page: String(page),
        pageSize: String(PAGE_SIZE),
        ...params
    });
    let response: Response;
    try {
        response = await fetch(`${apiUrl}${path}?${query.toString()}`, {
            signal: AbortSignal.timeout(REQUEST_TIMEOUT_MS)
        });
    } catch {
        throw new LlmsCatalogUnavailableError({ failure: 'unreachable', path });
    }
    if (!response.ok) throw new LlmsCatalogUnavailableError({ failure: 'http-error', path });

    let json: unknown;
    try {
        json = await response.json();
    } catch {
        throw new LlmsCatalogUnavailableError({ failure: 'bad-payload', path });
    }
    const envelope = readObject(json);
    const items: unknown = readObject(envelope?.data)?.items;
    if (envelope?.success !== true || !Array.isArray(items)) {
        throw new LlmsCatalogUnavailableError({ failure: 'bad-payload', path });
    }
    return compact(items.map(readObject));
}

/**
 * Reads every page of a public list endpoint. Rejects on the first failed page.
 *
 * @param params.apiUrl - API base URL without a trailing slash.
 * @param params.path - List path, e.g. `/api/v1/public/destinations`.
 * @param params.params - Extra query parameters.
 * @returns Every raw item of the list.
 * @throws {LlmsCatalogUnavailableError} When any page cannot be read.
 */
export async function fetchAllPublicItems({
    apiUrl,
    path,
    params = {}
}: {
    readonly apiUrl: string;
    readonly path: string;
    readonly params?: Readonly<Record<string, string>>;
}): Promise<readonly RawItem[]> {
    const all: RawItem[] = [];
    for (let page = 1; page <= MAX_PAGES; page += 1) {
        const items = await fetchPage({ apiUrl, path, params, page });
        all.push(...items);
        if (items.length < PAGE_SIZE) return all;
    }
    throw new LlmsCatalogUnavailableError({ failure: 'too-many-pages', path });
}

const BASE = '/api/v1/public';

/**
 * Loads the public, indexable catalog the llms files describe.
 *
 * @param params.apiUrl - API base URL without a trailing slash.
 * @param params.scope - `index` for `llms.txt`, `full` for `llms-full.txt`.
 * @returns The normalized catalog.
 * @throws {LlmsCatalogUnavailableError} When ANY entity list cannot be read.
 */
export async function loadLlmsCatalog({
    apiUrl,
    scope
}: {
    readonly apiUrl: string;
    readonly scope: LlmsCatalogScope;
}): Promise<LlmsCatalog> {
    const read = (path: string, params?: Readonly<Record<string, string>>) =>
        fetchAllPublicItems({ apiUrl, path: `${BASE}${path}`, params });
    const isFull = scope === 'full';

    const [destinations, accommodations, events, posts, venues, experiences] = await Promise.all([
        // `includeEventCount` feeds the thin-destination predicate the same
        // three counts the detail page uses (see `destinationListItemCounts`).
        read('/destinations', { includeEventCount: 'true' }),
        read('/accommodations'),
        read('/events'),
        read('/posts'),
        isFull ? read('/venues') : Promise.resolve([]),
        isFull ? read('/experiences') : Promise.resolve([])
    ]);

    return {
        destinations: compact(
            destinations
                .filter((item) => !isThinDestination(destinationListItemCounts(toCountsItem(item))))
                .map(toEntity)
        ),
        accommodations: compact(
            accommodations.map((item) => {
                const entity = toEntity(item);
                return entity ? { ...entity, type: readString(item.type) || null } : null;
            })
        ),
        events: compact(events.map(toEvent)),
        posts: compact(
            posts.map((item) => {
                const entity = toEntity(item);
                return entity ? { ...entity, publishedAt: readDate(item.publishedAt) } : null;
            })
        ),
        venues: compact(venues.map(toEntity)),
        experiences: compact(experiences.map(toEntity))
    };
}
