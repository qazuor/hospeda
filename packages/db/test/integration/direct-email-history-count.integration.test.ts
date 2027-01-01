/**
 * HOS-4606: how many people each direct email reached, in the history, against real PostgreSQL.
 * A mocked database cannot see it: the mistake was in how the SQL names the columns.
 */
import { afterAll, beforeEach, describe, expect, it } from 'vitest';
import { setDb } from '../../src/client.ts';
import { DirectEmailMessageModel } from '../../src/models/direct-email/directEmailMessage.model.ts';
import { directEmailMessages } from '../../src/schemas/direct-email/direct_email_message.dbschema.ts';
import { createGroupSend } from './direct-email-group.fixtures.ts';
import { closeTestPool, getTestDb } from './helpers.ts';

const db = getTestDb();
const model = new DirectEmailMessageModel();

beforeEach(async () => {
    setDb(db);
    await db.delete(directEmailMessages);
});
afterAll(async () => {
    await db.delete(directEmailMessages);
    await closeTestPool();
});

describe('direct email history', () => {
    it('counts the recipients of each message, and only its own', async () => {
        const two = await createGroupSend({ people: 2, status: 'done' });
        const none = await createGroupSend({ people: 0, status: 'done' });
        const three = await createGroupSend({ people: 3, status: 'done' });

        const { items, total } = await model.findPageWithRecipientCount({ page: 1, pageSize: 10 });

        expect(total).toBe(3);
        expect(new Map(items.map((item) => [item.id, item.recipientCount]))).toEqual(
            new Map([
                [two, 2],
                [none, 0],
                [three, 3]
            ])
        );
    });
});
