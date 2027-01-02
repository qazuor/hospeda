/**
 * What happened with each unit group of a complex or hotel in the last days (HOS-55, US-13).
 *
 * The plan (`view_unit_stats`) is checked by the route. Nothing of a guest is read: only counts.
 *
 * @module services/accommodation-unit/unit-stats.service
 */
import {
    findUnitGroupNights,
    findUnitInquiryStats,
    findUnitInteractionStats,
    withTransaction
} from '@repo/db';
import { type OwnerUnitStats, UNIT_STATS_WINDOW_DAYS } from '@repo/schemas';
import { getLocalDayWindow } from '@repo/utils';
import { z } from 'zod';
import { BaseService } from '../../base/base.service';
import type { Actor, ServiceConfig, ServiceOutput } from '../../types';
import { readUnitListing } from './accommodation-unit-read.service';

/** The nights of a group, or of several added up. */
interface Nights {
    readonly occupiedNights: number;
    readonly possibleNights: number;
}

/** Occupied over possible nights with one decimal, or `null` without possible nights. */
function toOccupancyPct({ occupiedNights, possibleNights }: Nights): number | null {
    if (possibleNights === 0) return null;
    return Math.round((occupiedNights / possibleNights) * 1000) / 10;
}

/** The owner's read of the statistics by group. */
export class UnitStatsService extends BaseService {
    private readonly now: () => Date;

    /**
     * @param config - The service configuration
     * @param deps.now - The clock; tests replace it
     */
    constructor(config: ServiceConfig, deps: { readonly now?: () => Date } = {}) {
        super(config, 'accommodationUnit');
        this.now = deps.now ?? (() => new Date());
    }

    /**
     * Counts openings, inquiries, WhatsApp clicks and occupied nights by group, over the same
     * Argentina days as the other statistics, today included. Four queries, whatever the size.
     *
     * @param input.actor - Who asks
     * @param input.accommodationId - The complex or hotel
     * @param input.days - How many days; 30 is the only period for now
     * @returns The statistics; `NOT_FOUND` when the listing is missing, deleted or of somebody
     *   else, and `FAMILY_HAS_NO_UNITS` when it is a common listing
     */
    get(input: {
        readonly actor: Actor;
        readonly accommodationId: string;
        readonly days: typeof UNIT_STATS_WINDOW_DAYS;
    }): Promise<ServiceOutput<OwnerUnitStats>> {
        return this.runWithLoggingAndValidation({
            methodName: 'get',
            input,
            schema: z.object({
                accommodationId: z.uuid(),
                days: z.literal(UNIT_STATS_WINDOW_DAYS)
            }),
            execute: ({ accommodationId, days }, actor) =>
                withTransaction(async (tx) => {
                    const { unitNoun } = await readUnitListing({ accommodationId, actor, tx });
                    const { windowStart, dates } = getLocalDayWindow({
                        now: this.now(),
                        windowDays: days
                    });
                    const from = dates[0] ?? '';
                    const to = dates[dates.length - 1] ?? '';
                    const since = { tx, accommodationId, windowStart };
                    const interactions = await findUnitInteractionStats(since);
                    const inquiries = await findUnitInquiryStats(since);
                    const nights = await findUnitGroupNights({ tx, accommodationId, from, to });

                    // Deleted groups included: their nights happened.
                    const allNights = nights.reduce<Nights>(
                        (sum, group) => ({
                            occupiedNights: sum.occupiedNights + group.occupiedNights,
                            possibleNights: sum.possibleNights + group.possibleNights
                        }),
                        { occupiedNights: 0, possibleNights: 0 }
                    );
                    return {
                        from,
                        to,
                        unitNoun,
                        totals: {
                            inquiries: inquiries.total,
                            whatsappClicks: interactions.whatsappClicks,
                            occupancyPct: toOccupancyPct(allNights)
                        },
                        generalInquiries: inquiries.general,
                        groups: nights
                            .filter(({ isDeleted }) => !isDeleted)
                            .map(({ groupId, name, occupiedNights, possibleNights }) => ({
                                groupId,
                                name,
                                opened: interactions.byGroup.get(groupId)?.opened ?? 0,
                                inquiries: inquiries.byGroup.get(groupId) ?? 0,
                                whatsappClicks:
                                    interactions.byGroup.get(groupId)?.whatsappClicks ?? 0,
                                occupiedNights,
                                possibleNights,
                                occupancyPct: toOccupancyPct({ occupiedNights, possibleNights })
                            }))
                    };
                })
        });
    }
}
