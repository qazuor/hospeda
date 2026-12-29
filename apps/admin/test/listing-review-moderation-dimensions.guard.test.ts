/**
 * Guard: the venue and experience review moderation views render the rated
 * dimensions (HOS-1877, HOS-3255) and the panel never grows a local dimension
 * list. Route files are not rendered here (a TanStack file route needs a
 * router), so this reads the source.
 */

import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';

const ROUTES = [
    ['venue', '../src/routes/_authed/catalogo/comer-y-salir/$id_.reviews.tsx'],
    ['experience', '../src/routes/_authed/catalogo/experiencias/$id_.reviews.tsx']
] as const;

const SCANNED = [
    ...ROUTES.map(([, path]) => path),
    '../src/features/listing/config/listing-review-dimensions.ts',
    '../src/features/listing/components/ListingReviewDimensions.tsx'
];

const DIMENSION_IDS = [
    'food',
    'drinks',
    'music',
    'service',
    'ambiance',
    'value',
    'guide',
    'organization',
    'safety'
] as const;

const read = (relativePath: string): string => readFileSync(join(__dirname, relativePath), 'utf8');

describe('the listing review moderation views show the rated dimensions', () => {
    it.each(ROUTES)('the %s route renders ListingReviewDimensions', (vertical, path) => {
        const source = read(path);
        const start = source.indexOf('<ListingReviewDimensions');

        expect(start, 'ListingReviewDimensions is not rendered').toBeGreaterThan(-1);
        const block = source.slice(start, source.indexOf('/>', start));
        expect(block).toContain(`vertical="${vertical}"`);
        expect(block).toContain('rating={review.rating}');
    });

    it('keeps no local dimension list and compares no vertical literal', () => {
        for (const path of SCANNED) {
            const source = read(path);

            for (const id of DIMENSION_IDS) {
                expect(source, path).not.toContain(`'${id}'`);
                expect(source, path).not.toContain(`"${id}"`);
            }

            expect(source, path).not.toMatch(/(?:===|!==)\s*(['"])(venue|experience)\1/);
        }
    });
});
