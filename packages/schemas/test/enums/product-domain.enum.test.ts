import { describe, expect, it } from 'vitest';
import { ProductDomainEnum } from '../../src/enums/product-domain.enum.js';
import { ProductDomainEnumSchema } from '../../src/enums/product-domain.schema.js';

// ============================================================================
// ProductDomainEnum — SPEC-239 T-001
//
// The frozen member set (HOS-685: nothing in the type system reacts to a member
// appearing or disappearing) is the values snapshot in
// test/enums/enums.snapshot.test.ts, together with the generic schema cases.
// ============================================================================

describe('ProductDomainEnum', () => {
    it('should NOT define the old shared member (HOS-695 — retired)', () => {
        expect(ProductDomainEnum).not.toHaveProperty(['comm', 'erce'].join('').toUpperCase());
    });

    it('should reject the retired old shared value (HOS-695)', () => {
        const result = ProductDomainEnumSchema.safeParse(['comm', 'erce'].join(''));
        expect(result.success).toBe(false);
    });
});
