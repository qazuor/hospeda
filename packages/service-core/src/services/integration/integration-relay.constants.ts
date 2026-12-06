/**
 * Constants of the outbound integrations relay (HOS-2780 spec 7.1, 7.2, 7.5).
 *
 * Code constants, not env vars: they shape correctness (the lock) or are bounded
 * by the contract (the batch), and nobody needs to tune them per environment.
 */

/**
 * The advisory lock key every writer of `integration_event` takes, keyed with
 * `hashtextextended(key, 0)` (D-1): the relay with `pg_try_advisory_xact_lock` (a
 * run that does not get it is skipped), the backfill with `pg_advisory_xact_lock`.
 * Held until commit, it serialises the writers, so `seq` is assigned by one writer
 * at a time and never goes back below a committed, served value. Within a run,
 * `seq` follows the facts' `(txid, id)` order (transaction start order, NOT commit
 * order); the snapshot-xmin filter guarantees only that no fact becomes readable
 * later with a txid below one already translated.
 */
export const INTEGRATION_RELAY_LOCK_KEY = 'hospeda:integration-relay';

/** Facts read and translated per relay run (spec 7.6: "Translate batches are 1000 facts per run"). */
export const INTEGRATION_TRANSLATE_BATCH_SIZE = 1000;

/** Rows per multi-row INSERT into `integration_event`. */
export const INTEGRATION_EVENT_INSERT_CHUNK_SIZE = 500;

/**
 * Age of the oldest untranslated fact past which the relay warns (spec 7.2). A
 * long transaction anywhere in the cluster holds the snapshot xmin back and delays
 * (never loses) events.
 */
export const INTEGRATION_RELAY_LAG_WARNING_MS = 10 * 60 * 1000;

/** Events a fan-out run considers per client at most (it resumes from its cursor next run). */
export const INTEGRATION_FAN_OUT_WINDOW_SIZE = 1000;

/** Deliveries claimed per delivery run (spec 7.6). */
export const INTEGRATION_DELIVERY_BATCH_SIZE = 100;

/** Deliveries sent at the same time within a run. */
export const INTEGRATION_DELIVERY_CONCURRENCY = 10;

/** Timeout of one webhook POST (contract v1: "Timeout 10 s"). */
export const INTEGRATION_DELIVERY_TIMEOUT_MS = 10_000;

/**
 * Lease of a claimed delivery. Longer than a run (the cron's 55 s timeout) so a slow
 * run never has its rows taken by the next one, short enough that a crashed run's
 * rows come back within a few minutes.
 */
export const INTEGRATION_DELIVERY_LEASE_MS = 2 * 60 * 1000;

/**
 * Wait after the n-th failed attempt (index n-1) before the next one (contract v1:
 * 1 min, 5 min, 30 min, 2 h, 6 h, then every 12 h).
 */
export const INTEGRATION_DELIVERY_BACKOFF_MS: readonly number[] = [
    60 * 1000,
    5 * 60 * 1000,
    30 * 60 * 1000,
    2 * 60 * 60 * 1000,
    6 * 60 * 60 * 1000
];

/** Wait between attempts once {@link INTEGRATION_DELIVERY_BACKOFF_MS} is exhausted. */
export const INTEGRATION_DELIVERY_BACKOFF_TAIL_MS = 12 * 60 * 60 * 1000;

/**
 * Retry window measured from the first attempt (contract v1: 7 days). A delivery
 * whose next attempt would fall after it becomes `dead`.
 */
export const INTEGRATION_DELIVERY_MAX_WINDOW_MS = 7 * 24 * 60 * 60 * 1000;

/**
 * How long the rows of a client whose signing secret cannot be decrypted wait before
 * they are claimed again. They are deferred, not attempted: no attempt is burnt, and
 * they stop heading every claim (which would starve the other clients).
 */
export const INTEGRATION_DELIVERY_UNSIGNABLE_DEFER_MS = 15 * 60 * 1000;
