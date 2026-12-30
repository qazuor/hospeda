/**
 * HOS-55 U13.10 — a new inquiry to a listing that is being retired, and support or a side acting on
 * a conversation while it is joined or by the id it had, in both orders, against PostgreSQL.
 */
import { accommodations, ConversationModel, eq, messages } from '@repo/db';
import { ConversationStatusEnum, PermissionEnum, PublicationStatusEnum } from '@repo/schemas';
import { afterAll, afterEach, describe, expect, it } from 'vitest';
import {
    ConversationService,
    type VerificationEmailPayload
} from '../../../src/services/conversation/conversation.service';
import { createLoggerMock } from '../../utils/modelMockFactory';
import { arrange, MERGE_STEPS, setListing } from './apply-conversion.helpers';
import {
    at,
    cleanGuests,
    guestRows,
    readConversationRow,
    seedConversation,
    stepsWith,
    textsOf,
    track,
    untilSomebodyWaits,
    writer
} from './conversion-guests.helpers';
import { newGate, twoInquiries } from './conversion-guests-races.helpers';
import { closeServiceTestPool, getServiceTestDb } from './helpers';

afterEach(cleanGuests);
afterAll(closeServiceTestPool);

let mails: VerificationEmailPayload[] = [];
const serviceWith = (conversationModel?: ConversationModel) =>
    new ConversationService(
        { logger: createLoggerMock() },
        {
            authSecret: 'x'.repeat(40),
            siteUrl: 'https://web.test',
            apiUrl: 'https://api.test',
            mailer: {
                sendVerificationEmail: async (payload) => void mails.push(payload),
                sendAccessLinkEmail: async () => undefined
            }
        },
        conversationModel
    );
const service = serviceWith();

/** Support, that may do anything to a conversation. */
const support = (id: string) => ({
    ...writer(id),
    permissions: [
        PermissionEnum.CONVERSATION_DELETE_ANY,
        PermissionEnum.CONVERSATION_UPDATE_STATUS_ANY,
        PermissionEnum.CONVERSATION_BLOCK_ANY
    ]
});

/** A service that stops at a door with the lock it asked for in its hand. */
function slowService() {
    const gate = newGate();
    class SlowModel extends ConversationModel {
        override async lockCurrent(...args: Parameters<ConversationModel['lockCurrent']>) {
            const row = await super.lockCurrent(...args);
            await gate.pass();
            return row;
        }
        override async lockListing(...args: Parameters<ConversationModel['lockListing']>) {
            const listing = await super.lockListing(...args);
            await gate.pass();
            return listing;
        }
    }
    return { gate, slow: serviceWith(new SlowModel()) };
}

type Merge = Awaited<ReturnType<typeof twoInquiries>>;

/** Asks for something while the merge has the conversations, and returns the answer. */
async function during<T>(merge: Merge, ask: () => Promise<T>): Promise<T> {
    let asked: Promise<T> | undefined;
    await merge.apply({
        steps: stepsWith('conversations', async () => {
            asked = ask();
            await untilSomebodyWaits();
        })
    });
    return (await asked) as T;
}

/** Asks for something, and merges while it is not over. */
async function justBefore<T>(
    merge: { readonly apply: (input: { steps: typeof MERGE_STEPS }) => Promise<unknown> },
    ask: (slow: ConversationService) => Promise<T>
): Promise<T> {
    const { gate, slow } = slowService();
    const asked = ask(slow);
    await gate.arrived;
    const applied = merge.apply({ steps: MERGE_STEPS });
    await untilSomebodyWaits();
    gate.open();
    const answer = await asked;
    await applied;
    return answer;
}

const rowsOf = (merge: Merge) => guestRows([merge.targetId, merge.sourceId]);

describe('a new inquiry of a visitor to an origin', () => {
    async function published() {
        mails = [];
        const merge = await arrange({
            kind: 'MERGE',
            prepare: async (ids) => {
                track(ids);
            }
        });
        await setListing(merge.sourceId, { publicationStatus: PublicationStatusEnum.PUBLISHED });
        const ask = (from: ConversationService) =>
            from.initiateAnonymous(writer(crypto.randomUUID()), {
                accommodationId: merge.sourceId,
                guestName: 'Ana',
                guestEmail: `${crypto.randomUUID()}@guest.test`,
                message: 'Hola'
            });
        /** The merge accepted drafts: it sees the origin as it was. */
        const draftAgain = {
            ...merge,
            apply: ({ steps }: { steps: typeof MERGE_STEPS }) =>
                merge.apply({
                    steps: steps.map((step) =>
                        step.name === 'check'
                            ? {
                                  name: step.name,
                                  run: async (ctx) => {
                                      await ctx.tx
                                          .update(accommodations)
                                          .set({ publicationStatus: PublicationStatusEnum.DRAFT })
                                          .where(eq(accommodations.id, merge.sourceId));
                                      return (await step.run(ctx)) as 'FRESH';
                                  }
                              }
                            : step
                    )
                })
        };
        return { merge: draftAgain, ask };
    }

    it('that waited for the merge that retired it is refused, with no row and no email', async () => {
        const { merge, ask } = await published();
        let asked: ReturnType<typeof ask> | undefined;

        await merge.apply({
            steps: stepsWith('conversations', async ({ tx }) => {
                asked = ask(service);
                await untilSomebodyWaits();
                // What U13.11 will do with the origins.
                await tx
                    .update(accommodations)
                    .set({ deletedAt: new Date() })
                    .where(eq(accommodations.id, merge.sourceId));
            })
        });

        expect((await asked)?.error).toMatchObject({
            code: 'NOT_FOUND',
            reason: 'ACCOMMODATION_DELETED'
        });
        expect((await guestRows([merge.targetId, merge.sourceId])).conversations).toEqual([]);
        expect(mails).toEqual([]);
    });

    it('that was being written is waited for, and goes to the listing that stays', async () => {
        const { merge, ask } = await published();

        const { data } = await justBefore(merge, ask);

        expect(data?.status).toBe('pending_verification');
        expect(await readConversationRow(data?.conversationId as string)).toMatchObject({
            accommodationId: merge.targetId,
            status: 'PENDING_VERIFICATION',
            pendingMessage: 'Hola'
        });
        expect(mails).toHaveLength(1);
    });
});

describe('support deletes a conversation', () => {
    const remove = (from: ConversationService, merge: Merge, conversationId: string) =>
        from.softDelete(support(merge.ownerId), { conversationId });

    it('that is being joined: is told to ask again, and nothing is deleted', async () => {
        const merge = await twoInquiries();

        const { error } = await during(merge, () => remove(service, merge, merge.other));

        expect(error).toMatchObject({ code: 'STALE_VERSION', reason: 'CONVERSATION_CHANGED' });
        const rows = await rowsOf(merge);
        expect(rows.messages.map((row) => row.deleted_at)).toEqual([null, null]);
        expect((await readConversationRow(merge.own)).deletedAt).toBeNull();

        // By the id it had there is nothing to delete, and it does not say there was.
        const before = await rowsOf(merge);
        expect((await remove(service, merge, merge.other)).error?.code).toBe('NOT_FOUND');
        expect(await rowsOf(merge)).toEqual(before);
    });

    it('that is being joined to one with no messages: does not say it deleted it', async () => {
        const merge = await twoInquiries();
        await getServiceTestDb().delete(messages).where(eq(messages.conversationId, merge.own));

        const { error } = await during(merge, () => remove(service, merge, merge.other));

        expect(error?.code).toBe('STALE_VERSION');
        expect((await rowsOf(merge)).messages.map((row) => row.deleted_at)).toEqual([null]);
    });

    it('that is receiving another: is told to ask again, and then deletes it whole', async () => {
        const merge = await twoInquiries();

        const { error } = await during(merge, () => remove(service, merge, merge.own));

        expect(error?.code).toBe('STALE_VERSION');
        expect((await readConversationRow(merge.own)).deletedAt).toBeNull();
        expect((await remove(service, merge, merge.own)).error).toBeUndefined();
        const rows = await rowsOf(merge);
        expect(rows.messages.map((row) => row.deleted_at)).not.toContain(null);
    });

    it('just before the merge: it stays deleted where it was, and is not joined', async () => {
        const merge = await twoInquiries();

        const { error } = await justBefore(merge, (slow) => remove(slow, merge, merge.other));

        expect(error).toBeUndefined();
        expect(await textsOf(merge.own)).toEqual(['uno']);
        expect(await textsOf(merge.other)).toEqual(['dos']);
        expect(await readConversationRow(merge.other)).toMatchObject({
            accommodationId: merge.sourceId,
            deletedById: merge.ownerId
        });
    });
});

describe('the state of a conversation', () => {
    const block = (from: ConversationService, merge: Merge, conversationId = merge.other) =>
        from.updateStatus(
            support(merge.ownerId),
            { conversationId, status: ConversationStatusEnum.BLOCKED, blockReason: 'spam' },
            []
        );

    it('changes in the one that has the messages when it was being joined', async () => {
        const merge = await twoInquiries();

        const { data } = await during(merge, () => block(service, merge));

        expect(data).toMatchObject({ id: merge.own, status: 'BLOCKED', blockReason: 'spam' });
        expect(await readConversationRow(merge.own)).toMatchObject({ status: 'BLOCKED' });
        expect(await readConversationRow(merge.other)).toMatchObject({ status: 'OPEN' });
    });

    it('that was being changed is waited for, and joined as the rule says', async () => {
        const merge = await twoInquiries();

        const { data } = await justBefore(merge, (slow) => block(slow, merge));

        expect(data).toMatchObject({ id: merge.other, status: 'BLOCKED' });
        // Open and blocked stay open.
        expect(await readConversationRow(merge.own)).toMatchObject({ status: 'OPEN' });
        expect(await readConversationRow(merge.other)).toMatchObject({
            status: 'BLOCKED',
            blockReason: 'spam'
        });
    });

    it('changes by the id it had, with the permissions of the one that has the messages', async () => {
        const merge = await twoInquiries();
        await merge.apply({ steps: MERGE_STEPS });
        const owner = {
            ...writer(merge.ownerId),
            permissions: [PermissionEnum.CONVERSATION_UPDATE_STATUS_OWN]
        };
        const close = (listings: string[]) =>
            service.updateStatus(
                owner,
                { conversationId: merge.other, status: ConversationStatusEnum.CLOSED },
                listings
            );

        expect((await close([merge.sourceId])).error?.code).toBe('FORBIDDEN');
        expect(await readConversationRow(merge.own)).toMatchObject({ status: 'OPEN' });
        expect((await close([merge.targetId])).data).toMatchObject({
            id: merge.own,
            status: 'CLOSED'
        });
    });
});

describe('a side archives a conversation, or reads it', () => {
    const archive = (from: ConversationService, merge: Merge, guestUserId = merge.guest) =>
        from.archive(writer(merge.ownerId), {
            conversationId: merge.other,
            side: 'GUEST',
            archived: true,
            guestUserId
        });

    it('that is being joined, or by the id it had: archives the one that stays', async () => {
        const merge = await twoInquiries();

        const { data } = await during(merge, () => archive(service, merge));

        expect(data).toMatchObject({ id: merge.own, archivedByGuest: true });
        expect((await archive(service, merge)).data?.id).toBe(merge.own);
        expect((await archive(service, merge, merge.ownerId)).error?.code).toBe('NOT_FOUND');
    });

    it('just before the merge: one of the two is not hidden, so the joined one is not', async () => {
        const merge = await twoInquiries();

        const { data } = await justBefore(merge, (slow) => archive(slow, merge));

        expect(data).toMatchObject({ id: merge.other, archivedByGuest: true });
        expect((await readConversationRow(merge.own)).archivedByGuest).toBe(false);
    });

    it('that is being joined: nothing is read, because there is more than what was shown', async () => {
        const merge = await twoInquiries();

        const { error } = await during(merge, () =>
            service.markReadByOwner(writer(merge.ownerId), { conversationId: merge.other })
        );

        expect(error?.code).toBe('NOT_FOUND');
        expect((await readConversationRow(merge.own)).lastReadAtByOwner).toBeNull();
        expect((await readConversationRow(merge.other)).lastReadAtByOwner).toBeNull();
    });
});

describe('the stored copy', () => {
    it('keeps what the inquiry said, and no contact of the guest', async () => {
        const asked = { checkIn: '2030-01-02', checkOut: '2030-01-05', guests: 3 };
        const mail = `${crypto.randomUUID()}@guest.test`;
        const merge = await arrange({
            kind: 'MERGE',
            prepare: async ([target, origin]) => {
                track([target as string, origin as string]);
                await seedConversation({
                    ...asked,
                    accommodationId: origin as string,
                    status: 'BLOCKED',
                    blockReason: 'spam',
                    blockedAt: at(1),
                    anonymousEmail: mail,
                    anonymousEmailVerified: true,
                    anonymousName: 'Anacleta',
                    anonymousPhone: '3442999888'
                });
            }
        });

        await merge.apply({ steps: MERGE_STEPS });

        const { moved } = (await merge.read()).conversion.snapshot as {
            moved: { conversations: { before: object }[] };
        };
        expect(moved.conversations[0]?.before).toMatchObject({ ...asked, blockReason: 'spam' });
        const copy = JSON.stringify(moved);
        for (const contact of [mail, 'Anacleta', '3442999888']) expect(copy).not.toContain(contact);
    });
});
