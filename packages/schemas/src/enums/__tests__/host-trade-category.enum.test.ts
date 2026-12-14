import { describe, expect, it } from 'vitest';
import { HostTradeCategoryEnum } from '../host-trade-category.enum.js';

// Values, count and the generic schema cases (including the error key):
// packages/schemas/test/enums/enums.snapshot.test.ts. The naming rule below
// constrains values not added yet, which a snapshot cannot do.
describe('HostTradeCategoryEnum', () => {
    it('should use SCREAMING_SNAKE_CASE for every value', () => {
        for (const value of Object.values(HostTradeCategoryEnum)) {
            expect(value).toMatch(/^[A-Z]+(?:_[A-Z]+)*$/);
        }
    });
});
