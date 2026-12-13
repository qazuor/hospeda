/**
 * Table-driven tests for the admin `GET /api/v1/admin/<entity>/options` lookups
 * (SPEC-169 §5.5 / T-017, T-018). HOS-2807 T-6.5 merged the six per-entity twins
 * (`accommodation`, `destination`, `event`, `event-location`, `event-organizer`
 * and `user` under `test/routes/<entity>/admin/options.test.ts`) into one table:
 * every row runs the union of the assertions any one of them made.
 *
 * Verifies the route MIDDLEWARE permission gate: the lookup endpoint declares NO
 * `requiredPermissions`, so the admin authorization middleware requires ONLY
 * admin-panel access (`ACCESS_PANEL_ADMIN` OR `ACCESS_API_ADMIN`). An EDITOR holding
 * only `ACCESS_PANEL_ADMIN` (no `_VIEW_ALL`, no `USER_READ_ALL`, no
 * `EVENT_ORGANIZER_VIEW`) must NOT be blocked. The guest 401 is asserted by
 * `test/routes/tier-gates.table.test.ts`.
 *
 * NOTE: the service is MOCKED in route tests (see test/setup.ts), so the real
 * `checkCanFindOptions` does not run here; this file's job is the route GATE and
 * routing. The PAYLOAD half of SPEC-169 AC-7 (`{ id, label, slug }`, plus
 * `type`/`destination` for accommodation, DRAFT included) is asserted against the
 * real service in `packages/service-core/test/services/<entity>/find-options.test.ts`.
 *
 * @module test/routes/admin-options.table
 */
import { beforeAll, describe, expect, it } from 'vitest';
import { initApp } from '../../src/app.js';
import type { AppOpenAPI } from '../../src/types.js';

/** One admin entity that exposes an `/options` lookup. */
interface OptionsRow {
    /** URL segment under `/api/v1/admin/`. */
    readonly segment: string;
    /** What a mis-routed `/options` would have been read as. */
    readonly idNoun: string;
}

const ROWS: readonly OptionsRow[] = [
    { segment: 'accommodations', idNoun: 'accommodation' },
    { segment: 'destinations', idNoun: 'destination' },
    { segment: 'events', idNoun: 'event' },
    { segment: 'event-locations', idNoun: 'location' },
    { segment: 'event-organizers', idNoun: 'organizer' },
    { segment: 'users', idNoun: 'user' }
];

const MOCK_USER_ID = '11111111-1111-4111-8111-111111111111';

/**
 * An editor with ONLY admin-panel access. `user-agent` is required by
 * `validationMiddleware`: without it every request is a 400
 * MISSING_REQUIRED_HEADER before authentication and never reaches the route.
 */
const EDITOR_PANEL_ONLY_HEADERS = {
    'user-agent': 'vitest',
    accept: 'application/json',
    'x-mock-actor-id': MOCK_USER_ID,
    'x-mock-actor-role': 'EDITOR',
    'x-mock-actor-permissions': JSON.stringify(['access.panelAdmin'])
} as const;

describe('GET /api/v1/admin/<entity>/options (SPEC-169 lookup gate)', () => {
    let app: AppOpenAPI;

    beforeAll(() => {
        app = initApp();
    });

    describe.each(ROWS)('/admin/$segment/options', ({ segment, idNoun }) => {
        const base = `/api/v1/admin/${segment}/options`;

        it('accepts an ACCESS_PANEL_ADMIN-only editor at the gate and answers 200', async () => {
            const res = await app.request(base, {
                method: 'GET',
                headers: EDITOR_PANEL_ONLY_HEADERS
            });
            expect(res.status).toBe(200);
        });

        it(`resolves /options before /{id} (answers its own { items } payload, not a missing ${idNoun})`, async () => {
            // If the router resolved "options" as an :id, the editor would hit getById and
            // answer 400 (not a UUID) or 404.
            const res = await app.request(base, {
                method: 'GET',
                headers: EDITOR_PANEL_ONLY_HEADERS
            });
            expect(res.status).toBe(200);
            const body = await res.json();
            expect(body.success).toBe(true);
            expect(body.data).toHaveProperty('items');
        });

        it('answers 400 for a malformed query (limit is not a number)', async () => {
            const res = await app.request(`${base}?limit=abc`, {
                method: 'GET',
                headers: EDITOR_PANEL_ONLY_HEADERS
            });
            expect(res.status).toBe(400);
        });
    });
});
