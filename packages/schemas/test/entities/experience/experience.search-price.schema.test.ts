/**
 * @file experience.search-price.schema.test.ts
 * @description HTTP price filter params of the public experience search (HOS-3052).
 */
import { describe, expect, it } from 'vitest';
import {
    ExperienceSearchHttpSchema,
    httpToDomainExperienceSearch
} from '../../../src/entities/experience/experience.http.schema';

describe('ExperienceSearchHttpSchema price params', () => {
    it('coerces integer centavos from the query string and maps them to the domain', () => {
        const parsed = ExperienceSearchHttpSchema.parse({
            minPrice: '100000',
            maxPrice: '900000',
            includeNoPrice: 'false'
        });
        const domain = httpToDomainExperienceSearch(parsed);

        expect(domain.minPrice).toBe(100000);
        expect(domain.maxPrice).toBe(900000);
        expect(domain.includeNoPrice).toBe(false);
    });

    it('accepts a zero bound', () => {
        expect(ExperienceSearchHttpSchema.parse({ minPrice: '0' }).minPrice).toBe(0);
    });

    it.each([
        { minPrice: '-1' },
        { maxPrice: '1.5' },
        { minPrice: 'abc' },
        { includeNoPrice: 'maybe' }
    ])('rejects %o', (query) => {
        expect(ExperienceSearchHttpSchema.safeParse(query).success).toBe(false);
    });
});
