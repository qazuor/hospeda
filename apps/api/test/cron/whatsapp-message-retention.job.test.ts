/**
 * whatsapp-message-retention cron (HOS-2185 T-027, spec 6.3, R-8): manifest
 * entry and file name, the cutoffs (31-day row deleted, 29-day kept), the
 * dry run, failure reporting, and that the `whatsapp_link` table is never
 * touched. The row deletes themselves run against a real database in
 * `packages/db/test/integration/whatsapp-*.integration.test.ts`.
 */

import { existsSync } from 'node:fs';
import { resolve } from 'node:path';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import type { CronJobContext } from '../../src/cron/types';

const mocks = vi.hoisted(() => ({
    inbound: vi.fn(),
    outbound: vi.fn(),
    codes: vi.fn(),
    actions: vi.fn(),
    historyMessages: vi.fn(),
    historyConversations: vi.fn(),
    linkMethod: vi.fn()
}));

vi.mock('@repo/db', async (importOriginal) => ({
    ...(await importOriginal<Record<string, unknown>>()),
    whatsappInboundMessageModel: { deleteOlderThan: mocks.inbound },
    whatsappOutboundMessageModel: { deleteOlderThan: mocks.outbound },
    whatsappLinkCodeModel: { deleteStale: mocks.codes },
    whatsappPendingActionModel: { deleteStale: mocks.actions },
    whatsappAssistantHistoryModel: {
        deleteMessagesOlderThan: mocks.historyMessages,
        deleteEmptyConversations: mocks.historyConversations
    },
    whatsappLinkModel: { revoke: mocks.linkMethod, createActive: mocks.linkMethod }
}));

import { whatsappMessageRetentionJob } from '../../src/cron/jobs/whatsapp-message-retention.job';
import { cronJobs } from '../../src/cron/registry';
import { CRON_SCHEDULES } from '../../src/cron/schedules.manifest';

const DAY = 86_400_000;
const STARTED_AT = new Date('2026-12-05T07:35:00.000Z');

function makeContext(overrides: Partial<CronJobContext> = {}): CronJobContext {
    return {
        logger: { info: vi.fn(), warn: vi.fn(), error: vi.fn(), debug: vi.fn() },
        startedAt: STARTED_AT,
        runId: 'run-test',
        correlationId: '00000000-0000-4000-8000-00000000c0de',
        dryRun: false,
        ...overrides
    };
}

describe('whatsappMessageRetentionJob', () => {
    beforeEach(() => {
        vi.clearAllMocks();
        mocks.inbound.mockResolvedValue(0);
        mocks.outbound.mockResolvedValue(0);
        mocks.codes.mockResolvedValue(0);
        mocks.actions.mockResolvedValue(0);
        mocks.historyMessages.mockResolvedValue(0);
        mocks.historyConversations.mockResolvedValue(0);
    });

    it('is in the manifest and the registry with the same schedule, in a file named after it', () => {
        const entry = CRON_SCHEDULES.find((job) => job.name === 'whatsapp-message-retention');

        expect(whatsappMessageRetentionJob.name).toBe('whatsapp-message-retention');
        expect(entry?.schedule).toBe(whatsappMessageRetentionJob.schedule);
        expect(entry?.category).toBe('system');
        expect(cronJobs).toContain(whatsappMessageRetentionJob);
        expect(whatsappMessageRetentionJob.enabled).toBe(true);
        expect(
            existsSync(resolve(__dirname, '../../src/cron/jobs/whatsapp-message-retention.job.ts'))
        ).toBe(true);
    });

    it('does not share its schedule with any other job', () => {
        const same = CRON_SCHEDULES.filter(
            (job) => job.schedule === whatsappMessageRetentionJob.schedule
        );

        expect(same).toHaveLength(1);
    });

    it('uses a 30-day cutoff for messages and a 1-day cutoff for codes and actions', async () => {
        // Act
        await whatsappMessageRetentionJob.handler(makeContext());

        // Assert
        const messageCutoff = new Date(STARTED_AT.getTime() - 30 * DAY);
        const stateCutoff = new Date(STARTED_AT.getTime() - DAY);
        expect(mocks.inbound).toHaveBeenCalledWith({ cutoff: messageCutoff });
        expect(mocks.outbound).toHaveBeenCalledWith({ cutoff: messageCutoff });
        expect(mocks.codes).toHaveBeenCalledWith({ cutoff: stateCutoff });
        expect(mocks.actions).toHaveBeenCalledWith({ cutoff: stateCutoff });
    });

    it('prunes the conversation history with the same 30-day cutoff, scoped to the assistant', async () => {
        // Act
        await whatsappMessageRetentionJob.handler(makeContext());

        // Assert: messages first, then the conversations they left empty
        const messageCutoff = new Date(STARTED_AT.getTime() - 30 * DAY);
        expect(mocks.historyMessages).toHaveBeenCalledWith({
            cutoff: messageCutoff,
            feature: 'whatsapp_assistant',
            channel: 'whatsapp'
        });
        expect(mocks.historyConversations).toHaveBeenCalledWith({
            cutoff: messageCutoff,
            feature: 'whatsapp_assistant'
        });
        const [messagesOrder] = mocks.historyMessages.mock.invocationCallOrder;
        const [conversationsOrder] = mocks.historyConversations.mock.invocationCallOrder;
        expect(messagesOrder).toBeLessThan(conversationsOrder as number);
    });

    it('never touches the link table and reports the counts', async () => {
        // Arrange
        mocks.inbound.mockResolvedValue(5);
        mocks.outbound.mockResolvedValue(4);
        mocks.codes.mockResolvedValue(3);
        mocks.actions.mockResolvedValue(2);
        mocks.historyMessages.mockResolvedValue(7);
        mocks.historyConversations.mockResolvedValue(1);

        // Act
        const result = await whatsappMessageRetentionJob.handler(makeContext());

        // Assert
        expect(mocks.linkMethod).not.toHaveBeenCalled();
        expect(result.success).toBe(true);
        expect(result.processed).toBe(22);
        expect(result.errors).toBe(0);
        expect(result.details).toMatchObject({
            dryRun: false,
            inboundDeleted: 5,
            outboundDeleted: 4,
            linkCodesDeleted: 3,
            pendingActionsDeleted: 2,
            historyMessagesDeleted: 7,
            historyConversationsDeleted: 1
        });
    });

    it('a dry run deletes nothing and reports the cutoffs', async () => {
        // Act
        const result = await whatsappMessageRetentionJob.handler(makeContext({ dryRun: true }));

        // Assert
        expect(mocks.inbound).not.toHaveBeenCalled();
        expect(mocks.outbound).not.toHaveBeenCalled();
        expect(mocks.codes).not.toHaveBeenCalled();
        expect(mocks.actions).not.toHaveBeenCalled();
        expect(mocks.historyMessages).not.toHaveBeenCalled();
        expect(mocks.historyConversations).not.toHaveBeenCalled();
        expect(result.success).toBe(true);
        expect(result.processed).toBe(0);
        expect(result.message).toContain('Dry run');
        expect(result.details).toMatchObject({
            dryRun: true,
            messageCutoff: new Date(STARTED_AT.getTime() - 30 * DAY).toISOString()
        });
    });

    it('reports a failure instead of throwing when the history delete fails', async () => {
        // Arrange
        mocks.historyMessages.mockRejectedValue(new Error('history down'));

        // Act
        const result = await whatsappMessageRetentionJob.handler(makeContext());

        // Assert
        expect(result.success).toBe(false);
        expect(result.message).toContain('history down');
    });

    it('reports a failure instead of throwing', async () => {
        // Arrange
        mocks.outbound.mockRejectedValue(new Error('db down'));

        // Act
        const result = await whatsappMessageRetentionJob.handler(makeContext());

        // Assert
        expect(result.success).toBe(false);
        expect(result.errors).toBe(1);
        expect(result.message).toContain('db down');
    });
});
