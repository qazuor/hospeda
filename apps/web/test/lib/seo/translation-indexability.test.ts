/**
 * @file translation-indexability.test.ts
 * @description Tests for the single "is this page really translated" predicate
 * (HOS-3081), over translated, half-translated and untranslated payloads of
 * each entity type.
 */

import { describe, expect, it } from 'vitest';
import {
    isTranslated,
    resolveEntityTranslationSeo,
    resolveTranslatedLocales
} from '../../../src/lib/seo/translation-indexability';
import {
    ACCOMMODATION_HALF,
    ACCOMMODATION_TRANSLATED,
    DESTINATION_TRANSLATED,
    DESTINATION_UNTRANSLATED,
    EVENT_HALF,
    EVENT_UNTRANSLATED,
    POST_HALF,
    POST_TRANSLATED,
    POST_UNTRANSLATED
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

    describe('event', () => {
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
            contentLocale: 'en',
            translatedLocales: ['es', 'en', 'pt']
        });
    });

    it('untranslated page: content is es and the page locale is out of the cluster', () => {
        const result = resolveEntityTranslationSeo({
            entity: POST_HALF,
            locale: 'en',
            kind: 'post'
        });
        expect(result).toEqual({
            isTranslated: false,
            contentLocale: 'es',
            translatedLocales: ['es']
        });
    });
});
