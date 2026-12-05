/**
 * Constants of the outbound integrations relay (HOS-2780 spec 7.1, 7.2, 7.5).
 *
 * Code constants, not env vars: they shape correctness (the lock) or are bounded
 * by the contract (the batch), and nobody needs to tune them per environment.
 */

/**
 * The advisory lock key every writer of `integration_event` takes with
 * `pg_advisory_xact_lock(hashtextextended(key, 0))` (D-1). Held until commit, it
 * makes `seq` grow in commit order: the relay's translate step and the backfill
 * never interleave their inserts.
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
