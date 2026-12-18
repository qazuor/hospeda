/**
 * HOS-3146 — the site-level Markdown documents for AI agents: the locale home
 * twin (`/{lang}/index.md`) and the Markdown 404.
 *
 * Nothing is mocked but the site URL: the copy is the real `@repo/i18n` copy
 * and the cache headers are the real `buildStaticCacheHeaders` output.
 */
import { describe, expect, it, vi } from 'vitest';

vi.mock('@/lib/env', async (importOriginal) => {
    const actual = await importOriginal<Record<string, unknown>>();
    return { ...actual, getSiteUrl: () => 'https://hospeda.com.ar' };
});

import { createTranslations, SUPPORTED_LOCALES } from '@/lib/i18n';
import {
    buildNotFoundMarkdownResponse,
    renderHomeMarkdown,
    renderNotFoundMarkdown,
    serveHomeMarkdown
} from '@/lib/markdown-export/site-markdown';

const SITE = 'https://hospeda.com.ar';

/** Heading levels of a Markdown document, in order. */
function headingLevels(markdown: string): number[] {
    return markdown
        .split('\n')
        .map((line) => /^(#{1,6}) /.exec(line)?.[1]?.length)
        .filter((level): level is number => level !== undefined);
}

describe('renderHomeMarkdown', () => {
    it.each(SUPPORTED_LOCALES)('%s: says what Hospeda is, in the home copy', (locale) => {
        // Arrange
        const { t } = createTranslations(locale);

        // Act
        const markdown = renderHomeMarkdown({ locale, siteUrl: SITE });

        // Assert
        expect(markdown.startsWith('# Hospeda\n')).toBe(true);
        expect(markdown).toContain(t('home.description'));
        expect(markdown).toContain(t('home.hero.subtitle'));
        expect(markdown).toContain(t('home.about.description'));
        expect(markdown.length).toBeGreaterThan(500);
    });

    it.each(SUPPORTED_LOCALES)('%s: links the sections and the agent entry points', (locale) => {
        const markdown = renderHomeMarkdown({ locale, siteUrl: SITE });

        for (const path of ['destinos', 'alojamientos', 'eventos', 'nosotros']) {
            expect(markdown).toContain(`(${SITE}/${locale}/${path}/)`);
        }
        expect(markdown).toContain(`[llms.txt](${SITE}/llms.txt)`);
        expect(markdown).toContain(`(${SITE}/llms-full.txt)`);
        expect(markdown).toContain(`(${SITE}/sitemap-index.xml)`);
    });

    it.each(SUPPORTED_LOCALES)('%s: one H1, sequential headings, no raw i18n keys', (locale) => {
        const markdown = renderHomeMarkdown({ locale, siteUrl: SITE });

        const levels = headingLevels(markdown);
        expect(levels.filter((level) => level === 1)).toHaveLength(1);
        for (let i = 1; i < levels.length; i++) {
            expect((levels[i] ?? 0) - (levels[i - 1] ?? 0)).toBeLessThanOrEqual(1);
        }
        expect(markdown).not.toMatch(/\b(home|nav|common)\.[a-zA-Z]+\.[a-zA-Z]/);
    });
});

describe('serveHomeMarkdown', () => {
    it('answers 200 text/markdown with Vary: Accept and the static cache headers', async () => {
        // Act
        const response = serveHomeMarkdown({ lang: 'en', siteUrl: SITE });

        // Assert
        expect(response.status).toBe(200);
        expect(response.headers.get('Content-Type')).toBe('text/markdown; charset=utf-8');
        expect(response.headers.get('Vary')).toBe('Accept');
        expect(response.headers.get('X-Content-Type-Options')).toBe('nosniff');
        expect(response.headers.get('Link')).toBe(`<${SITE}/en/index.md>; rel="canonical"`);
        expect(response.headers.get('Cache-Control')).toBe(
            'public, s-maxage=86400, stale-while-revalidate=3600'
        );
        const tags = (response.headers.get('Cache-Tag') ?? '').split(',');
        expect(tags).toContain('test:all');
        expect(tags).toContain('test:site-config');
        expect(await response.text()).toBe(renderHomeMarkdown({ locale: 'en', siteUrl: SITE }));
    });

    it.each([undefined, 'fr'])('answers a non-cacheable 404 for lang %s', (lang) => {
        const response = serveHomeMarkdown({ lang, siteUrl: SITE });

        expect(response.status).toBe(404);
        expect(response.headers.get('Cache-Control')).toBe('no-store');
        expect(response.headers.get('Cache-Tag')).toBeNull();
    });
});

describe('Markdown 404', () => {
    it.each(
        SUPPORTED_LOCALES
    )('%s: explains the error and links llms.txt and the sitemap', (locale) => {
        // Arrange
        const { t } = createTranslations(locale);

        // Act
        const markdown = renderNotFoundMarkdown({ locale, siteUrl: SITE });

        // Assert
        expect(markdown.length).toBeGreaterThanOrEqual(20);
        expect(markdown).toContain(`# ${t('error.404.heading')}`);
        expect(markdown).toContain(t('error.404.message'));
        expect(markdown).toContain(`(${SITE}/llms.txt)`);
        expect(markdown).toContain(`(${SITE}/sitemap-index.xml)`);
        expect(markdown).toContain(`(${SITE}/${locale}/)`);
    });

    it('is a 404 text/markdown, never stored, varied on Accept', async () => {
        const response = buildNotFoundMarkdownResponse({ locale: 'es', siteUrl: SITE });

        expect(response.status).toBe(404);
        expect(response.headers.get('Content-Type')).toBe('text/markdown; charset=utf-8');
        expect(response.headers.get('Cache-Control')).toBe('no-store');
        expect(response.headers.get('Vary')).toBe('Accept');
        expect((await response.text()).length).toBeGreaterThanOrEqual(20);
    });
});
