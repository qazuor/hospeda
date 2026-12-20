/**
 * @file seo-i18n.schema.test.ts
 * @description Per-locale SEO overrides (HOS-3170).
 *
 * `seoI18n` holds the en/pt overrides; the Spanish one stays in `seo`. The
 * `SeoSchema` bounds (title 30–60, description 70–160) must hold for every
 * locale on its own, and the entity schemas of destinations, posts and events
 * must carry the field through to their public payloads.
 */
import { describe, expect, it } from 'vitest';
import { SeoI18nSchema } from '../../src/common/seo.schema.js';
import { DestinationPublicSchema } from '../../src/entities/destination/destination.access.schema.js';
import { DestinationUpdateInputSchema } from '../../src/entities/destination/destination.crud.schema.js';
import { EventPublicSchema } from '../../src/entities/event/event.access.schema.js';
import { PostPublicSchema } from '../../src/entities/post/post.access.schema.js';

const VALID_TITLE = 'Colón, Entre Ríos: hot springs and river beaches';
const VALID_DESCRIPTION =
    'Discover Colón on the Uruguay River: hot springs, river beaches, El Palmar National Park and places to stay.';

/** Error message codes reported for one locale's field, in order. */
function messagesFor({
    input,
    locale,
    field
}: {
    readonly input: unknown;
    readonly locale: 'en' | 'pt';
    readonly field: 'title' | 'description';
}): readonly string[] {
    const result = SeoI18nSchema.safeParse(input);
    if (result.success) return [];
    return result.error.issues
        .filter((issue) => issue.path[0] === locale && issue.path[1] === field)
        .map((issue) => issue.message);
}

describe('SeoI18nSchema', () => {
    it('should accept a valid override in each translated locale', () => {
        // Arrange
        const input = {
            en: { title: VALID_TITLE, description: VALID_DESCRIPTION },
            pt: {
                title: 'Colón, Entre Ríos: termas e praias de rio',
                description: VALID_DESCRIPTION
            }
        };

        // Act
        const result = SeoI18nSchema.safeParse(input);

        // Assert
        expect(result.success).toBe(true);
    });

    it('should accept a locale that is missing, null or empty (no override)', () => {
        expect(SeoI18nSchema.safeParse({}).success).toBe(true);
        expect(SeoI18nSchema.safeParse({ en: null }).success).toBe(true);
        expect(SeoI18nSchema.safeParse({ pt: { title: '', description: '' } }).success).toBe(true);
    });

    it.each(['en', 'pt'] as const)('should reject a %s title under 30 characters', (locale) => {
        expect(
            messagesFor({ input: { [locale]: { title: 'Too short' } }, locale, field: 'title' })
        ).toEqual(['zodError.common.seo.title.min']);
    });

    it.each(['en', 'pt'] as const)('should reject a %s title over 60 characters', (locale) => {
        expect(
            messagesFor({ input: { [locale]: { title: 'x'.repeat(61) } }, locale, field: 'title' })
        ).toEqual(['zodError.common.seo.title.max']);
    });

    it.each([
        'en',
        'pt'
    ] as const)('should reject a %s description outside 70–160 characters', (locale) => {
        expect(
            messagesFor({
                input: { [locale]: { description: 'x'.repeat(69) } },
                locale,
                field: 'description'
            })
        ).toEqual(['zodError.common.seo.description.min']);
        expect(
            messagesFor({
                input: { [locale]: { description: 'x'.repeat(161) } },
                locale,
                field: 'description'
            })
        ).toEqual(['zodError.common.seo.description.max']);
    });

    it('should validate each locale independently', () => {
        // Arrange: en is valid, pt is too short.
        const input = {
            en: { title: VALID_TITLE },
            pt: { title: 'Curto demais' }
        };

        // Act
        const result = SeoI18nSchema.safeParse(input);

        // Assert
        expect(result.success).toBe(false);
        expect(messagesFor({ input, locale: 'en', field: 'title' })).toEqual([]);
        expect(messagesFor({ input, locale: 'pt', field: 'title' })).toEqual([
            'zodError.common.seo.title.min'
        ]);
    });

    it('should drop an es key: the Spanish override lives only in `seo`', () => {
        // Act
        const result = SeoI18nSchema.parse({
            es: { title: 'Colón, Entre Ríos: termas y playas de río' },
            en: { title: VALID_TITLE }
        });

        // Assert
        expect(result).toEqual({ en: { title: VALID_TITLE } });
    });
});

describe('seoI18n on the translated entities', () => {
    const seoI18n = { en: { title: VALID_TITLE }, pt: null };

    it.each([
        ['DestinationPublicSchema', DestinationPublicSchema],
        ['PostPublicSchema', PostPublicSchema],
        ['EventPublicSchema', EventPublicSchema]
    ] as const)('%s should expose seoI18n', (_name, schema) => {
        expect(Object.keys(schema.shape)).toContain('seoI18n');
        expect(schema.shape.seoI18n.safeParse(seoI18n).success).toBe(true);
    });

    it('should let an admin update carry seoI18n and reject an out-of-bounds locale', () => {
        expect(DestinationUpdateInputSchema.safeParse({ seoI18n }).success).toBe(true);
        expect(
            DestinationUpdateInputSchema.safeParse({ seoI18n: { pt: { title: 'Curto' } } }).success
        ).toBe(false);
    });
});
