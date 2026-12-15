/**
 * @file review-reply-verticals.test.ts
 * @description The review-reply vertical registry (HOS-2926, D-3) covers every
 * `VerticalEnum` value and grants support to the verticals with an owner reply (accommodation, venue and experience since HOS-2707).
 */

import { VerticalEnum } from '@repo/schemas';
import { describe, expect, it } from 'vitest';
import {
    isReplyableVertical,
    REVIEW_REPLY_SUPPORT
} from '../../../../src/mcp/tools/review/review-reply-verticals';

describe('REVIEW_REPLY_SUPPORT', () => {
    it('has exactly one row per VerticalEnum value', () => {
        // Arrange
        const verticals = Object.values(VerticalEnum).sort();

        // Act
        const rows = Object.keys(REVIEW_REPLY_SUPPORT).sort();

        // Assert
        expect(rows).toEqual(verticals);
    });

    it('supports accommodation, venue and experience, and not tourist or partner', () => {
        // Arrange
        const verticals = Object.values(VerticalEnum);

        // Act
        const supported = verticals.filter((vertical) => isReplyableVertical({ vertical }));

        // Assert
        expect(supported).toEqual([
            VerticalEnum.ACCOMMODATION,
            VerticalEnum.VENUE,
            VerticalEnum.EXPERIENCE
        ]);
    });
});
