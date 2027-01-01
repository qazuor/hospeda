/**
 * @file brevo-delivery-notice-status.test.ts
 * @description HOS-3775 (AC-F7b-1.3/1.4/1.5) on the real database: a Brevo notice that enters
 * the webhook changes the status the admin outgoing-mail API answers for that mail, with the
 * time of the notice and our own reason code. The same notice twice is still one row.
 */
import { and, count, emailOutbox, eq, mailDeliveryEvents } from '@repo/db';
import { PermissionEnum, RoleEnum } from '@repo/schemas';
import { Hono } from 'hono';
import { afterEach, beforeEach, expect, it } from 'vitest';
import { createErrorHandler } from '../../../src/middlewares/response';
import { adminOutgoingMailRoutes } from '../../../src/routes/outgoing-mail';
import { _brevoWebhookHandler } from '../../../src/routes/webhooks/brevo';
import { createRouter } from '../../../src/utils/create-app';
import { env } from '../../../src/utils/env';
import { setupInsightsRouteDb, withInsightsRows } from '../billing-insights/insights-route-fixture';

setupInsightsRouteDb();

const SECRET = 'delivery-notice-status-secret';
const PATH = '/api/v1/admin/outgoing-mail';
const SENT_AT = new Date('2026-12-01T10:00:00.000Z');
const NOTICE_AT = new Date('2026-12-01T10:05:00.000Z');
/** What Brevo writes in `reason`; none of it may come out of the API. */
const PROVIDER_TEXT = 'see https://provider.example/private-detail';

const mutableEnv = env as { HOSPEDA_BREVO_WEBHOOK_SECRET?: string };
let previousSecret: string | undefined;
beforeEach(() => {
    previousSecret = mutableEnv.HOSPEDA_BREVO_WEBHOOK_SECRET;
    mutableEnv.HOSPEDA_BREVO_WEBHOOK_SECRET = SECRET;
});
afterEach(() => {
    mutableEnv.HOSPEDA_BREVO_WEBHOOK_SECRET = previousSecret;
});

const webhook = new Hono().post('/brevo/:token', _brevoWebhookHandler);

/** Sends one notice as Brevo does. */
function sendNotice(input: {
    readonly event: string;
    readonly recipient: string;
    readonly messageId: string;
    readonly reason?: string;
}) {
    return webhook.request(`/brevo/${SECRET}`, {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({
            event: input.event,
            email: input.recipient,
            'message-id': input.messageId,
            ts_event: NOTICE_AT.getTime() / 1000,
            ...(input.reason ? { reason: input.reason } : {})
        })
    });
}

/** The admin list of one address, as the panel reads it. */
async function readMails({ recipient }: { readonly recipient: string }) {
    const router = createRouter();
    router.onError(createErrorHandler());
    router.use('*', async (ctx, next) => {
        ctx.set('actor', {
            id: crypto.randomUUID(),
            roles: [RoleEnum.ADMIN],
            permissions: [PermissionEnum.ACCESS_API_ADMIN, PermissionEnum.DIRECT_EMAIL_VIEW]
        });
        await next();
    });
    router.route(PATH, adminOutgoingMailRoutes);
    const response = await router.request(`${PATH}?recipient=${recipient}`);
    expect(response.status).toBe(200);
    return (await response.json()).data.items;
}

/** A mail of the queue that Brevo already accepted. */
function acceptedMail() {
    const id = crypto.randomUUID();
    const recipient = `${id}@example.test`;
    return {
        recipient,
        messageId: `<${id}@brevo.test>`,
        row: {
            id,
            recipientEmail: recipient,
            template: 'billing.renewal-upcoming',
            dedupKey: id,
            payload: {},
            status: 'sent' as const,
            providerMessageId: `<${id}@brevo.test>`,
            createdAt: SENT_AT
        }
    };
}

it.each([
    { event: 'delivered', status: 'delivered', stored: 'delivered', reasonCode: null },
    { event: 'deferred', status: 'delayed', stored: 'deferred', reasonCode: 'temporary' },
    { event: 'soft_bounce', status: 'bounced', stored: 'soft_bounce', reasonCode: 'temporary' },
    { event: 'hard_bounce', status: 'bounced', stored: 'hard_bounce', reasonCode: 'temporary' },
    { event: 'invalid_email', status: 'bounced', stored: 'invalid_email', reasonCode: 'temporary' },
    { event: 'spam', status: 'bounced', stored: 'spam', reasonCode: 'temporary' },
    { event: 'complained', status: 'bounced', stored: 'spam', reasonCode: 'temporary' },
    { event: 'blocked', status: 'blocked', stored: 'blocked', reasonCode: 'temporary' },
    { event: 'error', status: 'failed', stored: 'error', reasonCode: 'temporary' }
])('a $event notice makes the panel read the mail as $status', async (notice) => {
    await withInsightsRows(async (tx) => {
        const { row, recipient, messageId } = acceptedMail();
        await tx.insert(emailOutbox).values(row);
        expect(await readMails({ recipient })).toEqual([
            expect.objectContaining({ status: 'sent', deliveryEvent: null, deliveryAt: null })
        ]);

        const response = await sendNotice({
            event: notice.event,
            recipient,
            messageId,
            reason: `try again later, ${PROVIDER_TEXT}`
        });

        expect(response.status).toBe(200);
        const mails = await readMails({ recipient });
        expect(mails).toEqual([
            expect.objectContaining({
                id: `outbox:${row.id}`,
                status: notice.status,
                deliveryEvent: notice.stored,
                deliveryAt: NOTICE_AT.toISOString(),
                deliveryReason: notice.reasonCode
            })
        ]);
        expect(JSON.stringify(mails)).not.toContain('provider.example');
    });
});

it('shows the state without a reason when Brevo sends none', async () => {
    await withInsightsRows(async (tx) => {
        const { row, recipient, messageId } = acceptedMail();
        await tx.insert(emailOutbox).values(row);

        await sendNotice({ event: 'blocked', recipient, messageId });

        expect(await readMails({ recipient })).toEqual([
            expect.objectContaining({ status: 'blocked', deliveryReason: null })
        ]);
    });
});

it('keeps one row and one mail when Brevo repeats a notice', async () => {
    await withInsightsRows(async (tx) => {
        const { row, recipient, messageId } = acceptedMail();
        await tx.insert(emailOutbox).values(row);

        const first = await sendNotice({ event: 'delivered', recipient, messageId });
        const repeated = await sendNotice({ event: 'delivered', recipient, messageId });

        expect([first.status, repeated.status]).toEqual([200, 200]);
        const [stored] = await tx
            .select({ total: count() })
            .from(mailDeliveryEvents)
            .where(
                and(
                    eq(mailDeliveryEvents.providerMessageId, messageId),
                    eq(mailDeliveryEvents.recipient, recipient)
                )
            );
        expect(stored?.total).toBe(1);
        expect(await readMails({ recipient })).toEqual([
            expect.objectContaining({ status: 'delivered' })
        ]);
    });
});
