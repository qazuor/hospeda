import { describe, expect, it } from 'vitest';
import { PRODUCTION_PLAN_ACCOMMODATION_VIDEO_UPLOAD_GRANTS } from '../../src/catalog/next-version-entitlements.js';

describe('PRODUCTION_PLAN_ACCOMMODATION_VIDEO_UPLOAD_GRANTS (HOS-2033)', () => {
    it('never lists a trial, floor or Basico plan (trial excluded by owner decision)', () => {
        for (const { slug } of PRODUCTION_PLAN_ACCOMMODATION_VIDEO_UPLOAD_GRANTS) {
            expect(slug).not.toMatch(/basico|trial/);
        }
    });
});
