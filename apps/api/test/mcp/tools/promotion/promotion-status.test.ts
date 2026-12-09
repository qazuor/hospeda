/**
 * HOS-2925 §5.2 - the one helper that derives the state of a promotion.
 */

import { LifecycleStatusEnum } from '@repo/schemas';
import { describe, expect, it } from 'vitest';
import { derivePromotionStatus } from '../../../../src/mcp/tools/promotion/promotion-status';

const NOW = new Date('2026-12-09T12:00:00.000Z');
const DAY = 24 * 60 * 60 * 1000;
const past = new Date(NOW.getTime() - DAY);
const future = new Date(NOW.getTime() + DAY);

describe('derivePromotionStatus', () => {
    it.each([
        ['active, started, no end', LifecycleStatusEnum.ACTIVE, past, null, 'active'],
        ['active, started, ends later', LifecycleStatusEnum.ACTIVE, past, future, 'active'],
        ['active but starts later', LifecycleStatusEnum.ACTIVE, future, null, 'scheduled'],
        ['active with a past end (cron pending)', LifecycleStatusEnum.ACTIVE, past, past, 'ended'],
        ['archived', LifecycleStatusEnum.ARCHIVED, past, future, 'ended'],
        ['inactive', LifecycleStatusEnum.INACTIVE, past, null, 'paused'],
        ['draft', LifecycleStatusEnum.DRAFT, past, null, 'draft']
    ] as const)('should derive %s', (_label, lifecycleState, validFrom, validUntil, expected) => {
        // Act
        const status = derivePromotionStatus({ lifecycleState, validFrom, validUntil, now: NOW });

        // Assert
        expect(status).toBe(expected);
    });

    it('should still count a promotion as active at the exact instant it ends', () => {
        const status = derivePromotionStatus({
            lifecycleState: LifecycleStatusEnum.ACTIVE,
            validFrom: past,
            validUntil: NOW,
            now: NOW
        });
        expect(status).toBe('active');
    });

    it('should count a promotion as active at the exact instant it starts', () => {
        const status = derivePromotionStatus({
            lifecycleState: LifecycleStatusEnum.ACTIVE,
            validFrom: NOW,
            validUntil: undefined,
            now: NOW
        });
        expect(status).toBe('active');
    });
});
