/**
 * @file setup-msw.ts
 * @description Opt-in MSW for admin tests (HOS-2809 T-8.4).
 *
 * The shared MSW server used to start in `test/setup.tsx`, for every test file,
 * although only about fifteen files intercept requests with it. A test file that
 * needs MSW now calls `setupMsw()` once at module level; every other file no longer
 * builds the server or loads its handlers.
 *
 * Unhandled requests are an ERROR, not a warning: a request that no handler
 * answers fails the test instead of leaking to the network and logging a line
 * nobody reads.
 *
 * @example
 * ```ts
 * import { HttpResponse, http } from 'msw';
 * import { setupMsw } from '../helpers/setup-msw';
 *
 * const { server } = setupMsw();
 *
 * it('loads the list', async () => {
 *     server.use(http.get('*\/api/v1/admin/tags', () => HttpResponse.json({ data: [] })));
 *     // ...
 * });
 * ```
 */

import { afterAll, afterEach, beforeAll } from 'vitest';
import { server } from '../mocks/server';

/**
 * Result of {@link setupMsw}.
 */
export interface SetupMswResult {
    /** The shared MSW server, listening for the duration of the calling file. */
    readonly server: typeof server;
}

/**
 * Starts the shared MSW server for the calling test file.
 *
 * Registers file-level hooks: `listen` before all tests (unhandled requests
 * error), `resetHandlers` after each test, `close` after all tests. Call it
 * once, at module level, never inside a `describe` or a test.
 *
 * @returns The shared server, so tests can add per-test handlers with `server.use`.
 */
export function setupMsw(): SetupMswResult {
    beforeAll(() => {
        server.listen({ onUnhandledRequest: 'error' });
    });
    afterEach(() => {
        server.resetHandlers();
    });
    afterAll(() => {
        server.close();
    });
    return { server };
}
