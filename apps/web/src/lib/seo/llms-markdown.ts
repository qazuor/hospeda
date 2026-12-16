/**
 * @file llms-markdown.ts
 * @description Renders `llms.txt` and `llms-full.txt` (https://llmstxt.org)
 * from an already-loaded {@link LlmsCatalog} (HOS-3085).
 *
 * Pure: the catalog, the site URL and "now" are injected, so both documents are
 * testable without network or env. Only `/es/` URLs are emitted — Spanish is
 * the canonical locale, and an untranslated en/pt page is `noindex` (HOS-3081).
 * The copy lives in `@repo/i18n` (`common.llms.*`, es/en/pt); both files are
 * served in `es`.
 *
 * The `Optional` heading is NOT translated: it is a keyword of the llmstxt.org
 * format ("this section can be skipped for a shorter context"), not copy.
 *
 * Every ENTITY field goes through `./llms-escape` so user-editable text cannot
 * add structure (lines, headings, links, code) to the document. Copy from
 * `@repo/i18n` and the organization constants is repository-owned and written
 * as is (so the contact email stays a readable, linkable address).
 *
 * Organization facts come from `ORGANIZATION_INFO` / `SOCIAL_PROFILES`, the
 * same constants the Organization JSON-LD reads (HOS-3084).
 */

import { BRAND_NAME, ORGANIZATION_INFO, SOCIAL_PROFILES } from '../constants';
import { createTranslations } from '../i18n';
import {
    type IndexableAccommodationType,
    resolveIndexableAccommodationTypes
} from './accommodation-type-indexable';
import { buildCanonicalUrl } from './canonical-url';
import { ENTITY_PUBLIC_PATHS } from './entity-public-urls';
import type { LlmsCatalog, LlmsEntity, LlmsEvent, LlmsPost } from './llms-catalog';
import { escapeDescription, escapeLinkText, truncateSummary } from './llms-escape';

/** How many upcoming events `llms.txt` lists. */
export const UPCOMING_EVENTS_LIMIT = 20;

/** How many recent guides (posts) `llms.txt` lists. */
export const RECENT_POSTS_LIMIT = 20;

/** Longest summary `llms.txt` prints per link, after cutting to two sentences. */
export const INDEX_SUMMARY_MAX_LENGTH = 280;

/** Longest summary `llms-full.txt` prints per entity. */
export const FULL_SUMMARY_MAX_LENGTH = 600;

/** The llmstxt.org keyword for the skippable section. Format, not copy. */
const OPTIONAL_HEADING = 'Optional';

/** Time zone event dates are printed in: the region the site covers. */
const EVENT_TIME_ZONE = 'America/Argentina/Buenos_Aires';

/** Locale every URL, date and string of both files is written in. */
const LOCALE = 'es';

const EVENT_DATE_FORMAT = new Intl.DateTimeFormat('es-AR', {
    dateStyle: 'long',
    timeZone: EVENT_TIME_ZONE
});

const { t, tPlural } = createTranslations(LOCALE);

/** Translates a `common.llms.*` key. */
function copy(key: string, params?: Record<string, string | number>): string {
    return t(`common.llms.${key}`, undefined, params);
}

/**
 * One list line: `- [label](url): description`. The label is escaped here;
 * `description` must already be safe markdown: escaped entity text, or
 * repository-owned copy.
 */
function linkLine({
    label,
    url,
    description
}: {
    readonly label: string;
    readonly url: string;
    readonly description?: string;
}): string {
    const head = `- [${escapeLinkText(label)}](${url})`;
    return description ? `${head}: ${description}` : head;
}

function sectionBlock({
    heading,
    lines
}: {
    readonly heading: string;
    readonly lines: readonly string[];
}): string {
    const body = lines.length > 0 ? lines.join('\n') : `- ${copy('empty')}`;
    return `## ${heading}\n\n${body}`;
}

function pageUrl({ siteUrl, path }: { readonly siteUrl: string; readonly path: string }): string {
    return buildCanonicalUrl({ path: `/${LOCALE}${path}`, siteUrl });
}

/**
 * Formats an event's schedule in Spanish (`15 de enero de 2027`, or a range).
 *
 * @param params.event - The event.
 * @returns The formatted date, or `''` when the event has no start date.
 */
export function formatEventSchedule({ event }: { readonly event: LlmsEvent }): string {
    if (!event.startsAt) return '';
    if (!event.endsAt || event.endsAt.getTime() <= event.startsAt.getTime()) {
        return EVENT_DATE_FORMAT.format(event.startsAt);
    }
    return EVENT_DATE_FORMAT.formatRange(event.startsAt, event.endsAt);
}

/**
 * The events still to happen at `now` (an ongoing event counts), soonest first.
 *
 * @param params.events - Every public event.
 * @param params.now - Reference instant.
 * @param params.limit - Maximum number returned.
 * @returns Upcoming events with a known start date.
 */
export function selectUpcomingEvents({
    events,
    now,
    limit
}: {
    readonly events: readonly LlmsEvent[];
    readonly now: Date;
    readonly limit: number;
}): readonly LlmsEvent[] {
    return events
        .filter((event) => {
            const lastMoment = event.endsAt ?? event.startsAt;
            return lastMoment !== null && lastMoment.getTime() >= now.getTime();
        })
        .sort((a, b) => (a.startsAt?.getTime() ?? 0) - (b.startsAt?.getTime() ?? 0))
        .slice(0, limit);
}

/**
 * The most recently published posts, newest first; undated posts go last.
 *
 * @param params.posts - Every public post.
 * @param params.limit - Maximum number returned.
 * @returns The most recent posts.
 */
export function selectRecentPosts({
    posts,
    limit
}: {
    readonly posts: readonly LlmsPost[];
    readonly limit: number;
}): readonly LlmsPost[] {
    return [...posts]
        .sort((a, b) => (b.publishedAt?.getTime() ?? 0) - (a.publishedAt?.getTime() ?? 0))
        .slice(0, limit);
}

function eventDescription({
    event,
    summaryMaxLength,
    maxSentences
}: {
    readonly event: LlmsEvent;
    readonly summaryMaxLength: number;
    readonly maxSentences?: number;
}): string {
    const schedule = formatEventSchedule({ event });
    const place = escapeLinkText(event.place);
    const facts =
        schedule && place ? copy('eventFacts', { date: schedule, place }) : schedule || place;
    const summary = escapeDescription(
        truncateSummary({ text: event.summary, maxLength: summaryMaxLength, maxSentences })
    );
    return [facts, summary].filter(Boolean).join('. ');
}

function organizationLines({ siteUrl }: { readonly siteUrl: string }): readonly string[] {
    const { areaServed, address, email } = ORGANIZATION_INFO;
    const serviceArea = copy('organization.serviceArea', {
        region: `${areaServed.name}, ${areaServed.containedInPlace.name}`,
        city: address.addressLocality,
        province: address.addressRegion
    });
    return [
        linkLine({
            label: copy('organization.about', { brand: BRAND_NAME }),
            url: pageUrl({ siteUrl, path: '/nosotros/' }),
            description: `${ORGANIZATION_INFO.description} ${serviceArea}`
        }),
        linkLine({
            label: copy('organization.contact'),
            url: pageUrl({ siteUrl, path: '/contacto/' }),
            description: copy('organization.contactEmail', { email })
        }),
        ...SOCIAL_PROFILES.filter((profile) => profile.platform !== 'whatsapp').map((profile) =>
            linkLine({
                label: copy('organization.social', {
                    brand: BRAND_NAME,
                    platform: profile.platform
                }),
                url: profile.url,
                description: copy('organization.socialDescription')
            })
        )
    ];
}

function accommodationTypeLines({
    types,
    siteUrl
}: {
    readonly types: readonly IndexableAccommodationType[];
    readonly siteUrl: string;
}): readonly string[] {
    return types.map(({ type, slug, count }) =>
        linkLine({
            label: t(`accommodations.byType.types.${type}.name`, type),
            url: pageUrl({ siteUrl, path: `/alojamientos/tipo/${slug}/` }),
            description: tPlural('common.llms.listingCount', count, { count })
        })
    );
}

function entityLines({
    entities,
    siteUrl,
    pathFor,
    maxLength,
    maxSentences
}: {
    readonly entities: readonly LlmsEntity[];
    readonly siteUrl: string;
    readonly pathFor: (slug: string) => string;
    readonly maxLength: number;
    readonly maxSentences?: number;
}): readonly string[] {
    return entities.map((entity) =>
        linkLine({
            label: entity.name,
            url: pageUrl({ siteUrl, path: pathFor(entity.slug) }),
            description: escapeDescription(
                truncateSummary({ text: entity.summary, maxLength, maxSentences })
            )
        })
    );
}

function header(): string {
    return `# ${BRAND_NAME}\n\n> ${ORGANIZATION_INFO.description}`;
}

function optionalLines({ siteUrl }: { readonly siteUrl: string }): readonly string[] {
    const root = (path: string) => buildCanonicalUrl({ path, siteUrl });
    const section = (key: string, path: string) =>
        linkLine({ label: copy(`optional.${key}`), url: pageUrl({ siteUrl, path }) });
    return [
        linkLine({
            label: copy('optional.full'),
            url: root('/llms-full.txt'),
            description: copy('optional.fullDescription')
        }),
        linkLine({
            label: copy('optional.sitemap'),
            url: root('/sitemap-index.xml'),
            description: copy('optional.sitemapDescription')
        }),
        section('accommodations', '/alojamientos/'),
        section('destinations', '/destinos/'),
        section('events', '/eventos/'),
        section('venues', '/comer-y-salir/'),
        section('experiences', '/experiencias/'),
        section('posts', '/publicaciones/'),
        section('faq', '/preguntas-frecuentes/')
    ];
}

/**
 * Renders `llms.txt`: organization, indexable destinations, accommodation type
 * landings with their counts, upcoming events, recent guides and an Optional
 * section pointing to the sitemap, `llms-full.txt` and the main sections.
 *
 * @param params.catalog - The loaded catalog (scope `index` is enough).
 * @param params.siteUrl - Configured public site URL.
 * @param params.now - Reference instant for "upcoming".
 * @returns The markdown document, newline-terminated.
 */
export function renderLlmsIndex({
    catalog,
    siteUrl,
    now
}: {
    readonly catalog: LlmsCatalog;
    readonly siteUrl: string;
    readonly now: Date;
}): string {
    const sections = [
        header(),
        sectionBlock({
            heading: copy('sections.organization'),
            lines: organizationLines({ siteUrl })
        }),
        sectionBlock({
            heading: copy('sections.destinations'),
            lines: entityLines({
                entities: catalog.destinations,
                siteUrl,
                pathFor: ENTITY_PUBLIC_PATHS.destination,
                maxLength: INDEX_SUMMARY_MAX_LENGTH,
                maxSentences: 2
            })
        }),
        sectionBlock({
            heading: copy('sections.accommodationTypes'),
            lines: accommodationTypeLines({
                types: resolveIndexableAccommodationTypes({ items: catalog.accommodations }),
                siteUrl
            })
        }),
        sectionBlock({
            heading: copy('sections.upcomingEvents'),
            lines: selectUpcomingEvents({
                events: catalog.events,
                now,
                limit: UPCOMING_EVENTS_LIMIT
            }).map((event) =>
                linkLine({
                    label: event.name,
                    url: pageUrl({ siteUrl, path: ENTITY_PUBLIC_PATHS.event(event.slug) }),
                    description: eventDescription({
                        event,
                        summaryMaxLength: INDEX_SUMMARY_MAX_LENGTH,
                        maxSentences: 1
                    })
                })
            )
        }),
        sectionBlock({
            heading: copy('sections.recentGuides'),
            lines: entityLines({
                entities: selectRecentPosts({ posts: catalog.posts, limit: RECENT_POSTS_LIMIT }),
                siteUrl,
                pathFor: ENTITY_PUBLIC_PATHS.post,
                maxLength: INDEX_SUMMARY_MAX_LENGTH,
                maxSentences: 2
            })
        }),
        sectionBlock({ heading: OPTIONAL_HEADING, lines: optionalLines({ siteUrl }) })
    ];
    return `${sections.join('\n\n')}\n`;
}

/**
 * Renders `llms-full.txt`: every public, indexable entity with its summary,
 * grouped by kind, each with its absolute `/es/` URL.
 *
 * @param params.catalog - The loaded catalog (scope `full`).
 * @param params.siteUrl - Configured public site URL.
 * @returns The markdown document, newline-terminated.
 */
export function renderLlmsFull({
    catalog,
    siteUrl
}: {
    readonly catalog: LlmsCatalog;
    readonly siteUrl: string;
}): string {
    const entities = (
        headingKey: string,
        list: readonly LlmsEntity[],
        pathFor: (slug: string) => string
    ) =>
        sectionBlock({
            heading: copy(`sections.${headingKey}`),
            lines: entityLines({
                entities: list,
                siteUrl,
                pathFor,
                maxLength: FULL_SUMMARY_MAX_LENGTH
            })
        });

    const sections = [
        header(),
        sectionBlock({
            heading: copy('sections.organization'),
            lines: organizationLines({ siteUrl })
        }),
        entities('destinations', catalog.destinations, ENTITY_PUBLIC_PATHS.destination),
        entities('accommodations', catalog.accommodations, ENTITY_PUBLIC_PATHS.accommodation),
        sectionBlock({
            heading: copy('sections.events'),
            lines: catalog.events.map((event) =>
                linkLine({
                    label: event.name,
                    url: pageUrl({ siteUrl, path: ENTITY_PUBLIC_PATHS.event(event.slug) }),
                    description: eventDescription({
                        event,
                        summaryMaxLength: FULL_SUMMARY_MAX_LENGTH
                    })
                })
            )
        }),
        entities('posts', catalog.posts, ENTITY_PUBLIC_PATHS.post),
        entities('venues', catalog.venues, ENTITY_PUBLIC_PATHS.venue),
        entities('experiences', catalog.experiences, ENTITY_PUBLIC_PATHS.experience)
    ];
    return `${sections.join('\n\n')}\n`;
}

/**
 * The plain-text body of the 503 both routes answer, in `es`.
 *
 * @returns The unavailable message, newline-terminated.
 */
export function renderLlmsUnavailable(): string {
    return `${copy('unavailable')}\n`;
}
