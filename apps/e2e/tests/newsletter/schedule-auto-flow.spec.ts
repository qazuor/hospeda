import { expect, test } from '@playwright/test';
import { createUser } from '../../fixtures/api-helpers.ts';
import { execSQL, getDbPool } from '../../fixtures/db-helpers.ts';
import { ADMIN_BASE_URL as adminUrl, API_BASE_URL as api } from '../../playwright.config.ts';
import { cleanupTestUsers } from '../../support/test-cleanup.ts';

test('recurring schedule: create, simulate, run, pause, skip, end @p2 @admin @newsletter', async ({
    page
}) => {
    const admin = await createUser({ role: 'SUPER_ADMIN' }, { apiBaseUrl: api });
    const address = `e2e-schedule-${admin.id}@hospeda-test.local`;
    const headers = { cookie: admin.sessionCookie };
    const schedules = `${api}/api/v1/admin/newsletter/schedules`;
    const template = `E2E recurring ${admin.id}`;
    try {
        await execSQL(
            `UPDATE users SET settings = COALESCE(settings, '{}'::jsonb) || '{"languageAdmin":"es"}'::jsonb WHERE id = $1`,
            [admin.id]
        );
        await execSQL(
            `INSERT INTO newsletter_subscribers (email, status, locale, created_at, updated_at)
            VALUES ($1, 'active', 'es', NOW(), NOW())`,
            [address]
        );
        await page.context().addCookies(
            admin.sessionCookie.split(';').flatMap((item) => {
                const equal = item.indexOf('=');
                return equal < 0
                    ? []
                    : [
                          {
                              name: item.slice(0, equal).trim(),
                              value: item.slice(equal + 1).trim(),
                              url: new URL(adminUrl).origin
                          }
                      ];
            })
        );
        await page.goto(`${adminUrl}/newsletter/schedules/new`);
        await expect(page.locator('html')).toHaveAttribute('lang', 'es');
        await page.getByLabel(/Nombre de la plantilla|Template name/).fill(template);
        await page.getByLabel(/Frecuencia|Frequency/).selectOption('daily');
        await page.getByLabel(/Tipo de contenido|Content type/).selectOption('offers');
        await page.getByLabel(/Asunto|Subject/).fill('Recurring E2E');
        await page.getByLabel(/Nombre público|Public name/).fill('Hospeda E2E');
        await page
            .getByRole('textbox', { name: /Cuerpo de la edición|Edition body/ })
            .fill('Recurring E2E body');
        await page.getByRole('button', { name: /Crear plantilla|Create template/ }).click();
        await expect(page.getByTestId('schedule-state')).toHaveAttribute('data-state', 'paused');
        const scheduleId = new URL(page.url()).pathname.split('/').at(-1);
        expect(scheduleId).toMatch(/^[\da-f-]{36}$/);
        await page.getByRole('tab', { name: /Simulación|Simulation/ }).click();
        await page.getByRole('button', { name: /Simular ahora|Simulate now/ }).click();
        await expect(
            page.getByTestId('schedule-simulation-result').locator('iframe')
        ).toHaveAttribute('sandbox', '');
        const before = await page.request.get(`${schedules}/${scheduleId}/runs`, { headers });
        expect(before.ok()).toBe(true);
        expect(await before.json()).toMatchObject({ data: { items: [] } });

        await page.getByRole('button', { name: /^(Activar|Activate)$/ }).click();
        await expect(page.getByTestId('schedule-state')).toHaveAttribute('data-state', 'active');
        // Make a real due slot without waiting for the next wall-clock occurrence.
        const [due] = await execSQL<{ slot_at: Date }>(
            `WITH due AS (SELECT date_trunc('minute', NOW()) - interval '1 minute' AS slot_at)
            UPDATE newsletter_schedules AS s SET next_slot_at = due.slot_at,
            next_action_at = due.slot_at,
            time_of_day_minutes = (EXTRACT(HOUR FROM due.slot_at AT TIME ZONE 'America/Argentina/Buenos_Aires') * 60
                + EXTRACT(MINUTE FROM due.slot_at AT TIME ZONE 'America/Argentina/Buenos_Aires'))::integer
            FROM due WHERE s.id = $1 AND s.created_by = $2 RETURNING due.slot_at`,
            [scheduleId, admin.id]
        );
        if (!due) throw new Error('Missing due slot for the fixture schedule');
        // The automatic tick may claim this same slot. Assert on the fixture's persisted run,
        // not on global tick counters: other due schedules in the shared E2E DB may run as well.
        const tick = await page.request.post(
            `${api}/api/v1/admin/cron/newsletter-schedule-tick?newCycle=true`,
            { headers }
        );
        expect(tick.ok()).toBe(true);
        expect(await tick.json()).toMatchObject({ data: { success: true, dryRun: false } });
        await expect
            .poll(
                async () => {
                    const runs = await page.request.get(`${schedules}/${scheduleId}/runs`, {
                        headers
                    });
                    const result: unknown = await runs.json();
                    return result;
                },
                { timeout: 30_000 }
            )
            .toMatchObject({
                data: { items: [{ status: 'sent', slotAt: due.slot_at.toISOString() }] }
            });
        expect(
            await execSQL(
                `SELECT d.id FROM newsletter_campaign_deliveries d
             JOIN newsletter_campaigns c ON c.id = d.campaign_id
             JOIN newsletter_subscribers s ON s.id = d.subscriber_id
             WHERE c.schedule_id = $1 AND s.email = $2`,
                [scheduleId, address]
            )
        ).toHaveLength(1);
        await page.getByRole('tab', { name: /^(Historial|History)$/ }).click();
        await expect(page.getByTestId('schedule-run-status')).toHaveAttribute(
            'data-status',
            'sent'
        );

        await page.getByRole('button', { name: /^(Pausar|Pause)$/ }).click();
        await expect(page.getByTestId('schedule-state')).toHaveAttribute('data-state', 'paused');
        const skip = page.getByRole('button', { name: /Omitir próxima edición|Skip next edition/ });
        await skip.click();
        await expect(
            page.getByText(/La próxima edición está marcada|The next edition is marked/)
        ).toBeVisible();
        await page.getByRole('button', { name: /^(Terminar plantilla|End template)$/ }).click();
        await page
            .getByRole('button', {
                name: /Terminar plantilla definitivamente|Permanently end template/
            })
            .click();
        await expect(page.getByTestId('schedule-state')).toHaveAttribute('data-state', 'ended');
    } finally {
        try {
            const match = 'SELECT id FROM newsletter_schedules WHERE created_by = $1';
            await execSQL(
                `DELETE FROM newsletter_campaign_deliveries WHERE campaign_id IN (SELECT id FROM newsletter_campaigns WHERE schedule_id IN (${match}))`,
                [admin.id]
            );
            await execSQL(`DELETE FROM newsletter_campaigns WHERE schedule_id IN (${match})`, [
                admin.id
            ]);
            await execSQL(
                `UPDATE newsletter_schedules SET current_version_id = NULL WHERE created_by = $1`,
                [admin.id]
            );
            await execSQL(`DELETE FROM newsletter_schedule_runs WHERE schedule_id IN (${match})`, [
                admin.id
            ]);
            await execSQL(
                `DELETE FROM newsletter_schedule_versions WHERE schedule_id IN (${match})`,
                [admin.id]
            );
            await execSQL('DELETE FROM newsletter_schedules WHERE created_by = $1', [admin.id]);
            await execSQL('DELETE FROM newsletter_subscribers WHERE email = $1', [address]);
        } finally {
            await cleanupTestUsers(getDbPool(), [admin.id]);
        }
    }
});
