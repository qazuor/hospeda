/**
 * HOS-3827 (AC-F7b-16.6): how many people of the active group send still wait, against real
 * PostgreSQL.
 */
import { afterAll, beforeEach, describe, expect, it } from 'vitest';
import { setDb } from '../../src/client.ts';
import { directEmailGroupSendModel as model } from '../../src/models/direct-email/directEmailGroupSend.model.ts';
import { DirectEmailRecipientModel } from '../../src/models/direct-email/directEmailRecipient.model.ts';
import { directEmailMessages } from '../../src/schemas/direct-email/direct_email_message.dbschema.ts';
import { directEmailRecipients } from '../../src/schemas/direct-email/direct_email_recipient.dbschema.ts';
import { createGroupSend } from './direct-email-group.fixtures.ts';
import { closeTestPool, getTestDb } from './helpers.ts';

const NOW = new Date('2026-12-20T12:00:00.000Z');
const db = getTestDb();
const recipients = new DirectEmailRecipientModel();

beforeEach(async () => {
    setDb(db);
    await db.delete(directEmailMessages);
});
afterAll(async () => {
    await db.delete(directEmailMessages);
    await closeTestPool();
});

describe('countGroupWaiting', () => {
    it('counts who waits in the active send only', async () => {
        expect(await recipients.countGroupWaiting()).toBe(0);
        const active = await createGroupSend({ people: 3 });
        await db.insert(directEmailRecipients).values({
            messageId: active,
            email: 'sent@example.test',
            optOutToken: crypto.randomUUID(),
            status: 'sent'
        });
        await createGroupSend({ people: 2, status: 'done' });

        expect(await recipients.countGroupWaiting()).toBe(3);
        await model.acquire({ owner: 'a', leaseMs: 1_000, now: NOW });
        expect(await recipients.countGroupWaiting()).toBe(3);
        await model.stop({ messageId: active, reason: 'operator' });
        expect(await recipients.countGroupWaiting()).toBe(0);
    });
});
