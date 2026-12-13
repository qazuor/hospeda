/**
 * TEST:HOS-2756:P2 — the account bottom tab bar at 390px (AC-16, AC-17, AC-18,
 * AC-23, AC-24).
 *
 * A pure tourist sees three tabs; a host sees four, with «Mis negocios» second.
 * The active tab follows the section, Mis viajes lists the tourist hub, and Mi
 * perfil ends with the red «Cerrar sesión» row. It needs the seeded stack, so it
 * runs with the rest of the host suite in CI.
 */

import { expect, type Page, test } from '@playwright/test';
import { createUser, markProfileCompleted } from '../../fixtures/api-helpers.ts';
import { seedCookieConsent } from '../../fixtures/browser-helpers.ts';
import { getDbPool } from '../../fixtures/db-helpers.ts';
import { cleanupTestUsers } from '../../support/test-cleanup.ts';

const WEB_URL = process.env.HOSPEDA_E2E_WEB_URL ?? 'http://localhost:4321';
const API_URL = process.env.HOSPEDA_E2E_API_URL ?? 'http://localhost:3001';

type E2EUser = Awaited<ReturnType<typeof createUser>>;

test.describe('TEST:HOS-2756:P2 account tab bar @p1 @host', () => {
    const userIdsToCleanup: string[] = [];
    let tourist: E2EUser | null = null;
    let host: E2EUser | null = null;
    // Signs out in its own test, which ends that session: nobody else may share it.
    let leaver: E2EUser | null = null;

    test.beforeAll(async () => {
        tourist = await createUser({ role: 'USER' }, { apiBaseUrl: API_URL });
        host = await createUser({ role: 'HOST' }, { apiBaseUrl: API_URL });
        leaver = await createUser({ role: 'USER' }, { apiBaseUrl: API_URL });
        for (const user of [tourist, host, leaver]) {
            userIdsToCleanup.push(user.id);
            await markProfileCompleted({ userId: user.id });
        }
    });

    test.afterAll(async () => {
        if (userIdsToCleanup.length > 0) {
            await cleanupTestUsers(getDbPool(), [...userIdsToCleanup]);
            userIdsToCleanup.length = 0;
        }
    });

    async function signIn(page: Page, user: E2EUser | null) {
        if (!user) throw new Error('Shared E2E user was not initialized');
        await page.context().addCookies(
            user.sessionCookie.split('; ').map((cookie) => {
                const [name, ...value] = cookie.split('=');
                return { name: (name ?? '').trim(), value: value.join('='), url: WEB_URL };
            })
        );
        await seedCookieConsent(page);
        await page.setViewportSize({ width: 390, height: 844 });
    }

    test('AC-16: a tourist sees exactly three tabs and Inicio is the current one', async ({
        page
    }) => {
        await signIn(page, tourist);
        await page.goto(`${WEB_URL}/es/mi-cuenta/`);
        const bar = page.locator('[data-account-tab-bar]');
        await expect(bar).toBeVisible();
        await expect(bar.locator('a')).toHaveCount(3);
        await expect(bar.locator('a[data-tab="home"]')).toHaveAttribute('aria-current', 'page');
        await expect(bar.locator('a[data-tab="business"]')).toHaveCount(0);
    });

    test('AC-18, AC-24: moves the highlighted tab across Mis viajes and Mi perfil', async ({
        page
    }) => {
        await signIn(page, tourist);
        await page.goto(`${WEB_URL}/es/mi-cuenta/`);
        const bar = page.locator('[data-account-tab-bar]');
        await bar.locator('a[data-tab="trips"]').click();
        await expect(page).toHaveURL(/\/es\/mi-cuenta\/viajes\/$/);
        await expect(bar.locator('a[data-tab="trips"]')).toHaveAttribute('aria-current', 'page');
        await expect(page.locator('[data-row="favorites"]')).toBeVisible();

        // A page inside the section keeps the parent tab highlighted.
        await page.locator('[data-row="favorites"]').click();
        await expect(page).toHaveURL(/\/es\/mi-cuenta\/favoritos\/$/);
        await expect(bar.locator('a[data-tab="trips"]')).toHaveAttribute('aria-current', 'page');

        await bar.locator('a[data-tab="profile"]').click();
        await expect(bar.locator('a[data-tab="profile"]')).toHaveAttribute('aria-current', 'page');
    });

    test('AC-23: Cerrar sesión ends the session and lands on the home page', async ({ page }) => {
        await signIn(page, leaver);
        await page.goto(`${WEB_URL}/es/mi-cuenta/perfil/`);
        await expect(page.locator('[data-hub-section="data"]')).toBeVisible();
        await page.locator('[data-sign-out]').click();
        await expect(page).toHaveURL(`${WEB_URL}/es/`);
    });

    test('AC-17: a host sees four tabs with «Mis negocios» second', async ({ page }) => {
        await signIn(page, host);
        await page.goto(`${WEB_URL}/es/mi-cuenta/`);
        const bar = page.locator('[data-account-tab-bar]');
        await expect(bar.locator('a')).toHaveCount(4);
        await expect(bar.locator('a').nth(1)).toHaveAttribute('data-tab', 'business');
        await expect(bar.locator('a').nth(1)).toContainText('Mis negocios');
    });
});
