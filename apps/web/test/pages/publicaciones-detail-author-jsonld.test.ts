/**
 * @file publicaciones-detail-author-jsonld.test.ts
 * @description HOS-375 §5.6 / §6.9 — Article JSON-LD links to a public author
 * profile only when the post has a real author name and slug.
 */

import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { describe, expect, it } from 'vitest';
import type { ArticleAuthor } from '../../src/lib/seo/entity-jsonld';
import { buildArticleLinks } from '../../src/lib/seo/entity-jsonld';
import { serializeJsonLd } from '../../src/lib/seo/jsonld-output';

const siteUrl = 'https://hospeda.com.ar';
const articleUrl = `${siteUrl}/pt/publicaciones/guia/`;
const profileUrl = `${siteUrl}/pt/autores/ana/`;

function serializeArticle({ author }: { readonly author?: ArticleAuthor }): unknown {
    const data = buildArticleLinks({ url: articleUrl, author, inLanguage: 'pt' });
    return JSON.parse(serializeJsonLd({ data, siteUrl }));
}

describe('Article JSON-LD author output', () => {
    it('emits the absolute, localized author profile URL for a real author', () => {
        const article = serializeArticle({ author: { name: 'Ana', url: profileUrl } });

        expect(article).toHaveProperty('author', {
            '@type': 'Person',
            name: 'Ana',
            url: profileUrl
        });
    });

    it('credits the person without emitting a URL when no profile URL was supplied', () => {
        const article = serializeArticle({ author: { name: 'Ana' } });

        expect(article).toHaveProperty('author', { '@type': 'Person', name: 'Ana' });
    });

    it('does not link a profile when the author name is blank, even if a URL was supplied', () => {
        const article = serializeArticle({ author: { name: ' ', url: profileUrl } });

        expect(article).toHaveProperty('author', {
            '@type': 'Organization',
            '@id': `${siteUrl}/#organization`,
            name: 'Hospeda',
            url: `${siteUrl}/`
        });
    });
});

describe('post detail Article JSON-LD wiring', () => {
    const pageSrc = readFileSync(
        resolve(__dirname, '../../src/pages/[lang]/publicaciones/[slug].astro'),
        'utf8'
    );

    it('builds the canonical /autores/ URL only when the name and slug are present', () => {
        // The page has the slug; buildArticleLinks only receives the resolved byline.
        const urlExpression = pageSrc.match(/const articleAuthorUrl\s*=([^;]+);/)?.[1];

        expect(urlExpression).toMatch(/articleAuthorName\s*&&\s*authorForCard\?\.slug\s*\?/);
        expect(urlExpression).toMatch(/\?\s*buildCanonicalUrl\(/);
        expect(urlExpression).toMatch(
            /path:\s*buildUrl\(\{\s*locale,\s*path:\s*`autores\/\$\{authorForCard\.slug\}`/
        );
        expect(urlExpression).toMatch(/:\s*undefined\s*$/);
        expect(pageSrc).not.toContain('publicaciones/autor/');
    });

    it('passes the byline and its URL from the page to the Article links builder', () => {
        const componentSrc = readFileSync(
            resolve(__dirname, '../../src/components/seo/ArticleJsonLd.astro'),
            'utf8'
        );

        expect(pageSrc).toMatch(
            /const articleAuthor\s*=\s*hasPublishableAuthor\s*\?\s*\{\s*name:\s*articleAuthorName,\s*url:\s*articleAuthorUrl\s*\}\s*:\s*undefined;/
        );
        const articleTag = pageSrc.match(/<ArticleJsonLd\b[\s\S]*?\/\s*>/)?.[0];
        expect(articleTag).toMatch(/\bauthor\s*=\s*\{articleAuthor\}/);
        expect(componentSrc).toMatch(
            /\.\.\.buildArticleLinks\(\{\s*url,\s*author,\s*inLanguage\s*\}\)/
        );
    });
});
