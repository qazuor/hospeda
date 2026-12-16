/**
 * @file post-localized-text.test.ts
 * @description The post detail page reads `titleI18n`, `summaryI18n` and
 * `contentI18n` for the page locale (HOS-3081). Covers the helper and pins the
 * page to it.
 */

import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { describe, expect, it } from 'vitest';
import { resolvePostLocalizedText } from '../../../src/lib/post/post-localized-text';
import { POST_HALF, POST_TRANSLATED, POST_UNTRANSLATED } from '../../fixtures/translation-payloads';

describe('resolvePostLocalizedText', () => {
    it('reads the en translation of title, summary and content', () => {
        // Act
        const result = resolvePostLocalizedText({ post: POST_TRANSLATED, locale: 'en' });

        // Assert
        expect(result).toEqual({
            title: 'El Palmar guide',
            summary: 'Everything to know before you go.',
            content: '## Getting there\n\nTake route 14.',
            lang: { title: undefined, summary: undefined, content: undefined }
        });
    });

    it('reads the pt translation', () => {
        const result = resolvePostLocalizedText({ post: POST_TRANSLATED, locale: 'pt' });
        expect(result.title).toBe('Guia de El Palmar');
        expect(result.content).toBe('## Como chegar\n\nPela rodovia 14.');
    });

    it('falls back to the Spanish source field by field', () => {
        const result = resolvePostLocalizedText({ post: POST_HALF, locale: 'en' });
        expect(result.title).toBe('El Palmar guide');
        expect(result.content).toBe('## Cómo llegar\n\nPor la ruta 14.');
    });

    it('labels only the block that fell back to Spanish (review finding, partial post)', () => {
        // Act
        const result = resolvePostLocalizedText({ post: POST_HALF, locale: 'en' });

        // Assert: the English title and summary keep the page language.
        expect(result.lang).toEqual({ title: undefined, summary: undefined, content: 'es-AR' });
    });

    it('a legacy row without i18n objects renders its Spanish columns', () => {
        const result = resolvePostLocalizedText({ post: POST_UNTRANSLATED, locale: 'en' });
        expect(result).toEqual({
            title: 'Postales del Litoral',
            summary: 'Una recorrida en fotos.',
            content: 'Texto en español.',
            lang: { title: 'es-AR', summary: 'es-AR', content: 'es-AR' }
        });
    });
});

describe('publicaciones/[slug].astro reads the localized post', () => {
    const src = readFileSync(
        resolve(__dirname, '../../../src/pages/[lang]/publicaciones/[slug].astro'),
        'utf8'
    );

    it('resolves title, summary and content through the helper', () => {
        expect(src).toMatch(
            /const \{\s*title,\s*summary,\s*content: localizedContent,\s*lang: postLang\s*\} = resolvePostLocalizedText\(\{ post, locale \}\)/
        );
        expect(src).not.toMatch(/String\(post\.title/);
        expect(src).not.toMatch(/post\.contentHtml/);
    });

    it('hands each block its own lang', () => {
        expect(src).toContain('titleLang={postLang.title}');
        expect(src).toContain('summaryLang={postLang.summary}');
        expect(src).toContain(
            '<PostContent safeContentHtml={safeContentHtml} lang={postLang.content} />'
        );
    });

    it('declares its translation status to the layout', () => {
        expect(src).toMatch(
            /resolveEntityTranslationSeo\(\{ entity: post, locale, kind: 'post' \}\)/
        );
        expect(src).toContain('translation={translation}');
    });
});
