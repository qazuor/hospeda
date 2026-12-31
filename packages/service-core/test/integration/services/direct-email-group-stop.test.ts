/**
 * HOS-3831 (AC-F7b-16.9): an admin stops a group send, against real PostgreSQL. The email in
 * flight is proved in `direct-email-group-sender.test.ts`.
 */
import { directEmailMessages, directEmailRecipients, eq } from '@repo/db';
import { PermissionEnum, RoleEnum, ServiceErrorCode } from '@repo/schemas';
import { afterAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { DirectEmailGroupService } from '../../../src/services/direct-email/direct-email-group.service.js';
import { DirectEmailGroupSender } from '../../../src/services/direct-email/direct-email-group-sender.js';
import type { Actor } from '../../../src/types/index.js';
import { createGroupSend, messageOf, statusesOf } from './direct-email-group.fixtures.js';
import { closeServiceTestPool, getServiceTestDb } from './helpers.js';

const db = getServiceTestDb();
const NOW = new Date('2026-12-31T12:00:00.000Z');
const actor: Actor = {
    id: crypto.randomUUID(),
    roles: [RoleEnum.ADMIN],
    permissions: [PermissionEnum.DIRECT_EMAIL_SEND]
};
const service = new DirectEmailGroupService(
    {},
    {
        audienceService: { resolveAudience: vi.fn() },
        resolveFromEmail: () => 'from@example.test',
        now: () => NOW
    }
);

beforeEach(async () => {
    await db.delete(directEmailMessages);
});
afterAll(async () => {
    await db.delete(directEmailMessages);
    await closeServiceTestPool();
});

describe('stopping a group send against PostgreSQL', () => {
    it('leaves everybody who was waiting without the email, and no run resumes it', async () => {
        const { messageId } = await createGroupSend(2);

        const { data } = await service.stop(actor, { id: messageId });

        expect(data).toEqual({ groupStatus: 'stopped' });
        expect(await messageOf(messageId)).toMatchObject({
            groupStatus: 'stopped',
            stopReason: 'operator',
            finishedAt: NOW
        });
        expect(await statusesOf(messageId)).toEqual(['not_sent', 'not_sent']);
        const mailer = { send: vi.fn() };
        const run = await new DirectEmailGroupSender({}, { mailer, siteUrl: 'https://x' }).run();
        expect(run.endedBy).toBe('idle');
        expect(mailer.send).not.toHaveBeenCalled();
    });

    it('lets one of two clicks at once win', async () => {
        const { messageId } = await createGroupSend(1);

        const answers = await Promise.all([
            service.stop(actor, { id: messageId }),
            service.stop(actor, { id: messageId })
        ]);

        expect(answers.filter(({ data }) => data)).toHaveLength(1);
        expect(answers.find(({ error }) => error)?.error).toMatchObject({
            code: ServiceErrorCode.ALREADY_EXISTS,
            reason: 'DIRECT_EMAIL_GROUP_ALREADY_OVER'
        });
    });

    it('tells a finished send from an email to typed addresses, and changes neither', async () => {
        const { messageId } = await createGroupSend(1);
        await db
            .update(directEmailMessages)
            .set({ groupStatus: 'done' })
            .where(eq(directEmailMessages.id, messageId));

        const finished = await service.stop(actor, { id: messageId });
        await db
            .update(directEmailMessages)
            .set({ groupStatus: null, segmentKey: null })
            .where(eq(directEmailMessages.id, messageId));
        await db.update(directEmailRecipients).set({ status: 'sent' });
        const typed = await service.stop(actor, { id: messageId });
        const unknown = await service.stop(actor, { id: crypto.randomUUID() });

        expect(finished.error?.reason).toBe('DIRECT_EMAIL_GROUP_ALREADY_OVER');
        for (const { error } of [typed, unknown]) {
            expect(error).toMatchObject({
                code: ServiceErrorCode.NOT_FOUND,
                reason: 'DIRECT_EMAIL_NOT_FOUND'
            });
        }
        expect(await messageOf(messageId)).toMatchObject({ groupStatus: null, stopReason: null });
        expect(await statusesOf(messageId)).toEqual(['sent']);
    });
});
