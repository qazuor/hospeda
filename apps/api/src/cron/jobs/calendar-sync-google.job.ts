/**
 * Google Calendar Sync Cron Job (HOS-157 Phase 2 — Layer 4).
 *
 * Every 6 hours, iterates every ACTIVE Google Calendar connection and runs the
 * declarative occupancy reconcile (`syncAccommodationCalendar`) for each. The
 * same primitive backs the owner's on-demand "sync now" route.
 *
 * ## Deleted accommodations are not iterated (HOS-663)
 *
 * "Active" means active AND belonging to a live listing: the exclusion of
 * soft-deleted accommodations is enforced inside `findAllActiveByProvider`, not
 * here, so both calendar crons and every other caller inherit it from one
 * place. It is the read-side half of the fix — the delete-time cascade in
 * `AccommodationService._afterSoftDelete` is the write-side half, and this one
 * additionally covers rows that went wrong before either existed.
 *
 * ## Why no advisory lock
 *
 * Unlike the billing/weather crons, this job deliberately does NOT take a
 * `pg_try_advisory_xact_lock`. Those jobs either mutate money-adjacent state or
 * do all their writes inside one short transaction; this job interleaves
 * external Google HTTP calls with DB writes PER accommodation, which must never
 * happen inside an open transaction (the documented "no HTTP in a transaction"
 * rule — see `destination-weather-fetch.job.ts`). Overlap protection is instead
 * provided by the sync's DECLARATIVE nature: each run atomically replaces every
 * FUTURE `GOOGLE_CALENDAR` occupancy row via
 * `accommodationOccupancyModel.replaceFutureSyncOccupancy` (a single transaction
 * that deletes the current future set for that source and inserts the freshly
 * computed desired set), and Google refresh tokens are not single-use, so
 * re-running the sync always converges to the same end-state regardless of how
 * many times — or how close together — it runs (wasteful, never corrupting).
 * With a 6-hour cadence and in-process node-cron (which will not start a new
 * run while the previous promise is pending), an actual overlap is not
 * reachable in practice.
 *
 * ## Terminal failures are not cron errors
 *
 * A `terminal` result (revoked / invalid refresh token) is counted under
 * `needsReconnect`, not `errors`: it is recorded on the connection for the host
 * UI to prompt a reconnect and cannot be fixed by retrying. Once Google answers
 * that the grant itself is gone (`invalid_grant`), later runs count the connection
 * without calling Google, until the host reconnects (HOS-4082). Any other terminal
 * failure is still visited each run, because it may recover on its own.
 *
 * ## Failure isolation
 *
 * `syncAccommodationCalendar` never throws for operational failures — it
 * records ERROR sync-state and returns a discriminated result. Each iteration
 * is ALSO wrapped defensively so an unexpected throw on one accommodation can
 * never abort the whole sweep.
 *
 * @module cron/jobs/calendar-sync-google
 */

import { accommodationCalendarSyncModel } from '@repo/db';
import { OccupancySourceEnum } from '@repo/schemas';
import { syncAccommodationCalendar } from '../../services/google-calendar/google-calendar-sync.service.js';
import { isGrantRejected } from '../../services/google-calendar/google-token.errors.js';
import { hideQueryValues } from '../../utils/hide-query-values.js';
import type { CronJobDefinition } from '../types.js';

/**
 * Google Calendar sync cron job definition.
 *
 * Schedule: every 6 hours (`0 *\/6 * * *`).
 */
export const calendarSyncGoogleJob: CronJobDefinition = {
    name: 'calendar-sync-google',
    description: 'Sync occupancy from every active Google Calendar connection',
    schedule: '0 */6 * * *',
    enabled: true,
    timeoutMs: 300000, // 5 minutes

    handler: async (ctx) => {
        const { logger, startedAt, dryRun } = ctx;

        logger.info('Starting Google Calendar sync sweep', {
            dryRun,
            startedAt: startedAt.toISOString()
        });

        try {
            const connections = await accommodationCalendarSyncModel.findAllActiveByProvider({
                provider: OccupancySourceEnum.GOOGLE_CALENDAR
            });

            if (dryRun) {
                const durationMs = Date.now() - startedAt.getTime();
                return {
                    success: true,
                    message: `Dry run - would sync ${connections.length} Google Calendar connection(s)`,
                    processed: connections.length,
                    errors: 0,
                    durationMs,
                    details: { dryRun: true, connections: connections.length }
                };
            }

            let ok = 0;
            let errors = 0;
            let skipped = 0;
            let needsReconnect = 0;
            let datesUpserted = 0;
            let datesRemoved = 0;
            const failures: string[] = [];

            for (const connection of connections) {
                if (isGrantRejected(connection)) {
                    needsReconnect += 1;
                    continue;
                }
                try {
                    const result = await syncAccommodationCalendar({
                        accommodationId: connection.accommodationId,
                        unitId: connection.unitId
                    });

                    if (result.status === 'ok') {
                        ok += 1;
                        datesUpserted += result.datesUpserted;
                        datesRemoved += result.datesRemoved;
                    } else if (result.status === 'error' && result.kind === 'terminal') {
                        // The host revoked the grant (or the refresh token expired).
                        // Nothing ops can fix: the sync service already persisted
                        // ERROR + message on the connection, which the owner UI shows
                        // with a "Reconectar" button. Counting it as an error made the
                        // run a Sentry soft-failure every 6h until the host reconnects.
                        needsReconnect += 1;
                    } else if (result.status === 'error') {
                        errors += 1;
                        failures.push(
                            `${connection.accommodationId}: [${result.kind}] ${result.message}`
                        );
                    } else {
                        skipped += 1;
                    }
                } catch (perError) {
                    // Defensive: syncAccommodationCalendar is designed not to throw
                    // for operational failures, but a programmer error on one row
                    // must not abort the whole sweep.
                    errors += 1;
                    const message = hideQueryValues({ error: perError }).message;
                    failures.push(`${connection.accommodationId}: [threw] ${message}`);
                }
            }

            const durationMs = Date.now() - startedAt.getTime();

            if (failures.length > 0) {
                logger.warn('Google Calendar sync had per-accommodation failures', {
                    failedCount: errors,
                    processed: ok,
                    failures
                });
            }

            logger.info('Google Calendar sync sweep completed', {
                connections: connections.length,
                ok,
                errors,
                skipped,
                needsReconnect,
                datesUpserted,
                datesRemoved,
                durationMs
            });

            return {
                success: errors === 0,
                message: `Synced ${ok}/${connections.length} Google Calendar connection(s) (${errors} error(s), ${skipped} skipped, ${needsReconnect} awaiting host reconnect)`,
                processed: ok,
                errors,
                durationMs,
                details: {
                    ok,
                    errors,
                    skipped,
                    needsReconnect,
                    datesUpserted,
                    datesRemoved,
                    failures
                }
            };
        } catch (error) {
            const errorMessage = error instanceof Error ? error.message : String(error);
            const errorStack = error instanceof Error ? error.stack : undefined;

            logger.error('Google Calendar sync sweep failed', {
                error: errorMessage,
                stack: errorStack
            });

            const durationMs = Date.now() - startedAt.getTime();

            return {
                success: false,
                message: `Failed to run Google Calendar sync sweep: ${errorMessage}`,
                processed: 0,
                errors: 1,
                durationMs,
                details: { error: errorMessage, stack: errorStack }
            };
        }
    }
};
