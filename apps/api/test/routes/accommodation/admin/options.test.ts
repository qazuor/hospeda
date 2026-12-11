/**
 * Tests for GET /api/v1/admin/accommodations/options (SPEC-169 §5.5 / T-017).
 *
 * Verifies the route MIDDLEWARE permission gate: the lookup endpoint declares NO
 * `requiredPermissions`, so the admin authorization middleware requires ONLY admin-panel
 * access (`ACCESS_PANEL_ADMIN` OR `ACCESS_API_ADMIN`). An EDITOR holding only
 * `ACCESS_PANEL_ADMIN` — with NO `_VIEW_ALL` — must NOT be blocked (not 403/404). A guest
 * (no auth) must be rejected (401/403).
 *
 * NOTE: the service is MOCKED in route tests (see test/setup.ts), so the real
 * checkCanFindOptions does not run here — this file's job is the route GATE. Payload shape
 * (id/label/slug/type/destination) and DRAFT-inclusivity are covered by the service unit test.
 *
 * SPEC-169 T-025 (AC-7) — the "accepts an ACCESS_PANEL_ADMIN-only editor" case below IS the
 * AC-7 coverage for the ROUTE half (an EDITOR with neither ACCOMMODATION_VIEW_ALL nor
 * DESTINATION_VIEW_ALL reaches /options without a 403/404). The PAYLOAD half of AC-7 (response
 * is only { id, label, slug }[+type+destination for accommodation], DRAFT included) is asserted
 * against the real service in packages/service-core/test/services/<entity>/find-options.test.ts.
 */
import { beforeAll, describe, expect, it } from 'vitest';
import { initApp } from '../../../../src/app.js';
import type { AppOpenAPI } from '../../../../src/types.js';

describe('GET /api/v1/admin/accommodations/options (SPEC-169 lookup gate)', () => {
    let app: AppOpenAPI;
    const base = '/api/v1/admin/accommodations/options';

    const MOCK_USER_ID = '11111111-1111-4111-8111-111111111111';

    // Editor with ONLY admin-panel access — crucially NO _VIEW_ALL grant.
    const editorPanelOnlyHeaders = {
        'x-mock-actor-id': MOCK_USER_ID,
        'x-mock-actor-role': 'EDITOR',
        'x-mock-actor-permissions': JSON.stringify(['access.panelAdmin'])
    };

    const request = (headers: Record<string, string> = {}) =>
        app.request(base, {
            method: 'GET',
            headers: { 'user-agent': 'vitest', accept: 'application/json', ...headers }
        });

    beforeAll(async () => {
        app = initApp();
    });

    it('rejects an unauthenticated guest with 401', async () => {
        const res = await request();
        expect(res.status).toBe(401);
    });

    it('accepts an ACCESS_PANEL_ADMIN-only editor (no _VIEW_ALL) at the gate and answers 200', async () => {
        const res = await request(editorPanelOnlyHeaders);
        expect(res.status).toBe(200);
    });

    it('resolves /options before /{id} (the lookup answers its own { items } payload, not an id lookup)', async () => {
        // If the router resolved "options" as an :id, a VIEW-only actor would hit getById and
        // answer 400 (not a UUID) or 404.
        const res = await request(editorPanelOnlyHeaders);
        expect(res.status).toBe(200);
        const body = await res.json();
        expect(body.data).toHaveProperty('items');
    });

    it('answers 400 for a malformed query (limit is not a number)', async () => {
        const res = await app.request(`${base}?limit=abc`, {
            method: 'GET',
            headers: {
                'user-agent': 'vitest',
                accept: 'application/json',
                ...editorPanelOnlyHeaders
            }
        });
        expect(res.status).toBe(400);
    });
});
