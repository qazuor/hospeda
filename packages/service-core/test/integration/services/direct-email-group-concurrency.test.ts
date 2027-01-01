/**
 * HOS-3822 (AC-F7b-16.3, 16.4, 16.6, 16.7): freezing a group send against real PostgreSQL, with
 * two requests at once on their own connections.
 */
import {
    asc,
    DirectEmailMessageModel,
    directEmailMessages,
    directEmailRecipients,
    directEmailSuppressions,
    eq,
    newsletterSubscribers,
    users
} from '@repo/db';
import {
    DirectEmailSuppressionReasonEnum,
    NewsletterSubscriberStatusEnum,
    PermissionEnum,
    RoleEnum,
    ServiceErrorCode
} from '@repo/schemas';
import { afterAll, beforeEach, describe, expect, it, vi } from 'vitest';
import {
    type DirectEmailAudience,
    DirectEmailAudienceService
} from '../../../src/services/direct-email/direct-email-audience.service.js';
import { DirectEmailGroupService } from '../../../src/services/direct-email/direct-email-group.service.js';
import type { Actor } from '../../../src/types/index.js';
import { extractPostgresErrorCause } from '../../../src/utils/postgres-error-cause.js';
import {
    closeServiceTestPool,
    getServiceTestDb,
    getServiceTestPool,
    seedAccommodation,
    withServiceTestTransaction
} from './helpers.js';

const SEGMENT = 'accommodation_published' as const;
const REVISION = 'a'.repeat(64);
const KEY_INDEX = 'direct_email_message_idempotency_key_uidx';
const ACTIVE_INDEX = 'direct_email_message_active_group_uidx';
const db = getServiceTestDb();
let actor: Actor;

/** Only one group send can be active: each test starts without any. */
beforeEach(async () => {
    await db.delete(directEmailMessages);
    const email = `hos-3822-${crypto.randomUUID()}@example.test`;
    const [user] = await db.insert(users).values({ email }).returning({ id: users.id });
    actor = {
        id: user?.id as string,
        email,
        roles: [RoleEnum.ADMIN],
        permissions: [PermissionEnum.DIRECT_EMAIL_SEND, PermissionEnum.DIRECT_EMAIL_VIEW]
    };
});
afterAll(async () => {
    await db.delete(directEmailMessages);
    await closeServiceTestPool();
});

const audienceOf = (people: number): DirectEmailAudience => ({
    recipients: Array.from({ length: people }, (_, i) => ({
        userId: crypto.randomUUID(),
        email: `p${i}@example.test`
    })),
    excluded: {} as DirectEmailAudience['excluded'],
    revision: REVISION
});

const request = (people: number, idempotencyKey: string = crypto.randomUUID()) => ({
    segment: SEGMENT,
    subject: 'Asunto',
    bodyJson: { type: 'doc' as const, content: [{ type: 'text', text: 'Hola' }] },
    expectedCount: people,
    audienceRevision: REVISION,
    idempotencyKey
});

/** A service whose requests all look at the key before any of them writes. */
function build(input: { readonly audience: DirectEmailAudience; readonly together?: number }) {
    const messageModel = new DirectEmailMessageModel();
    const create = vi.spyOn(messageModel, 'createGroupSend');
    let release: () => void = () => undefined;
    const everybodyLooked = new Promise<void>((resolve) => {
        release = resolve;
    });
    let waiting = 0;
    const service = new DirectEmailGroupService(
        {},
        {
            audienceService: {
                resolveAudience: async () => {
                    waiting += 1;
                    if (waiting >= (input.together ?? 1)) release();
                    await everybodyLooked;
                    return input.audience;
                }
            },
            resolveFromEmail: () => 'from@example.test',
            messageModel
        }
    );
    /** Constraint each refused insert collided with. */
    const collisions = async () =>
        (await Promise.allSettled(create.mock.results.map(({ value }) => value))).flatMap(
            (result) =>
                result.status === 'rejected'
                    ? [extractPostgresErrorCause(result.reason)?.constraint]
                    : []
        );
    return { service, create, collisions };
}

const messages = () => db.select().from(directEmailMessages);
const recipients = () =>
    db.select().from(directEmailRecipients).orderBy(asc(directEmailRecipients.email));

/** PostgreSQL checks the indexes from the oldest: recreating one makes it the last. */
async function recreateLast(index: string): Promise<void> {
    const pool = getServiceTestPool();
    const { rows } = await pool.query<{ indexdef: string }>(
        'SELECT indexdef FROM pg_indexes WHERE indexname = $1',
        [index]
    );
    if (!rows[0]) throw new Error(`No index ${index}`);
    await pool.query(`DROP INDEX "${index}"`);
    await pool.query(rows[0].indexdef);
}

describe('group send against PostgreSQL', () => {
    it.each([
        ['the index of the key', KEY_INDEX, ACTIVE_INDEX],
        ['the index of the active send', ACTIVE_INDEX, KEY_INDEX]
    ])('creates one send for two identical requests that collide on %s', async (_case, hit, last) => {
        await recreateLast(last);
        const { service, create, collisions } = build({ audience: audienceOf(3), together: 2 });
        const input = request(3);

        const results = await Promise.all([
            service.enqueue(actor, input),
            service.enqueue(actor, input)
        ]);

        expect(create).toHaveBeenCalledTimes(2);
        expect(await collisions()).toEqual([hit]);
        const [message, ...others] = await messages();
        expect(others).toEqual([]);
        for (const { data } of results) {
            expect(data).toMatchObject({ messageId: message?.id, total: 3 });
        }
        expect(results.map(({ data }) => data?.isReplay).sort()).toEqual([false, true]);
        expect(await recipients()).toHaveLength(3);
    });

    it('keeps one of two different sends confirmed at once', async () => {
        const { service, create } = build({ audience: audienceOf(2), together: 2 });

        const results = await Promise.all([
            service.enqueue(actor, request(2)),
            service.enqueue(actor, request(2))
        ]);

        expect(create).toHaveBeenCalledTimes(2);
        expect(results.filter(({ data }) => data)).toHaveLength(1);
        const refused = results.find(({ error }) => error)?.error;
        expect(refused?.code).toBe(ServiceErrorCode.ALREADY_EXISTS);
        expect(refused?.reason).toBe('DIRECT_EMAIL_GROUP_IN_PROGRESS');
        expect(await messages()).toHaveLength(1);
        expect(await recipients()).toHaveLength(2);
    });

    it('freezes a list longer than one batch, one token per person', async () => {
        const { service } = build({ audience: audienceOf(1001) });

        const { data } = await service.enqueue(actor, request(1001));

        expect(data?.total).toBe(1001);
        expect((await messages())[0]).toMatchObject({
            groupStatus: 'queued',
            segmentKey: SEGMENT,
            audienceTotal: 1001,
            fromName: 'Hospeda',
            replyToEmail: actor.email,
            lockedBy: null
        });
        const rows = await recipients();
        expect(new Set(rows.map(({ optOutToken }) => optOutToken)).size).toBe(1001);
        expect(new Set(rows.map(({ userId }) => userId)).size).toBe(1001);
        expect(new Set(rows.map(({ status }) => status))).toEqual(new Set(['pending']));
    });

    it('answers a retry with the stored send, whatever order jsonb gives the body', async () => {
        const { service } = build({ audience: audienceOf(1) });
        const input = request(1);
        const first = await service.enqueue(actor, input);

        const retry = await service.enqueue(actor, input);
        const changed = await service.enqueue(actor, {
            ...input,
            bodyJson: { type: 'doc', content: [{ type: 'text', text: 'Chau' }] }
        });

        expect(first.data?.isReplay).toBe(false);
        expect(retry.data).toEqual({ ...first.data, isReplay: true });
        expect(changed.error?.reason).toBe('DIRECT_EMAIL_IDEMPOTENCY_KEY_CONFLICT');
        expect(await messages()).toHaveLength(1);
    });

    it('leaves nothing behind when a recipient cannot be written, and quotes nobody', async () => {
        const audience = audienceOf(501);
        const last = { userId: crypto.randomUUID(), email: 'p0@example.test' };
        const { service, create } = build({
            audience: { ...audience, recipients: [...audience.recipients.slice(0, 500), last] }
        });

        const { error } = await service.enqueue(actor, request(501));

        expect(error?.code).toBe(ServiceErrorCode.INTERNAL_ERROR);
        expect(await messages()).toEqual([]);
        const [failure] = await Promise.allSettled(create.mock.results.map(({ value }) => value));
        const reason = failure?.status === 'rejected' ? failure.reason : undefined;
        expect(extractPostgresErrorCause(reason)?.constraint).toBe(
            'direct_email_recipient_message_email_uidx'
        );
        expect(
            `${reason?.message} ${reason?.cause?.message} ${JSON.stringify(reason)}`
        ).not.toContain('@example.test');
    });

    it("refuses inside a caller's transaction without breaking it", async () => {
        await build({ audience: audienceOf(1) }).service.enqueue(actor, request(1));
        const { service } = build({ audience: audienceOf(1) });

        await withServiceTestTransaction(async (tx) => {
            await expect(service.enqueue(actor, request(1), { tx })).rejects.toMatchObject({
                reason: 'DIRECT_EMAIL_GROUP_IN_PROGRESS'
            });
            expect(await tx.select().from(directEmailMessages)).toHaveLength(1);
        });
    });

    it('freezes exactly the people of the preview: no demo, service or opted-out account', async () => {
        const audienceService = new DirectEmailAudienceService(
            {},
            { fingerprintAddress: ({ address }) => address.slice(0, 64) }
        );
        const service = new DirectEmailGroupService(
            {},
            { audienceService, resolveFromEmail: () => 'from@example.test' }
        );
        await withServiceTestTransaction(async (tx) => {
            const member = async (values: Partial<typeof users.$inferInsert> = {}) => {
                const { userId } = await seedAccommodation(tx);
                const email = `${userId}@example.test`;
                await tx
                    .update(users)
                    .set({ email, emailVerified: true, ...values })
                    .where(eq(users.id, userId));
                return { userId, email };
            };
            const plain = await member();
            const offNewsletter = await member();
            await tx.insert(newsletterSubscribers).values({
                ...offNewsletter,
                status: NewsletterSubscriberStatusEnum.UNSUBSCRIBED
            });
            const left = [
                await member({ isSandboxAccount: true }),
                await member({ isSystemAccount: true }),
                await member()
            ];
            await tx.insert(directEmailSuppressions).values({
                email: left[2]?.email as string,
                reason: DirectEmailSuppressionReasonEnum.OPT_OUT
            });
            const preview = (
                await audienceService.previewAudience(actor, { segment: SEGMENT }, { tx })
            ).data;
            if (!preview) throw new Error('No preview');

            const { data } = await service.enqueue(
                actor,
                {
                    ...request(preview.recipientCount),
                    audienceRevision: preview.audienceRevision
                },
                { tx }
            );

            const frozen = (
                await tx
                    .select({
                        userId: directEmailRecipients.userId,
                        email: directEmailRecipients.email
                    })
                    .from(directEmailRecipients)
                    .where(eq(directEmailRecipients.messageId, data?.messageId as string))
            ).map(({ userId }) => userId);
            expect(frozen).toHaveLength(preview.recipientCount);
            expect(frozen).toEqual(expect.arrayContaining([plain.userId, offNewsletter.userId]));
            for (const { userId } of left) expect(frozen).not.toContain(userId);
        });
    });
});
