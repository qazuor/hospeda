/**
 * @file brevo-transactional-delivery.test.ts
 * @description HOS-3775 (AC-F7b-1.3/1.4/1.5): every Brevo notice of a transactional
 * mail becomes one `mail_delivery_event` row with our own reason code, a redelivery
 * does not create another row, the provider's free-text reason never reaches the
 * database or the log, a database failure answers 503, and a mail the direct email
 * reader already matched is not recorded twice.
 */
import { Hono } from 'hono';
import { beforeEach, describe, expect, it, vi } from 'vitest';

const mocks = vi.hoisted(() => ({
    record: vi.fn(),
    applyProviderEvent: vi.fn(),
    processBrevoWebhookEvent: vi.fn(),
    recordBounce: vi.fn()
}));

vi.mock('../../../src/utils/env', () => ({
    env: { HOSPEDA_BREVO_WEBHOOK_SECRET: 'test-secret' }
}));
vi.mock('../../../src/utils/create-app', () => ({ createRouter: () => new Hono() }));
vi.mock('../../../src/middlewares/rate-limit', () => ({
    createPerRouteRateLimitMiddleware: () => async (_c: unknown, next: () => Promise<void>) =>
        next()
}));
vi.mock('../../../src/utils/logger', () => ({
    apiLogger: { warn: vi.fn(), info: vi.fn(), error: vi.fn(), debug: vi.fn() }
}));
vi.mock('../../../src/lib/email-open-analytics', () => ({ captureEmailOpen: vi.fn() }));
vi.mock('@repo/db', async () => {
    // Same inventory the global setup uses (brevo.ts pulls @repo/notifications,
    // whose modules read the outbox markers from here at scope), with the
    // delivery-notice model under test swapped in.
    const { createDbMock } = await import('../../helpers/mocks/db-mock');
    return {
        ...createDbMock(),
        notificationLogModel: {},
        mailDeliveryEventModel: { record: mocks.record }
    };
});
vi.mock('@repo/notifications', async (importOriginal) => ({
    ...(await importOriginal<typeof import('@repo/notifications')>()),
    recordProviderHardBounce: mocks.recordBounce
}));
vi.mock('../../../src/routes/direct-email/_singletons', () => ({
    getDirectEmailMessageService: () => ({ applyProviderEvent: mocks.applyProviderEvent })
}));
vi.mock('@repo/service-core', async (importOriginal) => {
    const original = await importOriginal<typeof import('@repo/service-core')>();
    return {
        ...original,
        NewsletterTrackingService: class {
            processBrevoWebhookEvent = mocks.processBrevoWebhookEvent;
        }
    };
});

import { _brevoWebhookHandler } from '../../../src/routes/webhooks/brevo';
import {
    ACCEPTED_NOTICE_EVENTS,
    classifyDeliveryReason,
    parseNoticeTime,
    recordTransactionalDelivery
} from '../../../src/routes/webhooks/brevo-transactional-delivery';
import { apiLogger } from '../../../src/utils/logger';

const app = new Hono().post('/brevo/:token', _brevoWebhookHandler);

const post = (body: unknown) =>
    app.request('/brevo/test-secret', {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify(body)
    });

const at = new Date('2026-12-01T10:00:00.000Z');
const event = (name: string, extra: Record<string, unknown> = {}) => ({
    event: name,
    email: 'payer@example.com',
    'message-id': '<tx-1@brevo>',
    ts_event: 1_764_578_400,
    ...extra
});

beforeEach(() => {
    mocks.record.mockReset();
    mocks.record.mockResolvedValue({ inserted: true });
    mocks.applyProviderEvent.mockReset();
    mocks.applyProviderEvent.mockResolvedValue({ matched: false });
    mocks.processBrevoWebhookEvent.mockReset();
    mocks.processBrevoWebhookEvent.mockResolvedValue({ data: {} });
    mocks.recordBounce.mockReset();
    mocks.recordBounce.mockResolvedValue({ inserted: true, idempotencyKey: 'k' });
    vi.mocked(apiLogger.warn).mockClear();
    vi.mocked(apiLogger.info).mockClear();
    vi.mocked(apiLogger.error).mockClear();
});

describe('classifyDeliveryReason', () => {
    it.each([
        ['mailbox full: user has exhausted their storage quota', 'mailbox_full'],
        ['550 user unknown', 'mailbox_not_found'],
        ['address does not exist', 'mailbox_not_found'],
        ['blocked as spam by the provider policy', 'rejected_as_spam'],
        ['DNS lookup failed for the domain', 'domain_problem'],
        ['greylisted, please try again later', 'temporary'],
        ['421 service busy', 'temporary']
    ] as const)('classifies "%s" as %s', (reason, code) => {
        expect(classifyDeliveryReason(reason)).toBe(code);
    });

    it('answers unknown for text nothing explains and null without text', () => {
        expect(classifyDeliveryReason('7f3a-undisclosed-marker')).toBe('unknown');
        expect(classifyDeliveryReason('   ')).toBe(null);
        expect(classifyDeliveryReason(undefined)).toBe(null);
        expect(classifyDeliveryReason(null)).toBe(null);
    });

    // Order decides these: a phrase that names the mailbox wins over the temporary and
    // domain words, and those win over the phrases that only say "not found".
    it.each([
        [
            'Host or domain name not found. Name service error for name=foo.com type=MX',
            'domain_problem'
        ],
        ['550 5.1.2 domain does not exist', 'domain_problem'],
        ['NXDOMAIN: host not found', 'domain_problem'],
        ['450 Requested mail action not taken: mailbox unavailable', 'temporary'],
        ['450 4.2.0 <ana@x.com>: mailbox unavailable, try again later', 'temporary'],
        [
            '550 5.1.1 <ana@midomain.com>: Recipient address rejected: User unknown in relay recipient table',
            'mailbox_not_found'
        ],
        ['550 5.1.1 <later@example.com> user unknown', 'mailbox_not_found'],
        ['550 mailbox unavailable', 'mailbox_not_found']
    ] as const)('resolves the overlapping words of "%s" as %s', (reason, code) => {
        expect(classifyDeliveryReason(reason)).toBe(code);
    });

    it('never lets the words of an address decide the code', () => {
        expect(classifyDeliveryReason('<later@example.com> rejected')).toBe('unknown');
        expect(classifyDeliveryReason('<ana@relay.example.com> rejected')).toBe('unknown');
    });
});

describe('parseNoticeTime', () => {
    it('reads the ISO date, the ts_event seconds and refuses to invent one', () => {
        expect(parseNoticeTime({ date: '2026-12-01T10:00:00Z' })?.toISOString()).toBe(
            '2026-12-01T10:00:00.000Z'
        );
        expect(parseNoticeTime({ ts_event: 1_796_119_200 })?.getTime()).toBe(
            new Date('2026-12-01T10:00:00.000Z').getTime()
        );
        expect(parseNoticeTime({ ts: 1_796_119_200 })).not.toBe(null);
        expect(parseNoticeTime({})).toBe(null);
        expect(parseNoticeTime({ date: 'not a date' })).toBe(null);
    });

    // Brevo sends `date` in the server's CET/CEST wall clock WITHOUT a zone
    // marker and `ts_event` in unix seconds that are always UTC (HOS-3775
    // review round 2, I1). A JS `Date` parses the zone-less `date` with the
    // machine's own offset, so when both fields arrive the UTC seconds must
    // win and `date` is only a fallback.
    it('prefers ts_event over the zone-less date when both arrive', () => {
        expect(
            parseNoticeTime({ date: '2026-12-01 11:00:00', ts_event: 1_796_119_200 })?.toISOString()
        ).toBe('2026-12-01T10:00:00.000Z');
    });

    it('still falls back to the date when the notice carries no seconds field', () => {
        expect(
            parseNoticeTime({ date: '2026-12-01T10:00:00Z', ts: undefined })?.toISOString()
        ).toBe('2026-12-01T10:00:00.000Z');
    });
});

describe('recordTransactionalDelivery', () => {
    it.each([
        ['delivered', 'delivered', 'nothing to explain here', 'unknown'],
        ['blocked', 'blocked', undefined, null],
        ['soft_bounce', 'soft_bounce', 'Mailbox is full: over quota', 'mailbox_full'],
        ['hard_bounce', 'hard_bounce', '550 user unknown', 'mailbox_not_found'],
        ['invalid_email', 'invalid_email', undefined, null],
        ['deferred', 'deferred', 'greylisted, please try again later', 'temporary'],
        ['error', 'error', 'DNS lookup failed for the domain', 'domain_problem'],
        ['spam', 'spam', 'marked as spam by the provider policy', 'rejected_as_spam'],
        ['complained', 'spam', undefined, null]
    ] as const)('records %s as %s with the reason code %s', async (eventType, stored, reason, reasonCode) => {
        // Act
        const outcome = await recordTransactionalDelivery({
            eventType,
            email: 'payer@example.com',
            messageId: '<tx-1@brevo>',
            reason,
            at
        });

        // Assert
        expect(outcome).toBe('recorded');
        expect(mocks.record).toHaveBeenCalledWith({
            provider: 'brevo',
            providerMessageId: '<tx-1@brevo>',
            recipient: 'payer@example.com',
            event: stored,
            reasonCode,
            occurredAt: at
        });
    });

    it.each([
        'opened',
        'unique_opened',
        'click',
        'unsubscribed'
    ])('ignores %s: opens and clicks are not delivery notices', async (eventType) => {
        const outcome = await recordTransactionalDelivery({
            eventType,
            email: 'payer@example.com',
            messageId: '<tx-1@brevo>',
            reason: undefined,
            at
        });
        expect(outcome).toBe('ignored');
        expect(mocks.record).not.toHaveBeenCalled();
    });

    it.each([
        [
            'without message-id',
            {
                eventType: 'delivered',
                email: 'payer@example.com',
                messageId: undefined,
                reason: undefined,
                at
            }
        ],
        [
            'without a time',
            {
                eventType: 'delivered',
                email: 'payer@example.com',
                messageId: '<tx-1@brevo>',
                reason: undefined,
                at: null
            }
        ],
        [
            'with a malformed address',
            {
                eventType: 'delivered',
                email: 'not-an-address',
                messageId: '<tx-1@brevo>',
                reason: undefined,
                at
            }
        ]
    ])('answers invalid for %s without touching the database or inventing a time', async (_label, input) => {
        const outcome = await recordTransactionalDelivery(input);
        expect(outcome).toBe('invalid');
        expect(mocks.record).not.toHaveBeenCalled();
        expect(apiLogger.warn).toHaveBeenCalledTimes(1);
    });

    it('answers write_failed when the write throws', async () => {
        mocks.record.mockRejectedValueOnce(new Error('connection refused'));
        const outcome = await recordTransactionalDelivery({
            eventType: 'delivered',
            email: 'payer@example.com',
            messageId: '<tx-1@brevo>',
            reason: undefined,
            at
        });
        expect(outcome).toBe('write_failed');
        expect(apiLogger.error).toHaveBeenCalledTimes(1);
    });

    it('never logs the address, the reason or anything of the notice payload', async () => {
        // Arrange
        const reason =
            'blocked as spam by the provider policy, see https://brevo.example/report?id=7f3a, reply to staff@corp.example, ticket 9-S3CR3T-9';

        // Act
        await recordTransactionalDelivery({
            eventType: 'delivered',
            email: 'payer@example.com',
            messageId: '<tx-1@brevo>',
            reason,
            at
        });

        // Assert: the write keeps the code only; the log carries kinds, never the payload.
        expect(mocks.record).toHaveBeenCalledWith(expect.not.objectContaining({ reason }));
        const logged = JSON.stringify([
            vi.mocked(apiLogger.info).mock.calls,
            vi.mocked(apiLogger.warn).mock.calls,
            vi.mocked(apiLogger.error).mock.calls
        ]);
        expect(logged).not.toContain('brevo.example');
        expect(logged).not.toContain('staff@corp.example');
        expect(logged).not.toContain('S3CR3T');
        expect(logged).not.toContain('payer@');
    });
});

describe('AC-F7b-1.3/1.4: the webhook records the notice', () => {
    it('records delivered and keeps forwarding it to the newsletter tracker', async () => {
        const res = await post(event('delivered', { reason: 'nothing to explain here' }));
        expect(res.status).toBe(200);
        expect(mocks.record).toHaveBeenCalledTimes(1);
        expect(mocks.processBrevoWebhookEvent).toHaveBeenCalledTimes(1);
    });

    it('records blocked and does NOT forward it to the newsletter tracker', async () => {
        const res = await post(event('blocked'));
        expect(res.status).toBe(200);
        expect(mocks.record).toHaveBeenCalledTimes(1);
        expect(mocks.processBrevoWebhookEvent).not.toHaveBeenCalled();
    });

    it('answers 503 when the notice write fails', async () => {
        mocks.record.mockRejectedValueOnce(new Error('deadlock detected'));
        const res = await post(event('deferred'));
        expect(res.status).toBe(503);
        expect(mocks.processBrevoWebhookEvent).not.toHaveBeenCalled();
    });

    it('answers 200 without a write for a notice without message-id', async () => {
        const res = await post(event('delivered', { 'message-id': undefined }));
        expect(res.status).toBe(200);
        expect(mocks.record).not.toHaveBeenCalled();
    });

    it('does not record a mail the direct email reader matched', async () => {
        mocks.applyProviderEvent.mockResolvedValue({ matched: true });
        const res = await post(event('delivered'));
        expect(res.status).toBe(200);
        expect(mocks.record).not.toHaveBeenCalled();
    });

    it('leaves a redelivery to the unique index: the same notice reaches the same fields twice', async () => {
        // Arrange
        const notice = event('delivered', { ts_event: 1_764_578_400 });

        // Act: Brevo redelivers the same notice.
        const first = await post(notice);
        const second = await post(notice);

        // Assert: both calls went to the model with identical fields, which is what the
        // unique index deduplicates (mail_delivery_event_notice_uidx).
        expect(first.status).toBe(200);
        expect(second.status).toBe(200);
        expect(mocks.record).toHaveBeenCalledTimes(2);
        expect(JSON.stringify(mocks.record.mock.calls[0])).toBe(
            JSON.stringify(mocks.record.mock.calls[1])
        );
    });

    it('stores an out-of-order arrival: the late deferred keeps its own earlier time', async () => {
        // Act: delivered arrives first, the deferred of an earlier instant arrives late.
        await post(event('delivered', { ts_event: 2_000_000_000 }));
        await post(event('deferred', { ts_event: 1_999_999_000 }));

        // Assert: two rows, each with its own occurredAt, so the last-notice rule can
        // pick by the event's own time.
        const times = (mocks.record.mock.calls as Array<Array<{ occurredAt: Date }>>).map((call) =>
            call[0]?.occurredAt.getTime()
        );
        expect(times).toEqual([2_000_000_000_000, 1_999_999_000_000]);
        expect(mocks.record).toHaveBeenCalledTimes(2);
    });

    it('turns a reason full of links, addresses and codes into a code only', async () => {
        const res = await post(
            event('blocked', {
                reason: 'blocked as spam by the provider policy, see https://brevo.example/report?id=7f3a, reply to staff@corp.example, ticket 9-S3CR3T-9'
            })
        );
        expect(res.status).toBe(200);
        const call = (mocks.record.mock.calls[0]?.[0] ?? null) as {
            reasonCode: string;
        } | null;
        expect(call?.reasonCode).toBe('rejected_as_spam');
        expect(ACCEPTED_NOTICE_EVENTS.has('blocked')).toBe(true);
        const logged = JSON.stringify([
            vi.mocked(apiLogger.info).mock.calls,
            vi.mocked(apiLogger.warn).mock.calls,
            vi.mocked(apiLogger.error).mock.calls
        ]);
        expect(logged).not.toContain('brevo.example');
        expect(logged).not.toContain('staff@corp.example');
        expect(logged).not.toContain('S3CR3T');
    });
});
