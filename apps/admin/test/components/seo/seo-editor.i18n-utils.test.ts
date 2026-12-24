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
    it('should carry only the edited locale, never the other one (HOS-3201)', () => {
        // Act
        const payload = buildSeoI18nPayload({
            synced: { title: 'Velho título que fica salvo', description: '' },
            locale: 'pt',
            values: { title: `  ${PORTUGUESE.title}  `, description: '' }
        });

        // Assert
        expect(payload).toEqual({ pt: PORTUGUESE });
        expect(payload).not.toHaveProperty('en');
    });

    it('should carry only the keys that differ from the synced server value', () => {
        // Act
        const payload = buildSeoI18nPayload({
            synced: { title: ENGLISH.title, description: '' },
            locale: 'en',
            values: { title: ENGLISH.title, description: '' }
        });

        // Assert: nothing changed, nothing to overwrite.
        expect(payload).toEqual({ en: {} });
    });

    it("should clear an emptied key with ''", () => {
        // Act
        const payload = buildSeoI18nPayload({
            synced: { title: PORTUGUESE.title, description: '' },
            locale: 'pt',
            values: { title: ' ', description: '' }
        });

        // Assert
        expect(payload).toEqual({ pt: { title: '' } });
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
