import { describe, expect, it } from 'vitest';
import {
    SLUG_REDIRECT_MAX_SLUG_LENGTH,
    SlugRedirectResolveQuerySchema,
    SlugRedirectResolveResponseSchema
} from '../../../src/entities/slug-redirect/index.js';
import { SlugRedirectEntityTypeEnum } from '../../../src/enums/index.js';

describe('SlugRedirectResolveQuerySchema (HOS-3080)', () => {
    it('accepts every entity type with a slug', () => {
        // Arrange
        const types = Object.values(SlugRedirectEntityTypeEnum);

        // Act
        const results = types.map((entityType) =>
            SlugRedirectResolveQuerySchema.safeParse({ entityType, slug: 'old-slug' })
        );

        // Assert
        expect(types).toHaveLength(6);
        expect(results.every((result) => result.success)).toBe(true);
    });

    it('trims the slug', () => {
        // Arrange
        const input = { entityType: 'post', slug: '  old-slug  ' };

        // Act
        const result = SlugRedirectResolveQuerySchema.parse(input);

        // Assert
        expect(result.slug).toBe('old-slug');
    });

    it.each([
        ['an unknown entity type', { entityType: 'partner', slug: 'x' }],
        ['an uppercase entity type', { entityType: 'POST', slug: 'x' }],
        ['an empty slug', { entityType: 'post', slug: '' }],
        ['a blank slug', { entityType: 'post', slug: '   ' }],
        [
            'an over-long slug',
            { entityType: 'post', slug: 'a'.repeat(SLUG_REDIRECT_MAX_SLUG_LENGTH + 1) }
        ],
        ['a missing slug', { entityType: 'post' }]
    ])('rejects %s', (_label, input) => {
        // Act
        const result = SlugRedirectResolveQuerySchema.safeParse(input);

        // Assert
        expect(result.success).toBe(false);
    });
});

describe('SlugRedirectResolveResponseSchema (HOS-3080)', () => {
    it('accepts a current slug', () => {
        expect(SlugRedirectResolveResponseSchema.parse({ currentSlug: 'new' })).toEqual({
            currentSlug: 'new'
        });
    });

    it('rejects an empty current slug', () => {
        expect(SlugRedirectResolveResponseSchema.safeParse({ currentSlug: '' }).success).toBe(
            false
        );
    });
});
