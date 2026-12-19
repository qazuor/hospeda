/**
 * HOS-3154: the destination accommodations and events listings
 * (`/destinos/<slug>/alojamientos/`, `/destinos/<slug>/eventos/`) list a
 * department's or a province's whole subtree. Both pages must take their destination filter from
 * `buildDestinationListingScope` (which turns a department or a province into `ancestorId`)
 * instead of sending the exact `destinationId`, which matches nothing for a
 * department because its rows belong to its cities.
 */
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { describe, expect, it } from 'vitest';

const pagesDir = resolve(__dirname, '../../src/pages/[lang]/destinos/[slug]');

const pages = [
    { name: 'alojamientos', file: 'alojamientos/index.astro', call: 'accommodationsApi.list(' },
    { name: 'eventos', file: 'eventos/index.astro', call: 'eventsApi.list(' }
] as const;

describe.each(pages)('destinos/[slug]/$name listing scope (HOS-3154)', ({ file, call }) => {
    const source = readFileSync(resolve(pagesDir, file), 'utf8');

    it('derives the scope from the destination type', () => {
        expect(source).toMatch(
            /const listingScope = buildDestinationListingScope\(\{\s*destinationId: destId,\s*destinationType: dest\.destinationType/
        );
    });

    it('lists with the scope, never with the bare destinationId', () => {
        // Arrange
        const start = source.indexOf(call);
        const args = source.slice(start, source.indexOf(')', start));

        // Assert
        expect(start).toBeGreaterThan(-1);
        expect(args).toContain('...listingScope');
        expect(args).not.toMatch(/destinationId\s*:/);
    });
});
