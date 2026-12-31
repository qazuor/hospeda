/**
 * HOS-3824 (AC-F7b-16.12): the race between the Brevo webhook and the group sender, with the
 * real route, engine, models and PostgreSQL. Only Brevo is fake.
 */
import {
    directEmailSuppressions,
    getDb,
    mailDeliveryEventModel,
    mailDeliveryEvents
} from '@repo/db';
import { DirectEmailGroupSender } from '@repo/service-core';
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { initApp } from '../../../src/app';
import { getDirectEmailMessageService } from '../../../src/routes/direct-email/_singletons';
import { validateApiEnv } from '../../../src/utils/env';
import { testDb } from '../../e2e/setup/test-database';
import {
    brevoIdOf,
    cleanGroupSends,
    createGroupSend,
    fakeBrevo,
    recipientsOf
} from '../direct-email-group.fixtures';

const TOKEN = `hos-3824-${crypto.randomUUID()}`;
const AT_SECONDS = 1_798_718_400;
let app: ReturnType<typeof initApp>;

beforeAll(async () => {
    process.env.HOSPEDA_BREVO_WEBHOOK_SECRET = TOKEN;
    await testDb.setup();
    validateApiEnv();
    app = initApp();
});
beforeEach(async () => {
    vi.restoreAllMocks();
    await cleanGroupSends();
});
afterAll(async () => {
    await cleanGroupSends();
    await testDb.teardown();
});

/** Brevo tells what happened with the email of an address, spelled its own way. */
const notify = async (event: string, email: string) => {
    const response = await app.request(`/api/v1/public/webhooks/brevo/${TOKEN}`, {
        method: 'POST',
        headers: { 'content-type': 'application/json', 'user-agent': 'vitest' },
        body: JSON.stringify({
            event,
            email: email.toUpperCase(),
            'message-id': brevoIdOf(email),
            ts_event: AT_SECONDS
        })
    });
    return response.status;
};

const engine = (
    mailer: ReturnType<typeof fakeBrevo>,
    messageService = getDirectEmailMessageService() as Pick<
        ReturnType<typeof getDirectEmailMessageService>,
        'applyProviderEvent'
    >
) => new DirectEmailGroupSender({}, { mailer, siteUrl: 'https://hospeda.test', messageService });

const onlyPerson = async (messageId: string) => {
    const [person] = await recipientsOf(messageId);
    if (!person) throw new Error('No person');
    return person;
};
const storedNotices = () => getDb().select().from(mailDeliveryEvents);
const suppressions = () => getDb().select().from(directEmailSuppressions);

/** A point two pieces of a test wait for. */
function gate() {
    let open: () => void = () => undefined;
    const opened = new Promise<void>((resolve) => {
        open = resolve;
    });
    return { open, opened };
}

describe('a notice of a group email against PostgreSQL', () => {
    it('ends on the person when it arrives before the id is saved', async () => {
        const messageId = await createGroupSend(1);
        const seen: unknown[] = [];
        const brevo = fakeBrevo(async (email) => {
            seen.push(await notify('delivered', email), (await onlyPerson(messageId)).status);
        });

        expect((await engine(brevo).run()).endedBy).toBe('done');

        // The webhook ended without finding anybody: the engine did the rest.
        expect(seen).toEqual([200, 'sending']);
        expect(await onlyPerson(messageId)).toMatchObject({
            status: 'delivered',
            deliveredAt: new Date(AT_SECONDS * 1_000)
        });
    });

    it('ends on the person when the id is saved while the webhook stores the notice', async () => {
        const messageId = await createGroupSend(1);
        const record = mailDeliveryEventModel.record.bind(mailDeliveryEventModel);
        const looked = gate();
        const engineEnded = gate();
        // The webhook looked and found nobody. The engine saves the id and ends before the
        // notice is committed, so only a look after that commit can find the person.
        vi.spyOn(mailDeliveryEventModel, 'record').mockImplementationOnce(async (input) => {
            looked.open();
            await engineEnded.opened;
            return record(input);
        });
        let webhook: Promise<number> = Promise.resolve(0);
        const brevo = fakeBrevo(async (email) => {
            webhook = notify('delivered', email);
            await looked.opened;
        });

        await engine(brevo).run();
        expect((await onlyPerson(messageId)).status).toBe('sent');
        expect(await storedNotices()).toEqual([]);
        engineEnded.open();

        expect(await webhook).toBe(200);
        expect((await onlyPerson(messageId)).status).toBe('delivered');
    });

    it('ends on the person when it arrives after the id is saved', async () => {
        const messageId = await createGroupSend(1);
        await engine(fakeBrevo()).run();
        const { email } = await onlyPerson(messageId);

        expect(await notify('delivered', email)).toBe(200);

        expect((await onlyPerson(messageId)).status).toBe('delivered');
        expect(await storedNotices()).toEqual([]);
    });

    it('suppresses the address of an early hard bounce, and repeating it changes nothing', async () => {
        const messageId = await createGroupSend(1);
        await engine(fakeBrevo((email) => notify('hard_bounce', email))).run();
        const bounced = await onlyPerson(messageId);

        expect(bounced.status).toBe('bounced');
        expect(await suppressions()).toMatchObject([
            { email: bounced.email, reason: 'hard_bounce' }
        ]);

        expect(await notify('hard_bounce', bounced.email)).toBe(200);
        expect(await notify('delivered', bounced.email)).toBe(200);
        expect((await engine(fakeBrevo()).run()).endedBy).toBe('idle');

        expect(await onlyPerson(messageId)).toEqual(bounced);
        expect(await suppressions()).toHaveLength(1);
    });

    it('applies on a later run, without an active send, what the last batch left', async () => {
        const messageId = await createGroupSend(1);
        const brevo = fakeBrevo((email) => notify('hard_bounce', email));
        const broken = { applyProviderEvent: vi.fn().mockRejectedValue(new Error('down')) };

        expect(await engine(brevo, broken).run()).toMatchObject({
            endedBy: 'done',
            results: { accepted: 1 }
        });
        expect((await onlyPerson(messageId)).status).toBe('sent');

        expect((await engine(brevo).run()).endedBy).toBe('idle');
        expect((await onlyPerson(messageId)).status).toBe('bounced');
        expect(await suppressions()).toHaveLength(1);
    });
});
