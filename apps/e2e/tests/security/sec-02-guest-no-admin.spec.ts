/**
 * SEC-02 — Common guest cannot reach admin surfaces.
 *
 * Actors: Authenticated guest (role=USER, no privileged permission).
 * Tags: @p0 @security
 *
 * ## What HOS-2766 changed
 *
 * The web and the admin used to share ONE Better Auth session, so planting the
 * guest's web cookie on the admin origin was enough to "be signed in" there and
 * get bounced to the web's `/{lang}/acceso-denegado/`. Since HOS-2766 the admin
 * has its own instance (`/api/admin-auth`, cookie prefix `hospeda-admin`), so a
 * guest can now reach the admin in two different states, and each has ONE
 * outcome:
 *
 *  1. **Web session only** (AC-3): the admin sees nobody. The `_authed` guard
 *     sends the browser to the admin's own `/auth/signin`, every
 *     `/api/v1/admin/*` answers 401 (with or without `x-hospeda-surface: web`,
 *     the tier picks the admin session by path), and
 *     `/api/admin-auth/get-session` answers with no session.
 *  2. **Admin session of an account without `ACCESS_PANEL_ADMIN`** (D-8): the
 *     guard sends it to the admin's own `/auth/forbidden`, never to the web's
 *     `/acceso-denegado/`, and the admin tier still refuses it.
 *
 * The redirects run server-side in `_authed`'s beforeLoad, so they arrive as a
 * real 3xx before any HTML; `page.url()` settles without a wait.
 *
 * @see SPEC-092 spec.md § SEC-02
 * @see .specs/HOS-2766-sesiones-separadas-web-admin/spec.md AC-3, AC-19
 */

import { expect, test } from '@playwright/test';
import { ADMIN_AUTH_BASE_PATH, AUTH_SURFACE_HEADER } from '@repo/config';
import { addSessionCookies, useAdminSession } from '../../fixtures/admin-session.ts';
import { createUser, forceVerifyEmail } from '../../fixtures/api-helpers.ts';
import { getDbPool } from '../../fixtures/db-helpers.ts';
import { cleanupTestUsers } from '../../support/test-cleanup.ts';

const ADMIN_URL = process.env.HOSPEDA_E2E_ADMIN_URL ?? 'http://localhost:3000';
const API_URL = process.env.HOSPEDA_E2E_API_URL ?? 'http://localhost:3001';

const ADMIN_ENDPOINTS = [
    '/api/v1/admin/accommodations',
    '/api/v1/admin/users',
    '/api/v1/admin/amenities'
] as const;

test.describe('SEC-02: guest cannot reach admin @p0 @security', () => {
    let userId: string | null = null;

    test.afterEach(async () => {
        if (userId) {
            await cleanupTestUsers(getDbPool(), [userId]);
            userId = null;
        }
    });

    test('a web-only session is nobody on the admin: signin page, 401 on the admin tier', async ({
        page
    }) => {
        // ── Arrange: a plain USER with only its WEB session ────────────────
        const guest = await createUser({ role: 'USER' }, { apiBaseUrl: API_URL });
        await forceVerifyEmail(guest.id);
        userId = guest.id;
        await addSessionCookies({
            context: page.context(),
            cookie: guest.sessionCookie,
            url: ADMIN_URL
        });

        // ── 1. Admin root → the admin's own sign-in page ───────────────────
        await page.goto(`${ADMIN_URL}/`, { waitUntil: 'domcontentloaded' });
        const finalUrl = new URL(page.url());
        expect(finalUrl.origin, `expected to stay on the admin origin, got ${page.url()}`).toBe(
            new URL(ADMIN_URL).origin
        );
        expect(finalUrl.pathname, `expected the admin signin page, got ${page.url()}`).toBe(
            '/auth/signin'
        );

        // ── 2. The admin tier → 401, with or without a `web` surface header ─
        for (const endpoint of ADMIN_ENDPOINTS) {
            for (const surface of [undefined, 'web'] as const) {
                const response = await page.request.get(`${API_URL}${endpoint}`, {
                    headers: {
                        cookie: guest.sessionCookie,
                        ...(surface ? { [AUTH_SURFACE_HEADER]: surface } : {})
                    }
                });
                expect(
                    response.status(),
                    `${endpoint} (surface header: ${surface ?? 'none'}) expected 401 for a web session`
                ).toBe(401);
            }
        }

        // ── 3. The admin instance itself sees no session ───────────────────
        const getSession = await page.request.get(`${API_URL}${ADMIN_AUTH_BASE_PATH}/get-session`, {
            headers: { cookie: guest.sessionCookie, Origin: ADMIN_URL }
        });
        expect(getSession.ok()).toBe(true);
        expect(await getSession.json()).toBeNull();
    });

    test('an admin session without ACCESS_PANEL_ADMIN lands on the admin forbidden page', async ({
        page
    }) => {
        // ── Arrange: the same kind of USER, signed in on the ADMIN surface ─
        const guest = await createUser({ role: 'USER' }, { apiBaseUrl: API_URL });
        await forceVerifyEmail(guest.id);
        userId = guest.id;
        const { adminCookie } = await useAdminSession({ page, user: guest, adminUrl: ADMIN_URL });

        // ── 1. Admin root → the ADMIN's /auth/forbidden, never the web's ───
        await page.goto(`${ADMIN_URL}/`, { waitUntil: 'domcontentloaded' });
        const finalUrl = new URL(page.url());
        expect(finalUrl.origin, `expected to stay on the admin origin, got ${page.url()}`).toBe(
            new URL(ADMIN_URL).origin
        );
        expect(finalUrl.pathname, `expected the admin forbidden page, got ${page.url()}`).toBe(
            '/auth/forbidden'
        );
        expect(page.url()).not.toContain('/acceso-denegado');

        // ── 2. The admin tier still refuses the account ────────────────────
        for (const endpoint of ADMIN_ENDPOINTS) {
            const response = await page.request.get(`${API_URL}${endpoint}`, {
                headers: { cookie: adminCookie }
            });
            expect(
                [401, 403].includes(response.status()),
                `${endpoint} expected 401/403 for a USER admin session, got ${response.status()}`
            ).toBe(true);
        }
    });
});
