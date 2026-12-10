import { expect, test } from '@playwright/test';
import { generateScheduleOptOutToken } from '@repo/service-core';
import { buildNewsletterScheduleOptOutPageUrl } from '@repo/utils';
import { createUser } from '../../fixtures/api-helpers.ts';
import { execSQL, getDbPool } from '../../fixtures/db-helpers.ts';
import { API_BASE_URL, WEB_BASE_URL } from '../../playwright.config.ts';
import { cleanupTestUsers } from '../../support/test-cleanup.ts';

test('opens a digest opt-out link, confirms, and restores delivery in the account @p2 @newsletter', async ({
    page,
    request,
    context
}) => {
    const secret =
        process.env.HOSPEDA_E2E_NEWSLETTER_HMAC_SECRET ??
        process.env.HOSPEDA_NEWSLETTER_HMAC_SECRET;
    if (!secret) throw new Error('The E2E runner needs the newsletter HMAC secret used by the API');
    const admin = await createUser({ role: 'ADMIN' });
    const user = await createUser();
    const adminHeaders = { cookie: admin.sessionCookie };
    const userHeaders = { cookie: user.sessionCookie };
    const base = `${API_BASE_URL}/api/v1/admin/newsletter/schedules`;
    const name = 'Resumen semanal E2E';
    let scheduleId: string | undefined;
    try {
        // Seed directly when signup did not create a row. Subscribing through HTTP can send a welcome email.
        const [subscriber] = await execSQL<{ id: string }>(
            `WITH existing AS (
                 SELECT id FROM newsletter_subscribers
                 WHERE user_id = $1 AND channel = 'email' AND deleted_at IS NULL
             ), inserted AS (
                 INSERT INTO newsletter_subscribers (user_id, email, status, locale)
                 SELECT $1, $2, 'active', 'es' WHERE NOT EXISTS (SELECT 1 FROM existing)
                 RETURNING id
             )
             SELECT id FROM existing UNION ALL SELECT id FROM inserted`,
            [user.id, user.email]
        );
        if (!subscriber) throw new Error('E2E email subscription was not created');
        const created = await request.post(base, {
            headers: adminHeaders,
            data: {
                name,
                recurrence: { frequency: 'daily', timeOfDayMinutes: 540 },
                version: {
                    sendMode: 'auto',
                    softCapPolicy: 'ignore',
                    catchUpWindowHours: 3,
                    contentType: 'offers',
                    enabledLocales: ['es'],
                    blocks: [],
                    bodies: [
                        {
                            locale: 'es',
                            subject: name,
                            publicName: name,
                            bodyJson: {
                                type: 'doc',
                                content: [
                                    { type: 'paragraph', content: [{ type: 'text', text: name }] }
                                ]
                            }
                        }
                    ]
                }
            }
        });
        expect(created.ok()).toBe(true);
        const detail = (await created.json()) as { data: { schedule: { id: string } } };
        scheduleId = detail.data.schedule.id;
        const token = generateScheduleOptOutToken({
            subscriberId: subscriber.id,
            scheduleId,
            channel: 'email',
            secret
        });
        await page.goto(
            buildNewsletterScheduleOptOutPageUrl({ siteUrl: WEB_BASE_URL, locale: 'es', token })
        );
        const ownUrl = `${API_BASE_URL}/api/v1/protected/newsletter/schedule-optouts`;
        expect((await (await request.get(ownUrl, { headers: userHeaders })).json()).data).toEqual(
            []
        );
        await expect(page).toHaveURL(new URL('/es/newsletter/baja-resumen/', WEB_BASE_URL).href);
        await page.reload();
        await page.getByRole('button', { name: 'Confirmar baja del resumen' }).click();
        await expect(page.getByText(`Ya no recibirás «${name}».`)).toBeVisible();
        const adminDetail = await request.get(`${base}/${scheduleId}`, { headers: adminHeaders });
        expect(adminDetail.ok()).toBe(true);
        expect(await adminDetail.json()).toMatchObject({ data: { optOutCount: 1 } });

        await context.addCookies(
            user.sessionCookie.split(';').flatMap((cookie) => {
                const i = cookie.indexOf('=');
                if (i < 0) return [];
                return [
                    ...new Set([new URL(WEB_BASE_URL).origin, new URL(API_BASE_URL).origin])
                ].map((url) => ({
                    name: cookie.slice(0, i).trim(),
                    value: cookie.slice(i + 1).trim(),
                    url
                }));
            })
        );
        await page.getByRole('link', { name: 'Gestionar mis resúmenes' }).click();
        await expect(
            page.locator('#schedule-opt-outs').getByText(name, { exact: true })
        ).toBeVisible();
        await page.getByRole('button', { name: 'Volver a recibir' }).click();
        await expect(page.getByText('No dejaste de recibir ningún resumen.')).toBeVisible();
        expect((await (await request.get(ownUrl, { headers: userHeaders })).json()).data).toEqual(
            []
        );
    } finally {
        if (scheduleId) {
            await execSQL(
                'UPDATE newsletter_schedules SET current_version_id = NULL WHERE id = $1',
                [scheduleId]
            );
            await execSQL('DELETE FROM newsletter_schedule_versions WHERE schedule_id = $1', [
                scheduleId
            ]);
            await execSQL('DELETE FROM newsletter_schedules WHERE id = $1', [scheduleId]);
        }
        await execSQL('DELETE FROM newsletter_subscribers WHERE email = $1', [user.email]);
        await cleanupTestUsers(getDbPool(), [admin.id, user.id]);
    }
});
