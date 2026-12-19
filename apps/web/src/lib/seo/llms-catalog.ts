/**
 * @file llms-catalog.ts
 * @description Loads the public, indexable entity catalog that `llms.txt` and
 * `llms-full.txt` describe (HOS-3085).
 *
 * FAIL-CLOSED, unlike `sitemap-dynamic.xml` (which degrades to a partial list).
 * An AI assistant that reads a `llms.txt` missing every destination cannot tell
 * "the region has no destinations" from "the API was down", and both files
 * bypass middleware, so nothing downstream could correct a partial 200 that
 * the edge then caches. Any failed, malformed or incomplete read rejects the
 * whole load with {@link LlmsCatalogUnavailableError} (see `./llms-fetch`).
 *
 * WHAT COUNTS AS INDEXABLE is decided with the same predicates the pages use:
 *
 *   - the public list endpoints return only published content; defensively, a
 *     row whose own payload says otherwise ({@link isPubliclyListed}) is dropped;
 *   - a thin destination is `noindex` on its page, so it is dropped here too
 *     (`isThinDestinationWithChildren`: a DEPARTMENT is judged by its child
 *     cities, HOS-3154). Its three counts must be KNOWN — an unknown count
 *     read as zero would silently de-list a destination the page indexes;
 *   - a row whose slug cannot be safely written into a URL is dropped;
 *   - only `/es/` URLs are emitted, and Spanish is the source locale, so it is
 *     always "translated" under HOS-3081's `isTranslated`.
 *
 * DESTINATION COUNTS. `/api/v1/public/destinations` enriches rows with
 * `attractions` and (on request) `eventsCount`, but on an enrichment failure it
 * answers 200 WITHOUT the field, and `eventsCount` comes from a 10-minute
 * in-process cache that can also be empty while it rebuilds. So:
 *
 *   - `accommodationsCount` is a column of the row: required, else unknown;
 *   - `attractions` must be present as an array, else unknown (the list sets it
 *     for every row or for none, from the same model query the stats route uses);
 *   - `eventsCount` is NOT read from the list. It is counted here from the
 *     events list this load already reads in full and fail-closed, by
 *     `location.destinationId` — the same key the detail page's
 *     `eventsApi.list({ destinationId })` filters on.
 *
 * Any unknown count answers 503 (`count-unknown`). No API change was needed.
 */

import { z } from 'zod';
import { resolveDestinationSubtreeCounts } from './destination-subtree-counts';
import { fetchAllPublicRows, LlmsCatalogUnavailableError } from './llms-fetch';
import {
    type DestinationCounts,
    groupDepartmentChildCities,
    isThinDestinationWithChildren
} from './thin-destination';

export type { LlmsCatalogFailure } from './llms-fetch';
export { LlmsCatalogUnavailableError } from './llms-fetch';

/** Fields shared by every entity the llms files list. */
export interface LlmsEntity {
    /** URL slug of the entity's public page (always URL-safe). */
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
    /** Human-readable place (`Teatro, Colón`), empty when unknown. Raw: escape before writing. */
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

const optionalText = z.string().nullish();
const optionalDate = z.union([z.string(), z.date()]).nullish();

/** Publication fields any public row may carry; absence is not a reason to drop. */
const PublicationFields = {
    visibility: optionalText,
    lifecycleState: optionalText,
    publicationStatus: optionalText
};

/** Row contract shared by every kind: a slug and a display name. */
const BaseRowSchema = z
    .object({
        slug: z.string().min(1),
        name: optionalText,
        title: optionalText,
        summary: optionalText,
        ...PublicationFields
    })
    .refine((row) => Boolean(row.name?.trim() || row.title?.trim()), {
        message: 'row has neither name nor title'
    });

const DestinationRowSchema = z.object({
    id: z.string().min(1),
    slug: z.string().min(1),
    name: z.string().min(1),
    summary: optionalText,
    accommodationsCount: z.number().int().min(0).nullish(),
    attractions: z.array(z.unknown()).nullish(),
    // HOS-3154: the hierarchy a department's child cities are grouped by.
    destinationType: z.string().nullish(),
    path: z.string().nullish(),
    ...PublicationFields
});

const AccommodationRowSchema = z.intersection(BaseRowSchema, z.object({ type: optionalText }));

const EventRowSchema = z.intersection(
    BaseRowSchema,
    z.object({
        date: z.object({ start: optionalDate, end: optionalDate }).nullish(),
        location: z
            .object({
                placeName: optionalText,
                destinationId: optionalText,
                cityDestination: z.object({ name: optionalText }).nullish()
            })
            .nullish()
    })
);

const PostRowSchema = z.intersection(BaseRowSchema, z.object({ publishedAt: optionalDate }));

type BaseRow = z.infer<typeof BaseRowSchema>;
type PublicationRow = {
    readonly visibility?: string | null;
    readonly lifecycleState?: string | null;
    readonly publicationStatus?: string | null;
};

/**
 * Whether a list row is publicly listed. The public endpoints already return
 * only published rows; this drops a row whose own payload still says
 * otherwise, so a regression in an endpoint cannot leak an unpublished row
 * into a file meant for AI assistants. Absent fields are not a reason to drop.
 *
 * Accommodations, venues and experiences publish through `publicationStatus`
 * (`PUBLISHED` is the only public state, V6.9b / HOS-1641); destinations,
 * events and posts still carry `visibility` / `lifecycleState`.
 *
 * @param row - Publication fields of a raw public row.
 * @returns `false` when any present field names a non-public state.
 */
export function isPubliclyListed(row: PublicationRow): boolean {
    if (row.publicationStatus != null && row.publicationStatus !== 'PUBLISHED') return false;
    if (row.visibility != null && row.visibility !== 'PUBLIC') return false;
    if (row.lifecycleState != null && row.lifecycleState !== 'ACTIVE') return false;
    return true;
}

/**
 * The only slugs a URL is built from. A slug outside it (`/`, spaces, `..`,
 * markdown) could escape its path segment or the link it is written in, so the
 * row is dropped rather than encoded: a public page never has such a slug.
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

function toDate(value: string | Date | null | undefined): Date | null {
    if (value == null) return null;
    const date = new Date(value);
    return Number.isNaN(date.getTime()) ? null : date;
}

function toEntity(row: BaseRow): LlmsEntity | null {
    if (!isSafeSlug(row.slug) || !isPubliclyListed(row)) return null;
    return {
        slug: row.slug,
        name: (row.name?.trim() || row.title?.trim()) ?? '',
        summary: row.summary?.trim() ?? ''
    };
}

function compact<T>(items: ReadonlyArray<T | null>): readonly T[] {
    return items.filter((item): item is T => item !== null);
}

const BASE = '/api/v1/public';

/**
 * Counts events per destination id, from the full (fail-closed) events list.
 *
 * @param params.events - Every validated event row.
 * @returns Event count keyed by `location.destinationId`.
 */
function countEventsByDestination({
    events
}: {
    readonly events: readonly z.infer<typeof EventRowSchema>[];
}): ReadonlyMap<string, number> {
    const counts = new Map<string, number>();
    for (const event of events) {
        const id = event.location?.destinationId;
        if (id) counts.set(id, (counts.get(id) ?? 0) + 1);
    }
    return counts;
}

/**
 * Keeps the indexable destinations. Throws `count-unknown` when a count the
 * thin predicate needs is missing from the row.
 */
function indexableDestinations({
    rows,
    eventsByDestination
}: {
    readonly rows: readonly z.infer<typeof DestinationRowSchema>[];
    readonly eventsByDestination: ReadonlyMap<string, number>;
}): readonly LlmsEntity[] {
    const countsById = new Map<string, DestinationCounts>();
    for (const row of rows) {
        if (row.accommodationsCount == null || row.attractions == null) {
            throw new LlmsCatalogUnavailableError({
                failure: 'count-unknown',
                path: `${BASE}/destinations`
            });
        }
        countsById.set(row.id, {
            accommodationsCount: row.accommodationsCount,
            attractionsCount: row.attractions.length,
            eventsCount: eventsByDestination.get(row.id) ?? 0
        });
    }
    // HOS-3154: a department is judged by its child cities, as on its page, and
    // a province by its subtree's accommodations and events.
    const childCities = groupDepartmentChildCities({ rows });
    const judgedCounts = resolveDestinationSubtreeCounts({
        rows,
        countsOf: (row) => countsById.get(row.id) ?? {}
    });
    const kept: LlmsEntity[] = [];
    for (const row of rows) {
        const thin = isThinDestinationWithChildren({
            counts: judgedCounts.get(row.id) ?? {},
            destinationType: row.destinationType,
            childCityCounts: (childCities.get(row.id) ?? []).map(
                (city) => countsById.get(city.id) ?? {}
            )
        });
        if (thin) continue;
        const entity = toEntity({ ...row, title: null });
        if (entity) kept.push(entity);
    }
    return kept;
}

/** Wall-clock budget for reading the whole catalog (every page of every list). */
export const LLMS_READ_DEADLINE_MS = 10_000;

/**
 * Loads the public, indexable catalog the llms files describe.
 *
 * @param params.apiUrl - API base URL without a trailing slash.
 * @param params.scope - `index` for `llms.txt`, `full` for `llms-full.txt`.
 * @param params.deadlineMs - Budget for the whole read (default
 *   {@link LLMS_READ_DEADLINE_MS}); past it the read rejects as `unreachable`.
 * @returns The normalized catalog.
 * @throws {LlmsCatalogUnavailableError} When ANY list cannot be read in full,
 *   a row breaks the contract, or a destination count is unknown.
 */
export async function loadLlmsCatalog({
    apiUrl,
    scope,
    deadlineMs = LLMS_READ_DEADLINE_MS
}: {
    readonly apiUrl: string;
    readonly scope: LlmsCatalogScope;
    readonly deadlineMs?: number;
}): Promise<LlmsCatalog> {
    const isFull = scope === 'full';
    // One budget for the whole read, and the first failure cancels the rest:
    // a dead or stalled API answers 503 within `deadlineMs`, never after
    // pages × per-request timeouts.
    const failFast = new AbortController();
    const signal = AbortSignal.any([failFast.signal, AbortSignal.timeout(deadlineMs)]);
    const read = async <TRow>(path: string, rowSchema: z.ZodType<TRow>) => {
        try {
            return await fetchAllPublicRows({ apiUrl, path: `${BASE}${path}`, rowSchema, signal });
        } catch (error) {
            failFast.abort();
            throw error;
        }
    };

    const [destinations, accommodations, events, posts, venues, experiences] = await Promise.all([
        read('/destinations', DestinationRowSchema),
        read('/accommodations', AccommodationRowSchema),
        read('/events', EventRowSchema),
        read('/posts', PostRowSchema),
        isFull ? read('/venues', BaseRowSchema) : Promise.resolve([]),
        isFull ? read('/experiences', BaseRowSchema) : Promise.resolve([])
    ]);

    return {
        destinations: indexableDestinations({
            rows: destinations,
            eventsByDestination: countEventsByDestination({ events })
        }),
        accommodations: compact(
            accommodations.map((row) => {
                const entity = toEntity(row);
                return entity ? { ...entity, type: row.type?.trim() || null } : null;
            })
        ),
        events: compact(
            events.map((row) => {
                const entity = toEntity(row);
                if (!entity) return null;
                const place = [row.location?.placeName, row.location?.cityDestination?.name]
                    .map((part) => part?.trim())
                    .filter(Boolean)
                    .join(', ');
                return {
                    ...entity,
                    startsAt: toDate(row.date?.start),
                    endsAt: toDate(row.date?.end),
                    place
                };
            })
        ),
        posts: compact(
            posts.map((row) => {
                const entity = toEntity(row);
                return entity ? { ...entity, publishedAt: toDate(row.publishedAt) } : null;
            })
        ),
        venues: compact(venues.map(toEntity)),
        experiences: compact(experiences.map(toEntity))
    };
}
