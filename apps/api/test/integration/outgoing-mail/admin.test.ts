import { emailOutbox, mailDeliveryEvents, notificationLog } from '@repo/db';
import { findEmailCatalogEntry, NotificationType } from '@repo/notifications';
import { PermissionEnum, RoleEnum } from '@repo/schemas';
import { expect, it } from 'vitest';
import { createErrorHandler } from '../../../src/middlewares/response';
import { adminOutgoingMailRoutes } from '../../../src/routes/outgoing-mail';
import { createRouter } from '../../../src/utils/create-app';
import { setupInsightsRouteDb, withInsightsRows } from '../billing-insights/insights-route-fixture';

setupInsightsRouteDb();
const path = '/api/v1/admin/outgoing-mail';
const queueName = findEmailCatalogEntry({ key: 'outbox.billing.renewal-upcoming' })?.name;
const marked = 'https://example.test/marked-private';
const at = (step: number) => new Date(Date.UTC(2026, 11, 1, 0, step));

function app(allowed = true) {
    const router = createRouter();
    router.onError(createErrorHandler());
    router.use('*', async (ctx, next) => {
        ctx.set('actor', {
            id: crypto.randomUUID(),
            roles: [RoleEnum.ADMIN],
            permissions: [
                PermissionEnum.ACCESS_API_ADMIN,
                ...(allowed ? [PermissionEnum.DIRECT_EMAIL_VIEW] : [])
            ]
        });
        await next();
    });
    router.route(path, adminOutgoingMailRoutes);
    return router;
}

it('enforces permission, strict filters and the detail error contract', async () => {
    const missing = `${path}/outbox:${crypto.randomUUID()}`;
    expect((await app(false).request(path)).status).toBe(403);
    expect((await app(false).request(missing)).status).toBe(403);
    expect((await app().request(`${path}?typo=x`)).status).toBe(400);
    expect((await app().request(`${path}/not-an-id`)).status).toBe(400);
    expect((await app().request(missing)).status).toBe(404);
});

it('names notifications and keeps the raw key of an unknown template', async () => {
    await withInsightsRows(async (tx) => {
        const recipient = `${crypto.randomUUID()}@example.test`;
        await tx.insert(notificationLog).values(
            [NotificationType.TRIAL_EXPIRED, 'retired_template'].map((type, step) => ({
                type,
                templateId: type,
                channel: 'email',
                recipient,
                subject: 'Subject',
                status: 'sent',
                createdAt: at(step)
            }))
        );
        const { data } = await (await app().request(`${path}?recipient=${recipient}`)).json();
        const name = findEmailCatalogEntry({
            key: `notification.${NotificationType.TRIAL_EXPIRED}`
        })?.name;
        expect(name).toBeTruthy();
        expect(data.items.map((item: { templateName: string }) => item.templateName)).toEqual([
            'retired_template',
            name
        ]);
    });
});

it('finds app and queue mail case-insensitively and exposes only safe chronological metadata', async () => {
    await withInsightsRows(async (tx) => {
        const id = crypto.randomUUID();
        const recipient = `${id}@example.test`;
        await tx.insert(emailOutbox).values({
            id,
            recipientEmail: recipient,
            template: 'billing.renewal-upcoming',
            dedupKey: id,
            payload: { marked },
            status: 'failed',
            providerMessageId: id,
            createdAt: at(0),
            lastError: `undeliverable:hard_bounce: ${marked}`
        });
        await tx.insert(notificationLog).values([
            {
                type: 'welcome_email',
                channel: 'email',
                recipient,
                subject: marked,
                status: 'sent',
                errorMessage: `suppressed:opt_out ${marked}`,
                createdAt: at(1),
                sentAt: at(2),
                metadata: { source: 'email_outbox', outboxId: id, kind: 'attempt', messageId: id }
            },
            {
                type: 'newsletter.welcome',
                channel: 'email',
                recipient,
                subject: 'Welcome',
                status: 'sent',
                createdAt: at(4),
                metadata: { source: 'app_email', marked }
            }
        ]);
        await tx.insert(mailDeliveryEvents).values({
            provider: 'brevo',
            providerMessageId: id,
            recipient,
            event: 'soft_bounce',
            reasonCode: 'mailbox_full',
            occurredAt: at(3)
        });
        expect(queueName).toBeTruthy();
        const router = app();
        for (const address of [recipient, recipient.toUpperCase()]) {
            const response = await router.request(`${path}?recipient=${address}`);
            expect(response.status).toBe(200);
            const { data } = await response.json();
            expect(JSON.stringify(data)).not.toContain(marked);
            expect(data.pagination.total).toBe(2);
            expect(data.items).toEqual([
                expect.objectContaining({
                    source: 'app',
                    templateName: 'Bienvenida al newsletter',
                    subject: 'Welcome',
                    createdAt: at(4).toISOString(),
                    status: 'sent'
                }),
                expect.objectContaining({
                    source: 'queue',
                    templateName: queueName,
                    subject: null,
                    errorMarker: 'undeliverable:hard_bounce',
                    status: 'bounced'
                })
            ]);
        }
        const response = await router.request(`${path}/outbox:${id}`);
        expect(response.status).toBe(200);
        const { data } = await response.json();
        expect(JSON.stringify(data)).not.toContain(marked);
        expect(data.timeline).toEqual([
            { at: at(0).toISOString(), kind: 'created', detail: null },
            { at: at(1).toISOString(), kind: 'attempt', detail: 'suppressed:opt_out' },
            { at: at(2).toISOString(), kind: 'sent', detail: null },
            { at: at(3).toISOString(), kind: 'notice', detail: 'mailbox_full' }
        ]);
    });
});
