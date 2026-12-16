import { describe, expect, it } from 'vitest';
import { readExperienceListingQuery } from '@/lib/listing/public-listing-query';

const read = (qs: string) =>
    readExperienceListingQuery({ url: new URL(`https://x.test/es/experiencias/${qs}`) });

describe('readExperienceListingQuery price contract (HOS-3052 / HOS-3122)', () => {
    it('converts the pesos bounds in the URL to integer centavos in the API query', () => {
        const { query, priceFilter } = read('?minPrice=5000&maxPrice=20000');

        expect(query.minPrice).toBe(500000);
        expect(query.maxPrice).toBe(2000000);
        expect(priceFilter.minPrice).toBe(5000);
        expect(priceFilter.maxPrice).toBe(20000);
    });

    it('forwards includeNoPrice=false and omits every price param by default', () => {
        expect(read('?includeNoPrice=false').query.includeNoPrice).toBe(false);

        const { query } = read('');
        expect(query).not.toHaveProperty('minPrice');
        expect(query).not.toHaveProperty('maxPrice');
        expect(query).not.toHaveProperty('includeNoPrice');
    });
});
