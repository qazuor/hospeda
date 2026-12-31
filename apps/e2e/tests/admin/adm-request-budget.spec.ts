import { expect, test } from '@playwright/test';
import { useAdminSession } from '../../fixtures/admin-session.ts';
import { createUser, markAdminToursSeen } from '../../fixtures/api-helpers.ts';
import { getDbPool } from '../../fixtures/db-helpers.ts';
import { cleanupTestUsers } from '../../support/test-cleanup.ts';

const ADMIN_URL = process.env.HOSPEDA_E2E_ADMIN_URL ?? 'http://localhost:18000';

test('shares one browser session RPC across two consecutive admin navigations @p1 @admin', async ({
    page
}) => {
    const operator = await createUser({ role: 'SUPER_ADMIN' });
    try {
        await markAdminToursSeen({ userId: operator.id });
        await useAdminSession({ page, user: operator, adminUrl: ADMIN_URL });
        let sessionRpc = 0;
        let betterAuth = 0;
        let documents = 0;
        page.on('request', (request) => {
            const url = new URL(request.url());
            if (request.isNavigationRequest() && request.resourceType() === 'document') documents++;
            // fetchAuthSession is the panel's only GET server function.
            if (request.method() !== 'GET') return;
            if (url.origin === new URL(ADMIN_URL).origin && url.pathname.startsWith('/_serverFn/'))
                sessionRpc++;
            if (url.pathname === '/api/admin-auth/get-session') betterAuth++;
        });
        const ready = page.waitForResponse(
            (response) =>
                response.ok() && new URL(response.url()).pathname === '/api/admin-auth/get-session'
        );
        await page.goto(`${ADMIN_URL}/cuenta/seguridad`);
        await ready;
        expect(sessionRpc).toBeLessThanOrEqual(1);
        expect(betterAuth).toBe(1);

        await page.locator('main a[href="/cuenta/seguridad/cambiar-clave"]').click();
        await expect(page).toHaveURL(/\/cuenta\/seguridad\/cambiar-clave$/);
        await page
            .locator('a[href="/cuenta/preferencias"]')
            .filter({ visible: true })
            .first()
            .click();
        await expect(page).toHaveURL(/\/cuenta\/preferencias$/);
        await expect(page.locator('main h1')).toBeVisible();

        expect(documents).toBe(1);
        expect(sessionRpc).toBeLessThanOrEqual(1);
        expect(betterAuth).toBe(1);
    } finally {
        await cleanupTestUsers(getDbPool(), [operator.id]);
    }
});
