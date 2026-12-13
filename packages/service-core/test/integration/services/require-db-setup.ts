/**
 * Second setupFile of the service-core integration suite (after
 * `@repo/test-db/vitest-worker-setup`, which clones this worker's database).
 *
 * Fails loud, never skips silently, when the integration DB variable is absent
 * (HOS-2804).
 *
 * It replaces `sweep-serial-setup.ts` (HOS-2799 F5 T-5.6). That file took
 * Postgres advisory locks so that files driving a GLOBAL batch (reconciliation
 * sweep, S38 due changes, A3/A4 add-on passes, proposed-refund list, manual
 * installments) never ran alongside files seeding rows those batches read, when
 * every worker shared ONE database. Each worker now owns its database, and a
 * worker runs one file at a time, so no two files ever touch the same database
 * concurrently. The locks protected database rows only (no port, file, Redis
 * key or other cross-process resource), and advisory locks are per database
 * anyway, so they coordinated nothing and were removed.
 */
import { requireServiceTestDb } from './helpers.js';

requireServiceTestDb();
