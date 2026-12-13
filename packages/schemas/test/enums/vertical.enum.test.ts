import { describe, expect, it } from 'vitest';
import { ProductDomainEnum } from '../../src/enums/product-domain.enum.js';
import { VerticalEnum } from '../../src/enums/vertical.enum.js';
import { VerticalEnumSchema } from '../../src/enums/vertical.schema.js';

// Values, key order and the generic accept/reject cases:
// test/enums/enums.snapshot.test.ts.
describe('VerticalEnum', () => {
    it('is separate from ProductDomainEnum, which still carries addon', () => {
        expect(Object.values(ProductDomainEnum)).toContain('addon');
        expect(Object.values(VerticalEnum)).not.toContain('addon');
        expect(VerticalEnumSchema.safeParse('addon').success).toBe(false);
    });
});
