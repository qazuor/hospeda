/**
 * @file translation-indexability.test.ts
 * @description Tests for the single "is this page really translated" predicate
 * (HOS-3081), over translated, half-translated and untranslated payloads of
 * each entity type.
 */

import { describe, expect, it } from 'vitest';
import {
    isTranslated,
    resolveBlockLangs,
    resolveEntityTranslationSeo,
    resolveFallbackLang,
    resolveTranslatedLocales
} from '../../../src/lib/seo/translation-indexability';
import {
    ACCOMMODATION_HALF,
    ACCOMMODATION_RICH_ES_ONLY,
    ACCOMMODATION_TRANSLATED,
    ACCOMMODATION_UNTRANSLATED,
    DESTINATION_HALF,
    DESTINATION_TRANSLATED,
    DESTINATION_UNTRANSLATED,
    EVENT_HALF,
    EVENT_TRANSLATED,
    EVENT_UNTRANSLATED,
    EXPERIENCE_RICH_ES_ONLY,
    EXPERIENCE_TRANSLATED,
    POST_HALF,
    POST_TRANSLATED,
    POST_UNTRANSLATED,
    VENUE_ENTRY_NOTE_ES_ONLY,
    VENUE_TRANSLATED
} from '../../fixtures/translation-payloads';

describe('isTranslated', () => {
    it('is always true for es, even with no translation at all', () => {
        // Arrange
        const entity = POST_UNTRANSLATED;

        // Act
        const result = isTranslated({ entity, locale: 'es', kind: 'post' });

        // Assert
        expect(result).toBe(true);
    });

    describe('accommodation', () => {
        it('translated: true in en and pt', () => {
            expect(
                isTranslated({
                    entity: ACCOMMODATION_TRANSLATED,
                    locale: 'en',
                    kind: 'accommodation'
                })
            ).toBe(true);
            expect(
                isTranslated({
                    entity: ACCOMMODATION_TRANSLATED,
                    locale: 'pt',
                    kind: 'accommodation'
                })
            ).toBe(true);
        });

        it('half translated: true in en, false in pt (description missing)', () => {
            expect(
                isTranslated({ entity: ACCOMMODATION_HALF, locale: 'en', kind: 'accommodation' })
            ).toBe(true);
            expect(
                isTranslated({ entity: ACCOMMODATION_HALF, locale: 'pt', kind: 'accommodation' })
            ).toBe(false);
        });

        it('a rich description in Spanish only makes the page untranslated', () => {
            const entity = {
                ...ACCOMMODATION_TRANSLATED,
                richDescriptionI18n: { es: '**Bienvenidos**', en: '', pt: '' }
            };
            expect(isTranslated({ entity, locale: 'en', kind: 'accommodation' })).toBe(false);
        });
    });

    describe('destination', () => {
        it('untranslated: false in en and pt', () => {
            expect(
                isTranslated({
                    entity: DESTINATION_UNTRANSLATED,
                    locale: 'en',
                    kind: 'destination'
                })
            ).toBe(false);
            expect(
                isTranslated({
                    entity: DESTINATION_UNTRANSLATED,
                    locale: 'pt',
                    kind: 'destination'
                })
            ).toBe(false);
        });

        it('prose translated: true even though the proper-noun name is not', () => {
            expect(
                isTranslated({ entity: DESTINATION_TRANSLATED, locale: 'en', kind: 'destination' })
            ).toBe(true);
        });

        it('without kind the untranslated name counts, so kind is what exempts it', () => {
            expect(isTranslated({ entity: DESTINATION_TRANSLATED, locale: 'en' })).toBe(false);
        });
    });

    describe('accommodation (missing states)', () => {
        it('untranslated: false in en and pt', () => {
            for (const locale of ['en', 'pt'] as const) {
                expect(
                    isTranslated({
                        entity: ACCOMMODATION_UNTRANSLATED,
                        locale,
                        kind: 'accommodation'
                    })
                ).toBe(false);
            }
        });

        it('rich description in Spanish only: false in en and pt, true in es', () => {
            expect(
                resolveTranslatedLocales({
                    entity: ACCOMMODATION_RICH_ES_ONLY,
                    kind: 'accommodation'
                })
            ).toEqual(['es']);
        });
    });

    describe('destination (half)', () => {
        it('en summary without en description: false in en and pt', () => {
            expect(
                resolveTranslatedLocales({ entity: DESTINATION_HALF, kind: 'destination' })
            ).toEqual(['es']);
        });
    });

    describe('venue', () => {
        it('translated (entry note included): true in en and pt', () => {
            expect(resolveTranslatedLocales({ entity: VENUE_TRANSLATED, kind: 'venue' })).toEqual([
                'es',
                'en',
                'pt'
            ]);
        });

        it('regression: a Spanish-only entry note makes en and pt untranslated', () => {
            // Arrange: name, summary and description are translated; only the note is not.
            const entity = VENUE_ENTRY_NOTE_ES_ONLY;

            // Act
            const locales = resolveTranslatedLocales({ entity, kind: 'venue' });

            // Assert
            expect(locales).toEqual(['es']);
        });
    });

    describe('experience', () => {
        it('translated: true in en and pt', () => {
            expect(
                resolveTranslatedLocales({ entity: EXPERIENCE_TRANSLATED, kind: 'experience' })
            ).toEqual(['es', 'en', 'pt']);
        });

        it('a Spanish-only rich description (no public i18n) makes en and pt untranslated', () => {
            expect(
                resolveTranslatedLocales({ entity: EXPERIENCE_RICH_ES_ONLY, kind: 'experience' })
            ).toEqual(['es']);
        });
    });

    describe('event', () => {
        it('translated: true in en and pt', () => {
            expect(resolveTranslatedLocales({ entity: EVENT_TRANSLATED, kind: 'event' })).toEqual([
                'es',
                'en',
                'pt'
            ]);
        });

        it('untranslated (empty i18n objects, legacy columns only): false', () => {
            expect(isTranslated({ entity: EVENT_UNTRANSLATED, locale: 'en', kind: 'event' })).toBe(
                false
            );
        });

        it('half translated: true in en, false in pt (null description)', () => {
            expect(isTranslated({ entity: EVENT_HALF, locale: 'en', kind: 'event' })).toBe(true);
            expect(isTranslated({ entity: EVENT_HALF, locale: 'pt', kind: 'event' })).toBe(false);
        });
    });

    describe('post', () => {
        it('translated: true in en and pt', () => {
            expect(isTranslated({ entity: POST_TRANSLATED, locale: 'en', kind: 'post' })).toBe(
                true
            );
            expect(isTranslated({ entity: POST_TRANSLATED, locale: 'pt', kind: 'post' })).toBe(
                true
            );
        });

        it('half translated (title + summary, Spanish body): false', () => {
            expect(isTranslated({ entity: POST_HALF, locale: 'en', kind: 'post' })).toBe(false);
        });

        it('legacy row with no i18n objects: false', () => {
            expect(isTranslated({ entity: POST_UNTRANSLATED, locale: 'pt', kind: 'post' })).toBe(
                false
            );
        });
    });

    it('a whitespace-only translation does not count', () => {
        const entity = { nameI18n: { es: 'Casa', en: '   ', pt: 'Casa' } };
        expect(isTranslated({ entity, locale: 'en' })).toBe(false);
    });

    it('a slot with no Spanish source has nothing to translate', () => {
        const entity = { nameI18n: { es: 'Casa', en: 'House', pt: 'Casa' }, summary: '' };
        expect(isTranslated({ entity, locale: 'en' })).toBe(true);
    });
});

describe('resolveTranslatedLocales', () => {
    it('lists es plus every locale the entity is translated into, in order', () => {
        expect(resolveTranslatedLocales({ entity: ACCOMMODATION_TRANSLATED })).toEqual([
            'es',
            'en',
            'pt'
        ]);
        expect(resolveTranslatedLocales({ entity: EVENT_HALF, kind: 'event' })).toEqual([
            'es',
            'en'
        ]);
        expect(resolveTranslatedLocales({ entity: POST_UNTRANSLATED, kind: 'post' })).toEqual([
            'es'
        ]);
    });
});

describe('resolveEntityTranslationSeo', () => {
    it('translated page: indexable in its own locale', () => {
        const result = resolveEntityTranslationSeo({
            entity: POST_TRANSLATED,
            locale: 'en',
            kind: 'post'
        });
        expect(result).toEqual({
            isTranslated: true,
            translatedLocales: ['es', 'en', 'pt']
        });
    });

    it('untranslated page: the page locale is out of the cluster', () => {
        const result = resolveEntityTranslationSeo({
            entity: POST_HALF,
            locale: 'en',
            kind: 'post'
        });
        expect(result).toEqual({
            isTranslated: false,
            translatedLocales: ['es']
        });
    });
});

describe('resolveFallbackLang / resolveBlockLangs', () => {
    it('labels only the blocks that fall back to Spanish (half-translated post)', () => {
        // Arrange: title and summary translated, body Spanish only.
        const langs = resolveBlockLangs({ entity: POST_HALF, locale: 'en' });

        // Assert
        expect(langs).toEqual({ body: 'es-AR' });
    });

    it('labels every prose block of an untranslated entity', () => {
        expect(resolveBlockLangs({ entity: ACCOMMODATION_UNTRANSLATED, locale: 'pt' })).toEqual({
            headline: 'es-AR',
            summary: 'es-AR',
            body: 'es-AR'
        });
    });

    it('labels the venue entry note on its own', () => {
        expect(resolveBlockLangs({ entity: VENUE_ENTRY_NOTE_ES_ONLY, locale: 'en' })).toEqual({
            entryNote: 'es-AR'
        });
    });

    it('never labels anything on the es page or on a translated block', () => {
        expect(resolveBlockLangs({ entity: POST_UNTRANSLATED, locale: 'es' })).toEqual({});
        expect(
            resolveFallbackLang({ entity: POST_TRANSLATED, locale: 'pt', field: 'body' })
        ).toBeUndefined();
    });

    it('a slot with no Spanish source is not labelled', () => {
        expect(
            resolveFallbackLang({ entity: POST_HALF, locale: 'en', field: 'rich' })
        ).toBeUndefined();
    });
});
