import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';

/**
 * HOS-3812: the button, the route and the service `_canRestore` must ask for the SAME
 * restore permission. These guards pin the delegation in the service source, because a
 * function-level test cannot see which helper the service method calls.
 */

const read = (path: string): string => readFileSync(new URL(path, import.meta.url), 'utf8');

/** Cuts the `protected _canRestore(...)` block out of the service source. */
const restoreBlock = (source: string): string | undefined =>
    /protected _canRestore\([\s\S]*?\n {4}\}/.exec(source)?.[0];

describe('restore permission alignment (HOS-3812)', () => {
    it('AmenityService._canRestore delegates to checkCanDeleteAmenity (AMENITY_DELETE)', () => {
        const block = restoreBlock(read('../../src/services/amenity/amenity.service.ts'));
        expect(block).toBeDefined();
        expect(block).toContain('checkCanDeleteAmenity');
        expect(block).not.toContain('checkCanUpdateAmenity');
    });

    it('FeatureService._canRestore delegates to checkCanRestoreFeature (FEATURE_DELETE)', () => {
        const block = restoreBlock(read('../../src/services/feature/feature.service.ts'));
        expect(block).toBeDefined();
        expect(block).toContain('checkCanRestoreFeature');
        expect(block).not.toContain('checkCanUpdateFeature');
        expect(block).not.toContain('checkCanDeleteFeature');
    });

    it('AttractionService._canRestore delegates to checkCanRestoreAttraction (ATTRACTION_RESTORE)', () => {
        const block = restoreBlock(read('../../src/services/attraction/attraction.service.ts'));
        expect(block).toBeDefined();
        expect(block).toContain('checkCanRestoreAttraction');
        expect(block).not.toContain('checkCanUpdateAttraction');
    });
});
