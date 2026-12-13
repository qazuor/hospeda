import { describe, expect, it } from 'vitest';
import { TagTypeSchema } from '../tag-type.schema.js';

// Values and the generic schema cases (including the custom error message):
// packages/schemas/test/enums/enums.snapshot.test.ts.
describe('TagTypeSchema', () => {
    it('should reject SCOPE (removed dimension from design)', () => {
        const result = TagTypeSchema.safeParse('SCOPE');
        expect(result.success).toBe(false);
    });
});
