/**
 * @file llms-markdown.ts
 * @description Renders `llms.txt` and `llms-full.txt` (https://llmstxt.org)
 * from an already-loaded {@link LlmsCatalog} (HOS-3085).
 *
 * Pure: the catalog, the site URL and "now" are injected, so both documents are
 * testable without network or env. Only `/es/` URLs are emitted — Spanish is
 * the canonical locale, and an untranslated en/pt page is `noindex` (HOS-3081).
 *
 * Organization facts come from `ORGANIZATION_INFO` / `SOCIAL_PROFILE_URLS`, the
 * same constants the Organization JSON-LD reads (HOS-3084), so the two
 * descriptions of Hospeda cannot drift apart.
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

/** How many upcoming events `llms.txt` lists. */
export const UPCOMING_EVENTS_LIMIT = 20;

/** How many recent guides (posts) `llms.txt` lists. */
export const RECENT_POSTS_LIMIT = 20;

/** Longest summary `llms.txt` prints per link, after cutting to two sentences. */
export const INDEX_SUMMARY_MAX_LENGTH = 280;

/** Longest summary `llms-full.txt` prints per entity. */
export const FULL_SUMMARY_MAX_LENGTH = 600;

/** Time zone event dates are printed in: the region the site covers. */
const EVENT_TIME_ZONE = 'America/Argentina/Buenos_Aires';

/** Locale every URL and every date of both files is written in. */
const LOCALE = 'es';

const EVENT_DATE_FORMAT = new Intl.DateTimeFormat('es-AR', {
    dateStyle: 'long',
    timeZone: EVENT_TIME_ZONE
});

/**
 * Cuts a summary down cleanly: whitespace collapsed, at most `maxSentences`
 * sentences, and — when still too long — cut at a word boundary with an
 * ellipsis. Never cuts mid-word.
 *
 * @param params.text - Raw summary.
 * @param params.maxLength - Maximum length of the result, ellipsis included.
 * @param params.maxSentences - Maximum number of sentences kept (default: no limit).
 * @returns The trimmed summary, or `''` for blank input.
 */
export function truncateSummary({
    text,
    maxLength,
    maxSentences
}: {
    readonly text: string;
    readonly maxLength: number;
    readonly maxSentences?: number;
}): string {
    const collapsed = normalizeInline(text);
    if (!collapsed) return '';
    const sentences = collapsed.split(/(?<=[.!?…])\s+/);
    const kept =
        maxSentences === undefined ? collapsed : sentences.slice(0, maxSentences).join(' ');
    if (kept.length <= maxLength) return kept;

    const room = kept.slice(0, maxLength - 1);
    const lastSpace = room.lastIndexOf(' ');
    const cut = (lastSpace > 0 ? room.slice(0, lastSpace) : room).replace(/[\s,;:.–-]+$/, '');
    return `${cut}…`;
}

/**
 * Control characters, line/paragraph separators and any whitespace run.
 * Entity text is user-editable: a raw newline would let a name start a new
 * markdown line, heading or link in a file LLMs read as instructions.
 */
// biome-ignore lint/suspicious/noControlCharactersInRegex: matching control characters is the point.
const UNSAFE_WHITESPACE = /[\u0000-\u001F\u007F-\u009F\u2028\u2029\s]+/g;

/**
 * Collapses every control character, line break (including U+2028/U+2029)
 * and whitespace run to one space, and trims. Applied to every interpolated
 * entity field so none of them can break out of its list line.
 *
 * @param text - Raw entity text.
 * @returns Single-line text.
 */
export function normalizeInline(text: string): string {
    return text.replace(UNSAFE_WHITESPACE, ' ').trim();
}

/**
 * Makes entity text safe as a markdown link label (or any inline fragment that
 * must not open a link, autolink or HTML tag): normalized to one line, with
 * `[`, `]`, `\`, `(`, `)`, `<` and `>` backslash-escaped.
 *
 * @param text - Raw entity text.
 * @returns Escaped single-line text.
 */
export function escapeLinkText(text: string): string {
    return normalizeInline(text).replace(/([[\]\\()<>])/g, '\\$1');
}

/**
 * Makes entity prose safe after the `: ` of a list line: one line, and no
 * `[`, `]`, `<`, `>` (or a `\` that could un-escape them) able to open a link
 * or tag. Parentheses stay readable: without a `[...]` before them they
 * cannot form a link.
 *
 * @param text - Already normalized entity prose.
 * @returns Escaped text.
 */
function escapeDescription(text: string): string {
    return normalizeInline(text).replace(/([[\]\\<>])/g, '\\$1');
}

/** One llms.txt list line: `- [label](url): description`. */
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
    const body = lines.length > 0 ? lines.join('\n') : '- (sin elementos publicados por ahora)';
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
    const facts = [schedule, escapeLinkText(event.place)].filter(Boolean).join(', en ');
    const summary = truncateSummary({
        text: event.summary,
        maxLength: summaryMaxLength,
        maxSentences
    });
    return [facts, escapeDescription(summary)].filter(Boolean).join('. ');
}

function organizationLines({ siteUrl }: { readonly siteUrl: string }): readonly string[] {
    const { areaServed, address, email } = ORGANIZATION_INFO;
    const region = `${areaServed.name}, ${areaServed.containedInPlace.name}`;
    return [
        linkLine({
            label: `Sobre ${BRAND_NAME}`,
            url: pageUrl({ siteUrl, path: '/nosotros/' }),
            description: `${ORGANIZATION_INFO.description} Área de servicio: ${region}. Sede en ${address.addressLocality}, ${address.addressRegion}.`
        }),
        linkLine({
            label: 'Contacto',
            url: pageUrl({ siteUrl, path: '/contacto/' }),
            description: `Email ${email}.`
        }),
        ...SOCIAL_PROFILES.filter((profile) => profile.platform !== 'whatsapp').map((profile) =>
            linkLine({
                label: `${BRAND_NAME} en ${profile.platform}`,
                url: profile.url,
                description: 'perfil oficial.'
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
    const { t } = createTranslations(LOCALE);
    return types.map(({ type, slug, count }) =>
        linkLine({
            label: t(`accommodations.byType.types.${type}.name`, type),
            url: pageUrl({ siteUrl, path: `/alojamientos/tipo/${slug}/` }),
            description: `${count} ${count === 1 ? 'alojamiento publicado' : 'alojamientos publicados'}.`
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
        sectionBlock({ heading: 'Organización', lines: organizationLines({ siteUrl }) }),
        sectionBlock({
            heading: 'Destinos',
            lines: entityLines({
                entities: catalog.destinations,
                siteUrl,
                pathFor: ENTITY_PUBLIC_PATHS.destination,
                maxLength: INDEX_SUMMARY_MAX_LENGTH,
                maxSentences: 2
            })
        }),
        sectionBlock({
            heading: 'Alojamientos por tipo',
            lines: accommodationTypeLines({
                types: resolveIndexableAccommodationTypes({ items: catalog.accommodations }),
                siteUrl
            })
        }),
        sectionBlock({
            heading: 'Eventos próximos',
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
            heading: 'Guías recientes',
            lines: entityLines({
                entities: selectRecentPosts({ posts: catalog.posts, limit: RECENT_POSTS_LIMIT }),
                siteUrl,
                pathFor: ENTITY_PUBLIC_PATHS.post,
                maxLength: INDEX_SUMMARY_MAX_LENGTH,
                maxSentences: 2
            })
        }),
        sectionBlock({ heading: 'Optional', lines: optionalLines({ siteUrl }) })
    ];
    return `${sections.join('\n\n')}\n`;
}

function optionalLines({ siteUrl }: { readonly siteUrl: string }): readonly string[] {
    const root = (path: string) => buildCanonicalUrl({ path, siteUrl });
    return [
        linkLine({
            label: 'Contenido completo',
            url: root('/llms-full.txt'),
            description:
                'resumen de cada destino, alojamiento, evento, guía, lugar para comer y salir y experiencia.'
        }),
        linkLine({
            label: 'Sitemap',
            url: root('/sitemap-index.xml'),
            description: 'todas las URLs indexables.'
        }),
        linkLine({ label: 'Alojamientos', url: pageUrl({ siteUrl, path: '/alojamientos/' }) }),
        linkLine({ label: 'Destinos', url: pageUrl({ siteUrl, path: '/destinos/' }) }),
        linkLine({ label: 'Eventos', url: pageUrl({ siteUrl, path: '/eventos/' }) }),
        linkLine({ label: 'Comer y salir', url: pageUrl({ siteUrl, path: '/comer-y-salir/' }) }),
        linkLine({ label: 'Experiencias', url: pageUrl({ siteUrl, path: '/experiencias/' }) }),
        linkLine({ label: 'Publicaciones', url: pageUrl({ siteUrl, path: '/publicaciones/' }) }),
        linkLine({
            label: 'Preguntas frecuentes',
            url: pageUrl({ siteUrl, path: '/preguntas-frecuentes/' })
        })
    ];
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
        heading: string,
        list: readonly LlmsEntity[],
        pathFor: (slug: string) => string
    ) =>
        sectionBlock({
            heading,
            lines: entityLines({
                entities: list,
                siteUrl,
                pathFor,
                maxLength: FULL_SUMMARY_MAX_LENGTH
            })
        });

    const sections = [
        header(),
        sectionBlock({ heading: 'Organización', lines: organizationLines({ siteUrl }) }),
        entities('Destinos', catalog.destinations, ENTITY_PUBLIC_PATHS.destination),
        entities('Alojamientos', catalog.accommodations, ENTITY_PUBLIC_PATHS.accommodation),
        sectionBlock({
            heading: 'Eventos',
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
        entities('Guías y publicaciones', catalog.posts, ENTITY_PUBLIC_PATHS.post),
        entities('Comer y salir', catalog.venues, ENTITY_PUBLIC_PATHS.venue),
        entities('Experiencias', catalog.experiences, ENTITY_PUBLIC_PATHS.experience)
    ];
    return `${sections.join('\n\n')}\n`;
}
