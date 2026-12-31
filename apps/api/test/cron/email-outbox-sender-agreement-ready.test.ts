/**
 * HOS-4547 (AC-21.7): the registered sender really asks whether a queued readiness mail is still
 * true. A replaced, expired or withdrawn offer is suppressed, never sent.
 */
import { beforeEach, describe, expect, it, vi } from 'vitest';
import type { CronJobContext } from '../../src/cron/types';

const { current, gap, render, send, outbox } = vi.hoisted(() => ({
    current: vi.fn(),
    gap: vi.fn(),
    render: vi.fn(),
    send: vi.fn(),
    outbox: {
        recoverExpired: vi.fn(),
        claim: vi.fn(),
        markSent: vi.fn(),
        recordFailure: vi.fn(),
        markFailed: vi.fn(),
        getRecipientDeletedAt: vi.fn()
    }
}));

vi.mock('@repo/db', async () => {
    const { createDbMock } = await import('../helpers/mocks/db-mock');
    return { ...createDbMock(), emailOutboxModel: outbox };
});
vi.mock('@repo/service-core', async (importOriginal) => ({
    ...(await importOriginal<typeof import('@repo/service-core')>()),
    isAgreementReadyNoticeCurrent: current,
    hasAgreementReadyCoverageGap: gap
}));
vi.mock('@repo/notifications', async (importOriginal) => ({
    ...(await importOriginal<typeof import('@repo/notifications')>()),
    createEmailClient: () => ({}),
    BrevoEmailTransport: class {
        send = send;
    },
    createOutboxMailRenderer: () => render
}));
vi.mock('../../src/utils/e2e-mail-capture', () => ({
    resolveOutboxEmailClientConfig: () => ({ apiKey: 'test' })
}));
vi.mock('../../src/services/email-outbox/bounced-address-log', () => ({
    bouncedAddressLog: {
        hasHardBounce: async () => false,
        countSentByClassSince: async () => 0,
        recordEmailAttempt: async () => ({})
    }
}));

const { injectClock } = await import('../../src/utils/clock');
const { emailOutboxSenderJob } = await import('../../src/cron/jobs/email-outbox-sender.job');

const context = (): CronJobContext => ({
    logger: { info: vi.fn(), warn: vi.fn(), error: vi.fn(), debug: vi.fn() },
    startedAt: new Date('2026-10-07T12:00:00.000Z'),
    runId: 'run-ready',
    correlationId: '00000000-0000-4000-8000-000000000001',
    dryRun: false
});

const PAYLOAD = { agreementId: 'a', versionId: 'v' };

function queued(template: string) {
    outbox.claim.mockResolvedValue([
        {
            id: 'row-1',
            recipientUserId: null,
            recipientEmail: 'customer@example.test',
            template,
            payload: PAYLOAD,
            attempts: 0,
            correlationId: null
        }
    ]);
}

beforeEach(() => {
    vi.clearAllMocks();
    injectClock({ clock: { now: () => new Date('2026-10-07T12:00:00.000Z') } });
    outbox.recoverExpired.mockResolvedValue([]);
    outbox.markSent.mockResolvedValue(true);
    outbox.markFailed.mockResolvedValue(true);
    send.mockResolvedValue({ messageId: 'id' });
    render.mockResolvedValue({ subject: 'subject', react: null });
    gap.mockResolvedValue(false);
});

describe('email-outbox-sender and billing.agreement-ready', () => {
    it('suppresses the notice of an offer that stopped being answerable', async () => {
        queued('billing.agreement-ready');
        current.mockResolvedValue(false);

        await emailOutboxSenderJob.handler(context());

        expect(current).toHaveBeenCalledWith(expect.objectContaining({ payload: PAYLOAD }));
        expect(send).not.toHaveBeenCalled();
        expect(outbox.markFailed).toHaveBeenCalledWith(
            expect.objectContaining({ id: 'row-1', marker: 'suppressed:superseded' })
        );
    });

    it('sends the notice that is still true', async () => {
        queued('billing.agreement-ready');
        current.mockResolvedValue(true);

        await emailOutboxSenderJob.handler(context());

        expect(send).toHaveBeenCalledTimes(1);
        expect(outbox.markFailed).not.toHaveBeenCalled();
    });

    it.each([true, false])('renders with the coverage gap read at send time: %s', async (value) => {
        queued('billing.agreement-ready');
        current.mockResolvedValue(true);
        gap.mockResolvedValue(value);

        await emailOutboxSenderJob.handler(context());

        expect(gap).toHaveBeenCalledWith(
            expect.objectContaining({ payload: PAYLOAD, coverage: expect.any(Function) })
        );
        expect(render).toHaveBeenCalledWith({
            row: expect.objectContaining({
                payload: { ...PAYLOAD, previousTitleEnded: value }
            })
        });
    });

    it('never asks about another template', async () => {
        queued('billing.signup-declined');
        current.mockResolvedValue(false);

        await emailOutboxSenderJob.handler(context());

        expect(current).not.toHaveBeenCalled();
        expect(gap).not.toHaveBeenCalled();
        expect(send).toHaveBeenCalledTimes(1);
    });
});
