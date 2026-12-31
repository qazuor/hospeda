/**
 * @file alojamientos-searched-guests.test.ts
 * @description HOS-55 (AC-11.12): the pages that search by people hand that number to the cards,
 * or "Hasta 48 personas combinando cabañas" never shows on the first load.
 *
 * Astro pages cannot be rendered in Vitest, so this reads their source.
 */

import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { describe, expect, it } from 'vitest';

const PAGES = resolve(__dirname, '../../src/pages/[lang]/alojamientos');

describe.each([
    ['index.astro', 'parsedFilters.minGuests'],
    ['tipo/[type]/index.astro', 'parsedFilters.minGuests'],
    ['mapa.astro', 'minGuests']
])('alojamientos/%s', (page, guests) => {
    it('builds every card with the people searched for', () => {
        const src = readFileSync(resolve(PAGES, page), 'utf8');
        const calls = src.match(/toAccommodationCardProps\(\{.*?\}\)/gs) ?? [];

        expect(calls).not.toHaveLength(0);
        for (const call of calls) expect(call).toContain(`searchedGuests: ${guests} }`);
    });
});
