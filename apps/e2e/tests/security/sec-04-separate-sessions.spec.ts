/**
 * SEC-04 — The web and the admin keep separate sessions in one browser (HOS-2766).
 *
 * Actors: a SUPER_ADMIN signed in on the admin, another account signed in on
 *         the web, both in the SAME `BrowserContext` (one browser, one cookie
 *         jar, the same `localhost` host for every app).
 * Tags: @p0 @security @admin
 *
 * Before HOS-2766 the two apps shared ONE Better Auth session, so signing in
 * on one switched the account on the other. The admin now has its own Better
 * Auth instance (`/api/admin-auth`, cookie prefix `hospeda-admin`), and the API
 * picks which session to read per request: `/api/v1/admin/*` by path, every
 * other route by the `x-hospeda-surface: admin` header the admin sends.
 *
 * Who each app sees is read from `GET /api/v1/public/auth/me` through
 * `page.request`, which shares the context's cookie jar: without the header it
 * is the web's view, with it the admin's. That is the same request each app
 * makes, so the jar holding both sessions is exactly the browser under test.
 *
 * Covers:
 *  - AC-1  both accounts at once, stable over alternated requests;
 *  - AC-2  signing out of the web only clears web cookies, the admin stays;
 *  - AC-15 signing out from the admin menu lands on the admin signin and the
 *          web stays signed in;
 *  - AC-13 the admin sign-in page (redirect, external redirect, bad password,
 *          already signed in, no social login or sign-up);
 *  - AC-19 an admin account without ACCESS_PANEL_ADMIN gets the ADMIN's
 *          forbidden page with its own email, and leaving it keeps the web.
 *
 * @see .specs/HOS-2766-sesiones-separadas-web-admin/spec.md §8, §9.3
 */

import { type APIRequestContext, expect, type Page, test } from '@playwright/test';
import { AUTH_SURFACE_HEADER } from '@repo/config';
import { addSessionCookies, useAdminSession } from '../../fixtures/admin-session.ts';
import {
    type CreatedUser,
    createUser,
    markAdminToursSeen,
    refreshSession
} from '../../fixtures/api-helpers.ts';
import { getDbPool } from '../../fixtures/db-helpers.ts';
import { cleanupTestUsers } from '../../support/test-cleanup.ts';

const ADMIN_URL = process.env.HOSPEDA_E2E_ADMIN_URL ?? 'http://localhost:18000';
const API_URL = process.env.HOSPEDA_E2E_API_URL ?? 'http://localhost:18001';
const WEB_URL = process.env.HOSPEDA_E2E_WEB_URL ?? 'http://localhost:18321';

/** Better Auth cookie prefixes of the admin instance (local and staging). */
const ADMIN_COOKIE_PREFIX = /^hospeda(-staging)?-admin\./;

/** The slice of `/auth/me` this spec reads. */
interface MeEnvelope {
    readonly data?: {
        readonly isAuthenticated?: boolean;
        readonly actor?: { readonly id?: string };
    };
}

/**
 * Returns the account one app sees in the context's cookie jar, or `null` for
 * a guest.
 *
 * @param input.request - `page.request` (shares the browser context's cookies).
 * @param input.surface - `web` sends no header; `admin` sends the admin's.
 * @returns The actor id, or `null` when the request resolved as a guest.
 */
async function whoIs(input: {
    readonly request: APIRequestContext;
    readonly surface: 'web' | 'admin';
}): Promise<string | null> {
    const response = await input.request.get(`${API_URL}/api/v1/public/auth/me`, {
        headers: {
            Origin: input.surface === 'admin' ? ADMIN_URL : WEB_URL,
            ...(input.surface === 'admin' ? { [AUTH_SURFACE_HEADER]: 'admin' } : {})
        }
    });
    expect(response.ok(), `/auth/me (${input.surface}) answered ${response.status()}`).toBe(true);
    const body = (await response.json()) as MeEnvelope;
    return body.data?.isAuthenticated ? (body.data.actor?.id ?? null) : null;
}

/**
 * Plants ONLY the web session of an account on the web origin. A fresh web
 * sign-in is used because `createUser` appends an admin session to the
 * cookie of staff accounts.
 */
async function useWebSession(input: { readonly page: Page; readonly user: CreatedUser }) {
    const webCookie = await refreshSession(input.user, {
        apiBaseUrl: API_URL,
        webBaseUrl: WEB_URL
    });
    await addSessionCookies({ context: input.page.context(), cookie: webCookie, url: WEB_URL });
}

/** Asserts the page settled on one admin path (server-side redirects included). */
async function expectAdminPath(page: Page, pathname: string): Promise<void> {
    await expect
        .poll(() => {
            const url = new URL(page.url());
            return `${url.origin}${url.pathname}`;
        })
        .toBe(`${new URL(ADMIN_URL).origin}${pathname}`);
}

test.describe('SEC-04: separate web and admin sessions @p0 @security @admin', () => {
    const userIds: string[] = [];

    test.afterEach(async () => {
        if (userIds.length > 0) {
            await cleanupTestUsers(getDbPool(), [...userIds]);
            userIds.length = 0;
        }
    });

    /** A SUPER_ADMIN ready for the panel (welcome tour retired). */
    async function createPanelAdmin(): Promise<CreatedUser> {
        const admin = await createUser({ role: 'SUPER_ADMIN' }, { apiBaseUrl: API_URL });
        userIds.push(admin.id);
        await markAdminToursSeen({ userId: admin.id });
        return admin;
    }

    /** A plain account with no panel access. */
    async function createPlainUser(): Promise<CreatedUser> {
        const user = await createUser({}, { apiBaseUrl: API_URL });
        userIds.push(user.id);
        return user;
    }

    test('AC-1 + AC-15: two accounts at once, and the admin menu sign-out keeps the web', async ({
        page
    }) => {
        // ── Arrange: B (SUPER_ADMIN) in the admin, A in the web ───────────
        const admin = await createPanelAdmin();
        const webUser = await createPlainUser();
        await useAdminSession({ page, user: admin, adminUrl: ADMIN_URL });
        await useWebSession({ page, user: webUser });

        // ── AC-1: each app sees its own account, over alternated requests ─
        for (let round = 0; round < 3; round += 1) {
            expect(await whoIs({ request: page.request, surface: 'web' })).toBe(webUser.id);
            expect(await whoIs({ request: page.request, surface: 'admin' })).toBe(admin.id);
        }

        // Navigating both apps does not switch either account.
        await page.goto(`${ADMIN_URL}/pendientes`, { waitUntil: 'domcontentloaded' });
        await expectAdminPath(page, '/pendientes');
        await page.goto(`${WEB_URL}/es/`, { waitUntil: 'domcontentloaded' });
        expect(await whoIs({ request: page.request, surface: 'web' })).toBe(webUser.id);
        expect(await whoIs({ request: page.request, surface: 'admin' })).toBe(admin.id);

        // ── AC-15: sign out from the admin's user menu ────────────────────
        await page.goto(`${ADMIN_URL}/pendientes`, { waitUntil: 'domcontentloaded' });
        await expectAdminPath(page, '/pendientes');
        // The menu is server-rendered before it hydrates: a click that lands
        // first only focuses the button (measured locally), so retry until the
        // menu actually opens.
        const signOutItem = page.getByRole('button', { name: /Cerrar sesión|Sign out/i });
        await expect(async () => {
            await page.getByRole('button', { name: /Menú de usuario|User menu/ }).click();
            await expect(signOutItem).toBeVisible({ timeout: 2_000 });
        }).toPass({ timeout: 30_000 });
        await signOutItem.click();
        await expectAdminPath(page, '/auth/signin');

        expect(await whoIs({ request: page.request, surface: 'admin' })).toBeNull();
        expect(await whoIs({ request: page.request, surface: 'web' })).toBe(webUser.id);
        const cookieNames = (await page.context().cookies()).map((cookie) => cookie.name);
        expect(cookieNames.some((name) => name.endsWith('.session_token'))).toBe(true);
    });

    test('AC-2: signing out of the web clears only web cookies, the admin stays', async ({
        page
    }) => {
        // ── Arrange ────────────────────────────────────────────────────────
        const admin = await createPanelAdmin();
        const webUser = await createPlainUser();
        await useAdminSession({ page, user: admin, adminUrl: ADMIN_URL });
        await useWebSession({ page, user: webUser });
        expect(await whoIs({ request: page.request, surface: 'web' })).toBe(webUser.id);

        // ── Act: the web's sign-out ────────────────────────────────────────
        const signOut = await page.request.post(`${API_URL}/api/auth/sign-out`, {
            headers: { Origin: WEB_URL, 'content-type': 'application/json' },
            data: {}
        });
        expect(signOut.ok(), `web sign-out answered ${signOut.status()}`).toBe(true);

        // ── Assert: only web-prefixed Set-Cookie, admin session untouched ──
        const setCookieNames = signOut
            .headersArray()
            .filter((header) => header.name.toLowerCase() === 'set-cookie')
            .map((header) => header.value.split('=')[0]?.trim() ?? '');
        expect(setCookieNames.length).toBeGreaterThan(0);
        expect(setCookieNames.filter((name) => ADMIN_COOKIE_PREFIX.test(name))).toEqual([]);

        expect(await whoIs({ request: page.request, surface: 'web' })).toBeNull();
        expect(await whoIs({ request: page.request, surface: 'admin' })).toBe(admin.id);
        await page.goto(`${ADMIN_URL}/pendientes`, { waitUntil: 'domcontentloaded' });
        await expectAdminPath(page, '/pendientes');
    });

    test('AC-13: the admin sign-in page signs in, honours only relative redirects, and offers no social login', async ({
        page
    }) => {
        const admin = await createPanelAdmin();
        const passwordField = page.locator('#password');

        // ── No social login, no sign-up link ───────────────────────────────
        await page.goto(`${ADMIN_URL}/auth/signin?redirect=/catalogo/alojamientos`, {
            waitUntil: 'domcontentloaded'
        });
        await expect(page.getByTestId('signin-card')).toBeVisible();
        await expect(page.getByRole('button', { name: /google|facebook/i })).toHaveCount(0);
        await expect(page.locator('a[href*="signup"], a[href*="sign-up"]')).toHaveCount(0);

        // ── Wrong password → invalidCredentials, no admin session ──────────
        await page.locator('#email').fill(admin.email);
        await passwordField.fill(`${admin.password}-wrong`);
        await page.getByRole('button', { name: /Iniciar sesión|Sign in/i }).click();
        await expect(page.getByRole('alert')).toContainText(
            /Email o contraseña incorrectos|Incorrect email or password/
        );
        expect(await whoIs({ request: page.request, surface: 'admin' })).toBeNull();

        // ── Right password + relative redirect → lands there ───────────────
        await passwordField.fill(admin.password);
        await page.getByRole('button', { name: /Iniciar sesión|Sign in/i }).click();
        await expectAdminPath(page, '/catalogo/alojamientos');
        expect(await whoIs({ request: page.request, surface: 'admin' })).toBe(admin.id);
        // The UI sign-in minted no web session.
        expect(await whoIs({ request: page.request, surface: 'web' })).toBeNull();

        // ── Already signed in → /auth/signin bounces to the panel ──────────
        await page.goto(`${ADMIN_URL}/auth/signin`, { waitUntil: 'domcontentloaded' });
        await expectAdminPath(page, '/pendientes');

        // ── External redirect is dropped → /pendientes ──────────────────────
        await page.context().clearCookies();
        await page.goto(`${ADMIN_URL}/auth/signin?redirect=//evil.example`, {
            waitUntil: 'domcontentloaded'
        });
        await page.locator('#email').fill(admin.email);
        await passwordField.fill(admin.password);
        await page.getByRole('button', { name: /Iniciar sesión|Sign in/i }).click();
        await expectAdminPath(page, '/pendientes');
    });

    test('AC-19: an admin account without panel access gets the admin forbidden page, and leaving keeps the web', async ({
        page
    }) => {
        // ── Arrange: SUPER_ADMIN A in the web, B (no panel) in the admin ──
        const webAdmin = await createPanelAdmin();
        const noPanel = await createPlainUser();
        await useWebSession({ page, user: webAdmin });
        await useAdminSession({ page, user: noPanel, adminUrl: ADMIN_URL });

        // ── Act: B opens a panel route ─────────────────────────────────────
        await page.goto(`${ADMIN_URL}/pendientes`, { waitUntil: 'domcontentloaded' });

        // ── Assert: the ADMIN's forbidden page, with B's email ─────────────
        await expectAdminPath(page, '/auth/forbidden');
        expect(page.url()).not.toContain('/acceso-denegado');
        const email = page.getByTestId('forbidden-email');
        await expect(email).toContainText(noPanel.email);
        await expect(email).not.toContainText(webAdmin.email);

        // ── Leaving closes only B's admin session ──────────────────────────
        await page.getByTestId('forbidden-switch-account').click();
        await expectAdminPath(page, '/auth/signin');
        expect(await whoIs({ request: page.request, surface: 'admin' })).toBeNull();
        expect(await whoIs({ request: page.request, surface: 'web' })).toBe(webAdmin.id);
    });
});
