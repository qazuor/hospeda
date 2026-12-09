/**
 * @file entityView.range.ts
 * @description Types and helpers of the free-range views read
 * (`EntityViewService.getStatsForOwnListingsInRange`, HOS-2371): the input
 * schema, and the retention arithmetic in Argentina calendar days.
 *
 * Kept apart from `entityView.service.ts` so that file does not grow further.
 */

import { EntityTypeEnum } from '@repo/schemas';
import { getLocalDayWindow } from '@repo/utils';
import { z } from 'zod';
import type { Actor } from '../../types/index.js';

/** A local calendar date, `YYYY-MM-DD`. */
const LocalDateSchema = z.string().regex(/^\d{4}-\d{2}-\d{2}$/, {
    message: 'zodError.entityView.range.date.invalid'
});

/** Listing verticals the range read serves. */
const RANGE_ENTITY_TYPES = [
    EntityTypeEnum.ACCOMMODATION,
    EntityTypeEnum.VENUE,
    EntityTypeEnum.EXPERIENCE
] as const;

/**
 * Input schema of `getStatsForOwnListingsInRange`. Only the vertical and the
 * days are accepted: `actor.id` resolves the owned listings (anti-peeking).
 */
export const GetStatsForOwnListingsInRangeSchema = z.object({
    entityType: z.enum(RANGE_ENTITY_TYPES, {
        message: 'zodError.entityView.listingStats.entityType.invalid'
    }),
    from: LocalDateSchema,
    to: LocalDateSchema,
    now: z.date().optional()
});

/** Input of `EntityViewService.getStatsForOwnListingsInRange`. */
export interface GetStatsForOwnListingsInRangeInput {
    /** Authenticated actor performing the request. */
    readonly actor: Actor;
    /** Listing vertical to aggregate. */
    readonly entityType: (typeof RANGE_ENTITY_TYPES)[number];
    /** First local day counted (Argentina calendar day, `YYYY-MM-DD`), inclusive. */
    readonly from: string;
    /** Last local day counted (`YYYY-MM-DD`), inclusive. */
    readonly to: string;
    /** The instant "now" the retention is measured from. Defaults to the system clock. */
    readonly now?: Date;
}

/**
 * The oldest local day whose views still exist: `entity_views` rows are purged
 * after `retentionDays` days, so the oldest complete day is
 * `today - (retentionDays - 1)`.
 *
 * @param args - Retention in days and the instant "now"
 * @returns The oldest day with data, `YYYY-MM-DD` (Argentina calendar day)
 */
export function getOldestRetainedViewDate({
    retentionDays,
    now
}: {
    readonly retentionDays: number;
    readonly now: Date;
}): string {
    // biome-ignore lint/style/noNonNullAssertion: retentionDays >= 1 yields at least one date.
    return getLocalDayWindow({ now, windowDays: retentionDays }).dates[0]!;
}
