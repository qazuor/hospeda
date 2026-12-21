/**
 * @file seo-editor.i18n-utils.test.ts
 * @description Helpers behind per-locale SEO editing (HOS-3170).
 */
import { describe, expect, it } from 'vitest';
import {
    buildSeoI18nPayload,
    buildSeoLocaleFallbacks
} from '../../../src/components/seo/seo-editor.utils';

const ENGLISH = { title: 'Colón, Entre Ríos: hot springs and river beaches' };
const PORTUGUESE = { title: 'Colón, Entre Ríos: termas e praias de rio' };

describe('buildSeoI18nPayload', () => {
    it('should replace only the edited locale and keep the stored other one', () => {
        expect(
            buildSeoI18nPayload({
                stored: { en: ENGLISH, pt: { title: 'Velho título que fica salvo' } },
                locale: 'pt',
                values: { title: `  ${PORTUGUESE.title}  `, description: '' }
            })
        ).toEqual({ en: ENGLISH, pt: PORTUGUESE });
    });

    it('should drop a locale whose form is emptied', () => {
        expect(
            buildSeoI18nPayload({
                stored: { en: ENGLISH, pt: PORTUGUESE },
                locale: 'pt',
                values: { title: ' ', description: '' }
            })
        ).toEqual({ en: ENGLISH });
    });

    it('should return null when no translated override is left', () => {
        expect(
            buildSeoI18nPayload({
                stored: { en: ENGLISH },
                locale: 'en',
                values: { title: '', description: '' }
            })
        ).toBeNull();
    });
});

describe('buildSeoLocaleFallbacks', () => {
    it('should use the translated text and the locale URL', () => {
        // Act
        const fallbacks = buildSeoLocaleFallbacks({
            siteUrl: 'https://hospeda.com.ar/',
            pathSegment: 'destinos',
            slug: 'colon',
            title: 'Colón',
            titleI18n: { en: 'Colón', pt: 'Colón' },
            description: 'Resumen en español.',
            descriptionI18n: { en: 'English summary.', pt: '' }
        });

        // Assert
        expect(fallbacks.en).toEqual({
            title: 'Colón',
            description: 'English summary.',
            previewUrl: 'https://hospeda.com.ar/en/destinos/colon/'
        });
        // pt has no translated summary yet: the page shows the Spanish summary.
        expect(fallbacks.pt.description).toBe('Resumen en español.');
        expect(fallbacks.pt.previewUrl).toBe('https://hospeda.com.ar/pt/destinos/colon/');
    });
});
