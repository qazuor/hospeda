/**
 * `@repo/test-db/vitest-worker-setup`: the FIRST setupFile of every integration
 * config (HOS-2799 F5, T-5.2).
 *
 * Runs in each vitest worker before any other setup file or test module: clones
 * (or reuses) this worker's database from the template the globalSetup ensured,
 * and points `HOSPEDA_DATABASE_URL`, `HOSPEDA_TEST_DATABASE_URL` (and, for the
 * api suite, `HOSPEDA_TEST_REDIS_URL`) at it. A failure throws, so no test ever
 * runs against an inherited URL.
 *
 * Side-effect module: importing it is the whole API.
 */
import { setupWorkerDb } from './worker-setup';

const { exports } = await setupWorkerDb({ env: process.env });
Object.assign(process.env, exports);
