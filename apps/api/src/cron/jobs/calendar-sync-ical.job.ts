/**
 * iCal Calendar Sync Cron Job (HOS-162 Phase 3 — Layer E).
 *
 * Every 6 hours, iterates every ACTIVE iCal connection across all three iCal
 * providers (`AIRBNB`, `BOOKING`, `OTHER`) and runs the declarative occupancy
 * reconcile (`syncAccommodationIcalCalendar`) for each. The same primitive
 * backs the owner's on-demand "sync now" route.
 *
 * ## Deleted accommodations are not iterated (HOS-663)
 *
 * Same as the Google sweep: "active" means active AND belonging to a live
 * listing, enforced once inside `findAllActiveByProvider` rather than in each
 * job. See `calendar-sync-google.job.ts` for why that read-side condition
 * exists alongside the delete-time cascade.
 *
 * ## Why no advisory lock
 *
 * Mirrors `calendar-sync-google.job.ts`: this job interleaves external HTTP
 * feed fetches with per-accommodation DB writes, which must never happen inside
 * an open transaction (the "no HTTP in a transaction" rule). Overlap protection
 * comes from the sync's DECLARATIVE nature — each run atomically replaces every
 * FUTURE occupancy row for that `(accommodation, provider)` via
 * `replaceFutureSyncOccupancy`, and an iCal feed is a full snapshot by nature,
 * so re-running always converges to the same end-state (wasteful, never
 * corrupting). The scheduler never overlaps two runs of a job (`noOverlap`), but
 * a manual run or the owner's "sync now" can: of two syncs of one connection,
 * the one that began first writes nothing once the other one ended (HOS-4102).
 *
 * ## Time (HOS-4102)
 *
 * The three providers go in ONE list, the most overdue first, and run several at
 * once under a budget. See `calendar-sync-runner.ts`.
 *
 * ## Failure isolation
 *
 * `syncAccommodationIcalCalendar` never throws for operational failures — it
 * records ERROR sync-state, notifies the host, and returns a discriminated
 * result. The runner ALSO catches an unexpected throw of one connection, so it
 * can never abort the whole sweep.
 *
 * @module cron/jobs/calendar-sync-ical
 */

import { accommodationCalendarSyncModel } from '@repo/db';
import { OccupancySourceEnum } from '@repo/schemas';
import {
    runCalendarSyncs,
    sortMostOverdueFirst
} from '../../services/calendar-sync/calendar-sync-runner.js';
import { syncAccommodationIcalCalendar } from '../../services/ical-calendar/ical-calendar-sync.service.js';
import type { IcalProvider } from '../../services/ical-calendar/ical-credential.repository.js';
import type { CronJobDefinition } from '../types.js';

/** The three providers whose connections are stored as iCal feeds. */
const ICAL_PROVIDERS: readonly IcalProvider[] = [
    OccupancySourceEnum.AIRBNB,
    OccupancySourceEnum.BOOKING,
    OccupancySourceEnum.OTHER
];

/**
 * iCal calendar sync cron job definition.
 *
 * Schedule: every 6 hours (`0 *\/6 * * *`).
 */
export const calendarSyncIcalJob: CronJobDefinition = {
    name: 'calendar-sync-ical',
    description: 'Sync occupancy from every active Airbnb/Booking/other iCal feed',
    schedule: '0 */6 * * *',
    enabled: true,
    timeoutMs: 300000, // 5 minutes

    handler: async (ctx) => {
        const { logger, startedAt, dryRun } = ctx;

        logger.info('Starting iCal calendar sync sweep', {
            dryRun,
            startedAt: startedAt.toISOString()
        });

        try {
            const perProvider = await Promise.all(
                ICAL_PROVIDERS.map(async (provider) => {
                    const active = await accommodationCalendarSyncModel.findAllActiveByProvider({
                        provider
                    });
                    return active.map((connection) => ({ ...connection, provider }));
                })
            );
            const connections = sortMostOverdueFirst({ connections: perProvider.flat() });
            const totalConnections = connections.length;

            if (dryRun) {
                const durationMs = Date.now() - startedAt.getTime();
                return {
                    success: true,
                    message: `Dry run - would sync ${totalConnections} iCal connection(s)`,
                    processed: totalConnections,
                    errors: 0,
                    durationMs,
                    details: { dryRun: true, connections: totalConnections }
                };
            }

            let inserted = 0;
            let removed = 0;
            const { ok, errors, skipped, deferred, failures } = await runCalendarSyncs({
                connections,
                startedAt,
                syncOne: async ({ connection: { accommodationId, unitId, provider }, signal }) => {
                    const result = await syncAccommodationIcalCalendar({
                        accommodationId,
                        unitId,
                        provider,
                        signal
                    });
                    if (result.status === 'ok') {
                        inserted += result.inserted;
                        removed += result.removed;
                    }
                    return result;
                }
            });

            const durationMs = Date.now() - startedAt.getTime();

            if (failures.length > 0) {
                logger.warn('iCal calendar sync had per-connection failures', {
                    failedCount: errors,
                    processed: ok,
                    failures
                });
            }

            logger.info('iCal calendar sync sweep completed', {
                connections: totalConnections,
                ok,
                errors,
                skipped,
                deferred,
                inserted,
                removed,
                durationMs
            });

            return {
                success: errors === 0,
                message: `Synced ${ok}/${totalConnections} iCal connection(s) (${errors} error(s), ${skipped} skipped, ${deferred} deferred)`,
                processed: ok,
                errors,
                durationMs,
                details: { ok, errors, skipped, deferred, inserted, removed, failures }
            };
        } catch (error) {
            const errorMessage = error instanceof Error ? error.message : String(error);
            const errorStack = error instanceof Error ? error.stack : undefined;

            logger.error('iCal calendar sync sweep failed', {
                error: errorMessage,
                stack: errorStack
            });

            const durationMs = Date.now() - startedAt.getTime();

            return {
                success: false,
                message: `Failed to run iCal calendar sync sweep: ${errorMessage}`,
                processed: 0,
                errors: 1,
                durationMs,
                details: { error: errorMessage, stack: errorStack }
            };
        }
    }
};
