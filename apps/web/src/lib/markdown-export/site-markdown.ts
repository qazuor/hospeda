/**
 * @file markdown-export/site-markdown.ts
 * @description The two site-level Markdown documents for AI agents (HOS-3146):
 * the Markdown twin of a locale home (`/{lang}/index.md`) and the Markdown 404
 * the middleware answers to an agent (`Accept: text/markdown` preferred over
 * `text/html`) on a path that does not exist.
 *
 * Neither reads the API: every word comes from `@repo/i18n` keys the HTML home
 * and the HTML 404 page already render, plus the `common.llms.*` copy of
 * `llms.txt` for the machine-readable entry points. Nothing here is new copy.
 * The `Optional` heading is the llmstxt.org keyword `llms.txt` also uses
 * (format, not copy), and `llms.txt` is a file name.
 *
 * Caching:
 * - the home twin depends on code and i18n only, so it is the `static` class
 *   tagged `site-config` (a deploy or a platform-settings write purges it);
 * - the 404 is `no-store`, like every 404 this app emits (HOS-2578).
 *
 * Both carry `Vary: Accept`: the same URL answers HTML to a browser.
 */

import { CACHE_TAG_SITE_CONFIG } from '@repo/cache-tags';
import { resolveCacheableControl } from '@/lib/cache/cache-classes';
import { buildStaticCacheHeaders } from '@/lib/cache/response-cache';
import { BRAND_NAME } from '@/lib/constants';
import { createTranslations, isValidLocale, type SupportedLocale } from '@/lib/i18n';
import { buildCanonicalUrl } from '@/lib/seo/canonical-url';
import { buildHomeMarkdownPath, MARKDOWN_CONTENT_TYPE } from './markdown-routes';

/** The llmstxt.org keyword for the skippable section. Format, not copy. */
const OPTIONAL_HEADING = 'Optional';

/** File name of the agent index, used as its own link text. */
const LLMS_FILE_NAME = 'llms.txt';

/**
 * The home's "explore" links: the public sections, labelled with the
 * breadcrumb labels the HTML already shows.
 */
const HOME_SECTION_LINKS = [
    { labelKey: 'nav.breadcrumbLabels.destinations', path: '/destinos/' },
    { labelKey: 'nav.breadcrumbLabels.accommodations', path: '/alojamientos/' },
    { labelKey: 'nav.breadcrumbLabels.events', path: '/eventos/' },
    { labelKey: 'nav.breadcrumbLabels.eatAndDrink', path: '/comer-y-salir/' },
    { labelKey: 'nav.breadcrumbLabels.experiences', path: '/experiencias/' },
    { labelKey: 'nav.breadcrumbLabels.posts', path: '/publicaciones/' },
    { labelKey: 'nav.breadcrumbLabels.faq', path: '/preguntas-frecuentes/' }
] as const;

/** Absolute URL of a site path. */
function absolute({ siteUrl, path }: { readonly siteUrl: string; readonly path: string }): string {
    return buildCanonicalUrl({ path, siteUrl });
}

/** The `llms.txt` + sitemap lines shared by the home and the 404. */
function agentEntryPointLines({
    siteUrl,
    t,
    withFullCatalog
}: {
    readonly siteUrl: string;
    readonly t: ReturnType<typeof createTranslations>['t'];
    readonly withFullCatalog: boolean;
}): readonly string[] {
    return [
        `- [${LLMS_FILE_NAME}](${absolute({ siteUrl, path: '/llms.txt' })})`,
        ...(withFullCatalog
            ? [
                  `- [${t('common.llms.optional.full')}](${absolute({ siteUrl, path: '/llms-full.txt' })}): ${t('common.llms.optional.fullDescription')}`
              ]
            : []),
        `- [${t('common.llms.optional.sitemap')}](${absolute({ siteUrl, path: '/sitemap-index.xml' })}): ${t('common.llms.optional.sitemapDescription')}`
    ];
}

/**
 * Renders the Markdown twin of a locale home: what Hospeda is and who it is
 * for (the home's own hero and "about us" copy), the public sections, the
 * owners' entry point and the agent entry points (`llms.txt`, sitemap).
 *
 * @param params.locale - Locale of the home.
 * @param params.siteUrl - Configured public site URL.
 * @returns The Markdown document, newline-terminated.
 */
export function renderHomeMarkdown({
    locale,
    siteUrl
}: {
    readonly locale: SupportedLocale;
    readonly siteUrl: string;
}): string {
    const { t } = createTranslations(locale);
    const page = (path: string) => absolute({ siteUrl, path: `/${locale}${path}` });
    const sections = [
        `# ${BRAND_NAME}\n\n> ${t('home.description')}\n\n${t('home.hero.subtitle')}`,
        [
            `## ${t('home.about.title')}`,
            t('home.about.description'),
            `- [${t('home.about.cta')}](${page('/nosotros/')})`
        ].join('\n\n'),
        `## ${t('home.categoryTiles.sectionTitle')}\n\n${HOME_SECTION_LINKS.map(
            ({ labelKey, path }) => `- [${t(labelKey)}](${page(path)})`
        ).join('\n')}`,
        `## ${t('home.ownerCta.accentSubtitle')}\n\n- [${t('home.ownerCta.ctaButton')}](${page('/planes/anfitriones/')})`,
        `## ${OPTIONAL_HEADING}\n\n${agentEntryPointLines({ siteUrl, t, withFullCatalog: true }).join('\n')}`
    ];
    return `${sections.join('\n\n')}\n`;
}

/**
 * Renders the Markdown 404: the HTML 404 page's own heading and message, a
 * link home and the agent entry points (`llms.txt`, sitemap).
 *
 * @param params.locale - Locale of the requested path (default when none).
 * @param params.siteUrl - Configured public site URL.
 * @returns The Markdown document, newline-terminated.
 */
export function renderNotFoundMarkdown({
    locale,
    siteUrl
}: {
    readonly locale: SupportedLocale;
    readonly siteUrl: string;
}): string {
    const { t } = createTranslations(locale);
    const lines = [
        `- [${t('error.404.goHome')}](${absolute({ siteUrl, path: `/${locale}/` })})`,
        ...agentEntryPointLines({ siteUrl, t, withFullCatalog: false })
    ];
    return `# ${t('error.404.heading')}\n\n${t('error.404.message')}\n\n${lines.join('\n')}\n`;
}

/** Headers every site-level Markdown response carries. */
const MARKDOWN_BASE_HEADERS = {
    'Content-Type': MARKDOWN_CONTENT_TYPE,
    'X-Content-Type-Options': 'nosniff',
    Vary: 'Accept'
} as const;

/**
 * The response of `/{lang}/index.md`: `200` with the home document, edge
 * cacheable as `static` under `site-config`; `404` (`no-store`) for an
 * unsupported language.
 *
 * @param params.lang - `params.lang` of the route.
 * @param params.siteUrl - Configured public site URL.
 * @returns The response the endpoint must return.
 */
export function serveHomeMarkdown({
    lang,
    siteUrl
}: {
    readonly lang: string | undefined;
    readonly siteUrl: string;
}): Response {
    if (!lang || !isValidLocale(lang)) {
        return new Response(null, { status: 404, headers: { 'Cache-Control': 'no-store' } });
    }
    const selfUrl = absolute({ siteUrl, path: buildHomeMarkdownPath({ locale: lang }) });
    return new Response(renderHomeMarkdown({ locale: lang, siteUrl }), {
        status: 200,
        headers: {
            ...MARKDOWN_BASE_HEADERS,
            Link: `<${selfUrl}>; rel="canonical"`,
            ...buildStaticCacheHeaders({
                cacheControl: resolveCacheableControl({ cacheClass: 'static' }),
                tags: [CACHE_TAG_SITE_CONFIG]
            })
        }
    });
}

/**
 * The Markdown 404 the middleware answers to an agent on a missing path.
 * `no-store`: a 404 is a statement about "right now" (HOS-2578).
 *
 * @param params.locale - Locale of the requested path (default when none).
 * @param params.siteUrl - Configured public site URL.
 * @returns A `404` Markdown response.
 */
export function buildNotFoundMarkdownResponse({
    locale,
    siteUrl
}: {
    readonly locale: SupportedLocale;
    readonly siteUrl: string;
}): Response {
    return new Response(renderNotFoundMarkdown({ locale, siteUrl }), {
        status: 404,
        headers: { ...MARKDOWN_BASE_HEADERS, 'Cache-Control': 'no-store' }
    });
}
