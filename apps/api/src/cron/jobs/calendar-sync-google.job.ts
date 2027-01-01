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
 * The scheduler never overlaps two runs of a job (`noOverlap`), but a manual run
 * or the owner's "sync now" can: of two syncs of one connection, the one that
 * began first writes nothing once the other one ended (HOS-4102).
 *
 * ## Time (HOS-4102)
 *
 * The most overdue connection goes first, and several run at once under a
 * budget. See `calendar-sync-runner.ts`.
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
 * records ERROR sync-state and returns a discriminated result. The runner ALSO
 * catches an unexpected throw of one connection, so it can never abort the
 * whole sweep.
 *
 * @module cron/jobs/calendar-sync-google
 */

import { accommodationCalendarSyncModel } from '@repo/db';
import { OccupancySourceEnum } from '@repo/schemas';
import { runCalendarSyncs } from '../../services/calendar-sync/calendar-sync-runner.js';
import { syncAccommodationCalendar } from '../../services/google-calendar/google-calendar-sync.service.js';
import { isGrantRejected } from '../../services/google-calendar/google-token.errors.js';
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

            let datesUpserted = 0;
            let datesRemoved = 0;
            // Left out before the run: they ask nothing of Google, so they take no time from the
            // others nor can they be deferred.
            const toSync = connections.filter((connection) => !isGrantRejected(connection));
            const totals = await runCalendarSyncs({
                connections: toSync,
                startedAt,
                syncOne: async ({ connection: { accommodationId, unitId }, signal }) => {
                    const result = await syncAccommodationCalendar({
                        accommodationId,
                        unitId,
                        signal
                    });
                    if (result.status === 'ok') {
                        datesUpserted += result.datesUpserted;
                        datesRemoved += result.datesRemoved;
                    }
                    // The host revoked the grant (or the refresh token expired).
                    // Nothing ops can fix: the sync service already persisted
                    // ERROR + message on the connection, which the owner UI shows
                    // with a "Reconectar" button. Counting it as an error made the
                    // run a Sentry soft-failure every 6h until the host reconnects.
                    return result.status === 'error' && result.kind === 'terminal'
                        ? { status: 'needs-reconnect' }
                        : result;
                }
            });
            const { ok, errors, skipped, deferred, failures } = totals;
            const needsReconnect = totals.needsReconnect + connections.length - toSync.length;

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
                deferred,
                needsReconnect,
                datesUpserted,
                datesRemoved,
                durationMs
            });

            return {
                success: errors === 0,
                message: `Synced ${ok}/${connections.length} Google Calendar connection(s) (${errors} error(s), ${skipped} skipped, ${deferred} deferred, ${needsReconnect} awaiting host reconnect)`,
                processed: ok,
                errors,
                durationMs,
                details: {
                    ok,
                    errors,
                    skipped,
                    deferred,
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
