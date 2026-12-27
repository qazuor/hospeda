/**
 * @file accommodation.calendar-cascade.ts
 * @description The delete-time half of HOS-663: soft-deleting an accommodation
 * must also shut down its external calendar connections, and hand the host's
 * credentials back to the provider.
 *
 * ## What was broken
 *
 * `accommodation_calendar_sync` holds one row per external calendar connection,
 * carrying the AES-encrypted `access_token` / `refresh_token` of the host's
 * calendar. The sync crons iterate ACTIVE connections, and a soft-delete wrote
 * `deleted_at` on the accommodation and nothing else — so every six hours the
 * platform kept pulling a stranger's agenda for a listing nobody can see.
 * Measured in production: 311 of 324 occupancy rows belonged to deleted
 * listings, both connections still `is_active = true`, `last_sync_status = OK`.
 *
 * Wasted work and noisy data are the small costs. The one that matters is that
 * the credential stayed live: somebody who deletes their listing reasonably
 * expects that to end the platform's access to their calendar.
 *
 * ## Deactivate, not delete
 *
 * The row is deactivated (`is_active = false`) and kept. That is not a
 * compromise, it is the convention this repo already applies to the two
 * neighbouring cases: the host-initiated disconnect route soft-disconnects and
 * keeps the row for audit, and the sibling cascade on this very hook CLOSES an
 * accommodation's conversations rather than deleting them. An accommodation
 * soft-delete is reversible; a cascade that hard-deletes the dependent rows is
 * not, so a restore would silently come back with less than it had.
 *
 * ## The hard-delete path runs this BEFORE the delete, not after
 *
 * `accommodation_calendar_sync.accommodation_id` declares
 * `onDelete: 'cascade'`, so a physical delete takes the connection rows with
 * it, and it is tempting to conclude hard deletes need none of this. They need
 * it MORE, and earlier. The FK removes OUR copy of the token and does nothing
 * whatsoever to the grant, and once the ciphertext is gone there is no token
 * left for anybody to revoke with — not this code, not a later manual cleanup,
 * not ever. Erasure is the one operation that makes a grant permanently
 * unclosable, which would leave the hard path strictly worse off than the soft
 * one it is supposed to supersede. `_beforeHardDelete` therefore calls this
 * cascade while the row still exists.
 *
 * ## Revocation is a separate act from deactivation
 *
 * Deactivating stops US from using the token. It does not close the grant — the
 * credential remains valid at the provider until it is revoked there. So every
 * connection of the accommodation is handed to
 * {@link CalendarConnectionRevocationPort}, which lives in `apps/api` (it needs
 * the OAuth vault and the provider HTTP clients, neither of which belongs in
 * this package) and is registered at API startup.
 *
 * **Every connection, not every connection this call deactivated.** Those are
 * different sets, and the difference is a hole big enough to lose the point of
 * the issue through. `is_active = false` means "we stopped using it", never
 * "the provider closed it". Until HOS-1377 the host-initiated disconnect
 * revoked nothing, so every row disconnected before it shipped still holds a
 * live grant; and since HOS-1377 a disconnect whose revocation FAILED leaves
 * the same thing behind. A host who disconnects their Google calendar and
 * deletes the listing a week later would, if revocation followed the flipped
 * set, keep a live refresh token at Google indefinitely — and with no active
 * row left to make it visible, more quietly than the bug that was reported.
 * That is why the revocation loop reads `findAllByAccommodation`.
 *
 * A revocation that fails silently is worse than no revocation, because it
 * leaves everyone believing the access was closed. So a failure — including
 * "no port registered" and "this provider has no revocation endpoint" — always
 * lands somewhere durable and queryable. WHERE depends on the path, and the
 * difference is not stylistic:
 *
 * - **Soft delete** → on the row: `last_sync_status = ERROR` plus a
 *   `{@link REVOCATION_FAILURE_PREFIX}`-tagged `last_error_message`. The row
 *   outlives the delete, so it can carry the record, and the failure is
 *   retryable because the ciphertext is still there.
 * - **Hard delete** → in `app_log_entries`, under
 *   `{@link HARD_DELETE_REVOCATION_FAILURE_MARKER}`. Stamping the row would be
 *   pointless: `model.hardDelete` runs immediately after this cascade and the
 *   FK `onDelete: 'cascade'` destroys that exact row, so the write would be
 *   undone microseconds after it lands — no record at all, on the one path
 *   where the grant is PERMANENTLY unclosable because no token survives to
 *   retry with. `app_log_entries` is written by the API's logger DB sink for
 *   every WARN and ERROR, has no foreign key to the accommodation, and backs
 *   the admin log viewer. Still one SQL query, just a different table.
 *
 * Either way it is a query, not a grep through log retention.
 *
 * The cascade never throws: a dependent row must not be able to fail an
 * accommodation delete. The cron-side condition in
 * `findAllActiveByProvider` is what makes that safe — it is the second,
 * independent defence, enforced on the READ, and it also covers the rows that
 * were already wrong before this shipped.
 */

import { accommodationCalendarSyncModel, type DrizzleClient } from '@repo/db';
import type { OccupancySourceEnum } from '@repo/schemas';
import type { ServiceLogger } from '../../utils/service-logger';
import { askPortToRevoke } from './accommodation.calendar-revocation-call';

/**
 * Prefix stamped on `last_error_message` when a connection was deactivated but
 * its credential could NOT be revoked at the provider.
 *
 * Deliberately a stable, greppable literal: it is the WHERE clause of the
 * operational question this cascade must keep answerable — "which hosts still
 * have a live grant pointing at us?".
 */
export const REVOCATION_FAILURE_PREFIX = 'HOS-663 REVOCATION_FAILED';

/**
 * Marker for a revocation failure on the HARD-delete path, where the row about
 * to carry the stamp is microseconds from being destroyed by the FK cascade.
 *
 * It is a SEPARATE marker, not a variant of {@link REVOCATION_FAILURE_PREFIX},
 * because it is a strictly worse category and deserves its own WHERE clause. On
 * the soft path a failed revocation can be retried: the row survives, the
 * ciphertext survives, somebody can close the grant tomorrow. On the hard path
 * the token is gone with the row, so the grant is **permanently unclosable by
 * anybody**. Collapsing the two into one marker would bury the unrecoverable
 * cases among the recoverable ones.
 *
 * Its durable home is `app_log_entries`, not the connection row — see
 * {@link cascadeCalendarConnectionsOnAccommodationDelete}.
 */
export const HARD_DELETE_REVOCATION_FAILURE_MARKER = 'HOS-663 REVOCATION_FAILED_UNRECOVERABLE';

/**
 * Which delete the cascade is running for.
 *
 * Not cosmetic: it decides whether a failure stamp on the connection row is a
 * durable record or a write that the next statement destroys.
 */
export type CalendarCascadeMode = 'soft-delete' | 'hard-delete';

/** Outcome of asking the provider to revoke one connection's credential. */
export type CalendarConnectionRevocationResult =
    | {
          /** The provider confirmed the credential is no longer valid. */
          readonly revoked: true;
      }
    | {
          /** The provider was NOT asked to revoke: the grant may still be live there. */
          readonly revoked: false;
          /**
           * Our copy of the credential was deleted on purpose, its connection row included,
           * because revoking would (or could) cut another connection of the same account
           * (HOS-4082). It is a clean close, not a failure: there is nothing left to retry.
           */
          readonly closedLocally: true;
          /** Why the provider was not asked. Must not contain the credential. */
          readonly reason: string;
      }
    | {
          /** The credential may still be valid at the provider. */
          readonly revoked: false;
          readonly closedLocally?: false;
          /**
           * Why, in a few words, suitable for persisting on the row. Must not
           * contain the credential itself.
           */
          readonly reason: string;
      };

/**
 * The capability `apps/api` supplies so this package can close a grant without
 * importing the OAuth vault or any provider HTTP client.
 */
export interface CalendarConnectionRevocationPort {
    /**
     * Asks the provider to invalidate the stored credential of ONE connection.
     *
     * The connection is named by its id: the units of a listing may each hold their own
     * grant with the same provider, so the listing and the provider do not say which one
     * to close (HOS-4084). A connection the implementation cannot find is NOT revoked.
     *
     * Implementations MUST NOT throw for an operational failure — they return
     * `{ revoked: false, reason }` so the caller can record it. A throw is
     * treated as a failure all the same.
     *
     * The stored credential is deleted ONLY when the answer is `closedLocally: true`. After a
     * failure it has to stay, because a retry needs it.
     */
    revoke(input: {
        /** The connection row whose credential to revoke. */
        readonly connectionId: string;
        readonly provider: OccupancySourceEnum;
        /**
         * Every connection the same operation closes. They do not count as users of the
         * provider account, so the last ones to use it do revoke it (HOS-4082).
         */
        readonly closingConnectionIds?: readonly string[];
        /** The caller's transaction. Our own reads and writes must run on it, or they miss
         * its uncommitted deactivations and wait for the rows it holds. */
        readonly tx?: DrizzleClient;
    }): Promise<CalendarConnectionRevocationResult>;
}

let _revocationPort: CalendarConnectionRevocationPort | undefined;

/**
 * Registers the provider-side revocation adapter. Called once at API startup.
 *
 * @param port - The adapter, or `undefined` to clear it (tests).
 */
export function setCalendarConnectionRevocationPort(
    port: CalendarConnectionRevocationPort | undefined
): void {
    _revocationPort = port;
}

/**
 * Returns the registered revocation adapter, or `undefined` when none was
 * registered (e.g. a worker process that never initialised the API layer).
 *
 * @returns The adapter or `undefined`.
 */
export function getCalendarConnectionRevocationPort():
    | CalendarConnectionRevocationPort
    | undefined {
    return _revocationPort;
}

/** Input for {@link cascadeCalendarConnectionsOnAccommodationDelete}. */
export interface CascadeCalendarConnectionsInput {
    /** The accommodation that was just soft-deleted. */
    readonly accommodationId: string;
    /** Transaction to participate in, when the caller opened one. */
    readonly tx?: DrizzleClient;
    /** Service logger, so failures land in the same stream as the delete. */
    readonly logger: ServiceLogger;
    /**
     * Which delete this cascade serves. Defaults to `'soft-delete'`.
     *
     * On `'hard-delete'` the connection rows are about to be destroyed by the
     * FK cascade, so a failure is recorded in the log stream instead of on a
     * row that will not exist a microsecond later — see
     * {@link HARD_DELETE_REVOCATION_FAILURE_MARKER}.
     */
    readonly mode?: CalendarCascadeMode;
}

/** What {@link cascadeCalendarConnectionsOnAccommodationDelete} did. */
export interface CascadeCalendarConnectionsResult {
    /** How many connections this call flipped from active to inactive. */
    readonly deactivated: number;
    /**
     * How many grants the provider confirmed as closed. Counted over EVERY
     * connection of the accommodation, not only the ones {@link deactivated}
     * counts — an already-inactive row still holds an unrevoked credential.
     */
    readonly revoked: number;
    /**
     * How many were closed on our side only, their rows deleted, because another connection
     * uses (or may use) the same provider account (HOS-4082).
     */
    readonly closedLocally: number;
    /**
     * How many could NOT be revoked. Every one of them is recorded on its row
     * with {@link REVOCATION_FAILURE_PREFIX}.
     */
    readonly revocationFailures: number;
}

/**
 * Shuts down every active calendar connection of a just-soft-deleted
 * accommodation, and asks each provider to revoke the credential.
 *
 * Never throws: an accommodation delete must not fail over a dependent row.
 * Every failure is both logged and persisted on the connection row.
 *
 * @param input - Accommodation id, optional transaction, and the logger — see {@link CascadeCalendarConnectionsInput}.
 * @returns Counts of what was deactivated and revoked — see {@link CascadeCalendarConnectionsResult}.
 *
 * @example
 * ```ts
 * await cascadeCalendarConnectionsOnAccommodationDelete({
 *     accommodationId,
 *     tx: ctx.tx,
 *     logger: this.logger
 * });
 * ```
 */
export async function cascadeCalendarConnectionsOnAccommodationDelete(
    input: CascadeCalendarConnectionsInput
): Promise<CascadeCalendarConnectionsResult> {
    const { accommodationId, tx, logger, mode = 'soft-delete' } = input;
    const empty: CascadeCalendarConnectionsResult = {
        deactivated: 0,
        revoked: 0,
        closedLocally: 0,
        revocationFailures: 0
    };

    // ---- 1. The write. Joins the caller's transaction when there is one. ----
    let deactivated = 0;
    try {
        const flipped = await accommodationCalendarSyncModel.deactivateAllByAccommodation(
            { accommodationId },
            tx
        );
        deactivated = flipped.length;
    } catch (error) {
        logger.error(
            { error, accommodationId },
            '[calendar-cascade] Failed to deactivate calendar connections for a soft-deleted accommodation; the cron-side deleted_at filter remains the active defence'
        );
        // Deliberately falls through rather than returning: the deactivation
        // failing is exactly when the grants most need closing.
    }

    // ---- 2. The set to revoke is WIDER than the set just deactivated. ----
    //
    // `deactivateAllByAccommodation` returns only the rows it flipped, and an
    // already-inactive row is NOT an already-revoked one: rows disconnected
    // before HOS-1377 were never revoked, and a disconnect whose revocation
    // failed is inactive with a live grant. Revoking only the
    // flipped set means a host who disconnects first and deletes a week later
    // keeps a live refresh token at Google forever — with no active row to make
    // it visible, which is worse than the bug this cascade was written for.
    let connections: Awaited<
        ReturnType<typeof accommodationCalendarSyncModel.findAllByAccommodation>
    >;
    try {
        connections = await accommodationCalendarSyncModel.findAllByAccommodation(
            { accommodationId },
            tx
        );
    } catch (error) {
        logger.error(
            { error, accommodationId },
            '[calendar-cascade] Could not read the connection rows to revoke; their grants may still be live at the provider'
        );
        return { ...empty, deactivated };
    }

    if (connections.length === 0) {
        return { ...empty, deactivated };
    }

    // ---- 3. Revocation, in parallel. ----
    //
    // The caller's `tx` IS forwarded, for our own reads and writes only
    // (HOS-4082). Skipping it does not shorten the transaction, because this
    // function is awaited inside it either way, and it breaks two things:
    // another client still sees the connections deactivated in step 1 as active,
    // so none of them would be the last one of its account; and a write to one
    // of those rows from another client waits for the lock this transaction
    // holds, which it only releases after this function returns.
    //
    // A rollback undoes a local close and a failure stamp together with the
    // deactivation, which is right: the connection is in use again. The ERROR
    // log of a failed revocation does not depend on the transaction.
    //
    // Parallel rather than serial: each revocation is independently bounded by
    // its own timeout, so N connections cost one timeout, not N. This is on the
    // synchronous path of the user's DELETE.
    const port = getCalendarConnectionRevocationPort();
    const closingConnectionIds = connections.flatMap((connection) =>
        connection?.id ? [connection.id] : []
    );

    const outcomes = await Promise.all(
        connections.map(async (connection) => {
            // The row is destructured defensively rather than in the parameter
            // list. `Promise.all` made this callback load-bearing in a way the
            // old serial loop was not: one row arriving null (or shaped wrong)
            // would throw a TypeError that no `try` here catches, out through
            // `_beforeHardDelete`, which `base.crud.write.ts` does NOT wrap —
            // turning a dependent row into a failed delete and a 500.
            const provider = connection?.provider;
            if (provider === undefined) {
                return {
                    provider: undefined,
                    connectionId: undefined,
                    stillActive: false,
                    outcome: {
                        revoked: false as const,
                        closedLocally: false as const,
                        reason: 'connection row had no provider'
                    }
                };
            }
            const outcome = await askPortToRevoke({
                port,
                connectionId: connection.id,
                provider,
                closingConnectionIds,
                tx
            });
            return {
                provider,
                connectionId: connection.id,
                outcome,
                stillActive: connection.isActive === true
            };
        })
    );

    let revoked = 0;
    let closedLocally = 0;
    let revocationFailures = 0;

    for (const { provider, connectionId, outcome, stillActive } of outcomes) {
        if (outcome.revoked) {
            revoked += 1;
            logger.info(
                { connectionId, accommodationId, provider, mode },
                '[calendar-cascade] Revoked calendar credential for a deleted accommodation'
            );
            continue;
        }

        if (outcome.closedLocally) {
            closedLocally += 1;
            logger.info(
                { connectionId, accommodationId, provider, mode, reason: outcome.reason },
                '[calendar-cascade] Calendar credential of a deleted accommodation closed locally; the provider was not asked to revoke it'
            );
            continue;
        }

        revocationFailures += 1;

        if (provider === undefined || connectionId === undefined) {
            logger.error(
                { accommodationId, reason: outcome.reason },
                `[calendar-cascade] ${REVOCATION_FAILURE_PREFIX}: a connection row could not be read well enough to revoke`
            );
            continue;
        }

        // The HARD path cannot use the row. `model.hardDelete` runs immediately
        // after this cascade and the FK `onDelete: 'cascade'` destroys the very
        // row the stamp would live on — a write undone microseconds later,
        // which is the same as no record at all, on the one path where the
        // grant is PERMANENTLY unclosable because no token survives to retry
        // with.
        //
        // So the durable home there is `app_log_entries`: the API registers a
        // logger sink that persists every WARN and ERROR into that table, it
        // has no foreign key to the accommodation, and the admin log viewer
        // reads it. The claim "one SQL query, not a grep through log retention"
        // still holds — the query just names a different table, and
        // `HARD_DELETE_REVOCATION_FAILURE_MARKER` is its WHERE clause.
        if (mode === 'hard-delete') {
            logger.error(
                { connectionId, accommodationId, provider, reason: outcome.reason, mode },
                `[calendar-cascade] ${HARD_DELETE_REVOCATION_FAILURE_MARKER}: the accommodation is being erased, so the stored credential is about to be destroyed and this grant can never be revoked by anyone`
            );
            continue;
        }

        logger.error(
            { connectionId, accommodationId, provider, reason: outcome.reason, mode },
            `[calendar-cascade] ${REVOCATION_FAILURE_PREFIX}: the connection is deactivated but its credential may still be valid at the provider`
        );

        // Only stamp a row the host can no longer see. `last_error_message` is
        // rendered to the OWNER by `CalendarProviderRow.client.tsx` whenever
        // `isConnected && lastSyncStatus === 'ERROR'`, and `isConnected` IS
        // `row.isActive`. In the normal path the row was just deactivated, so
        // the whole block is out of the render. But if the deactivation write
        // failed and the read still worked, the row is live — and stamping it
        // would show a host an internal issue code and an English sentence in a
        // Spanish-first product. The failure still reaches `app_log_entries`
        // through the ERROR above, and the cron-side `deleted_at` filter still
        // stops the sync.
        if (stillActive) {
            logger.error(
                { connectionId, accommodationId, provider },
                '[calendar-cascade] Not stamping the connection row: it is still active, and its error message is rendered to the owner'
            );
            continue;
        }

        // Persist it. A failure that lives only in a log line is a failure
        // nobody will find when they need the list of still-live grants.
        try {
            const stamped = await accommodationCalendarSyncModel.markRevocationFailed(
                {
                    connectionId,
                    errorMessage: `${REVOCATION_FAILURE_PREFIX}: ${outcome.reason}`
                },
                tx
            );
            if (stamped === null) {
                // The row vanished between the read and the stamp. Say so,
                // rather than letting a silent no-op stand in for a record.
                logger.error(
                    { connectionId, accommodationId, provider },
                    `[calendar-cascade] ${REVOCATION_FAILURE_PREFIX}: the connection row disappeared before the failure could be stamped on it`
                );
            }
        } catch (error) {
            logger.error(
                { error, connectionId, accommodationId, provider },
                '[calendar-cascade] Could not record the revocation failure on the connection row'
            );
        }
    }

    return { deactivated, revoked, closedLocally, revocationFailures };
}
