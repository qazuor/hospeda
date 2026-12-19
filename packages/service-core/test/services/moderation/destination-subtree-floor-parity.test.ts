/**
 * HOS-3154: the public `ancestorId` subtree (`@repo/db`
 * `buildDestinationSubtreeCondition`) keeps hidden destinations out with its own
 * copy of the public read floor, because `@repo/db` cannot import service-core.
 * This pins the copy to the one definition of "public" (HOS-374 §7.6.1).
 */
import { DESTINATION_SUBTREE_PUBLIC_FLOOR } from '@repo/db';
import { describe, expect, it } from 'vitest';
import { PUBLIC_READ_FLOOR } from '../../../src/services/moderation/public-read-floor';

describe('destination subtree public floor parity (HOS-3154)', () => {
    it('is exactly PUBLIC_READ_FLOOR', () => {
        expect(DESTINATION_SUBTREE_PUBLIC_FLOOR).toEqual(PUBLIC_READ_FLOOR);
    });
});
