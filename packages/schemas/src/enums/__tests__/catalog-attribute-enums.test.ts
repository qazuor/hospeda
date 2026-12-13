import { describe, expect, it } from 'vitest';
import { FeatureCategoryEnum } from '../feature-category.enum.js';
import { FeatureCategoryEnumSchema } from '../feature-category.schema.js';

// HOS-2058: the catalog model enums. Value lists are frozen on purpose -- a pgEnum
// cannot lose a value cheaply, so any change must be a deliberate edit. The
// lists (in pgEnum order) and the generic schema cases are frozen by
// packages/schemas/test/enums/enums.snapshot.test.ts; the owner decision below
// stays here so a snapshot update cannot erase it silently.

describe('FeatureCategoryEnum (HOS-2058)', () => {
    it('has no SECURITY value (owner decision: those rows are OFFER_PROFILE)', () => {
        expect(Object.values(FeatureCategoryEnum)).not.toContain('SECURITY');
        expect(FeatureCategoryEnumSchema.safeParse('SECURITY').success).toBe(false);
    });
});
