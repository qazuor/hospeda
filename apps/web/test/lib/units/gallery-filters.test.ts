/**
 * HOS-55 (AC-8.5): the chips of the gallery of a complex or hotel, each with its count and only its
 * photos.
 */

import { describe, expect, it } from 'vitest';
import { buildPhotoFilters, type PhotoGroup } from '@/lib/units/gallery-filters';

const photos = (...names: string[]) => names.map((url) => ({ url }));

const CORAL: PhotoGroup<{ url: string }> = {
    id: 'coral',
    label: 'Coral',
    images: photos('c1', 'c2')
};
const LOFT: PhotoGroup<{ url: string }> = {
    id: 'loft',
    label: 'Loft',
    labelLang: 'es-AR',
    images: photos('l1')
};

const build = (general: { url: string }[], groups: readonly PhotoGroup<{ url: string }>[]) =>
    buildPhotoFilters({ general, groups, allLabel: 'All', placeLabel: 'The complex' });

describe('buildPhotoFilters', () => {
    it('gives each chip its count, its cover and only its photos (AC-8.5)', () => {
        const filters = build(photos('g1', 'g2', 'g3'), [CORAL, LOFT]);

        expect(
            filters.map(({ id, label, count, cover, images }) => [
                id,
                label,
                count,
                cover,
                images.map(({ url }) => url)
            ])
        ).toEqual([
            ['all', 'All', 6, 'g1', ['g1', 'g2', 'g3', 'c1', 'c2', 'l1']],
            ['place', 'The complex', 3, 'g1', ['g1', 'g2', 'g3']],
            ['coral', 'Coral', 2, 'c1', ['c1', 'c2']],
            ['loft', 'Loft', 1, 'l1', ['l1']]
        ]);
        expect(filters[3]?.labelLang).toBe('es-AR');
    });

    it('makes no chip for a group without photos', () => {
        const filters = build(photos('g1'), [CORAL, { ...LOFT, images: [] }]);

        expect(filters.map(({ id }) => id)).toEqual(['all', 'place', 'coral']);
    });

    it('makes no chip for a place without photos', () => {
        expect(build([], [CORAL]).map(({ id, count }) => [id, count])).toEqual([
            ['all', 2],
            ['coral', 2]
        ]);
    });

    it('makes no chips without groups, or when no group has a photo', () => {
        expect(build(photos('g1'), [])).toEqual([]);
        expect(build(photos('g1'), [{ ...LOFT, images: [] }])).toEqual([]);
    });
});
