import { describe, expect, it } from 'vitest';
import { TrialStatusEnumSchema } from '../../src/enums/index.js';

// Values and the generic accept/reject cases: test/enums/enums.snapshot.test.ts.
describe('TrialStatusEnum', () => {
    it('rejects PRE_TRIAL: it is a state with no row in the trial column', () => {
        expect(TrialStatusEnumSchema.safeParse('PRE_TRIAL').success).toBe(false);
    });
});
