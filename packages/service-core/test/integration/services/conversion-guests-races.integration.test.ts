/**
 * HOS-55 U13.10 — a guest or the owner who writes while the listings are merged, in both orders and
 * with two connections, and the verification link that was already sent, against PostgreSQL.
 */
import { accommodationReviewReplies, type DrizzleClient, eq } from '@repo/db';
import { MessageSenderTypeEnum, PublicationStatusEnum } from '@repo/schemas';
import { afterAll, afterEach, describe, expect, it } from 'vitest';
import { AccessTokenService } from '../../../src/services/conversation/access-token.service';
import {
    ConversationService,
    type VerificationEmailPayload
} from '../../../src/services/conversation/conversation.service';
import { MessageService } from '../../../src/services/conversation/message.service';
import { NotificationScheduleService } from '../../../src/services/conversation/notification-schedule.service';
import { createLoggerMock } from '../../utils/modelMockFactory';
import { arrange, MERGE_STEPS, setListing } from './apply-conversion.helpers';
import {
    at,
    cleanGuests,
    guestRows,
    publishFor,
    readConversationRow,
    seedConversation,
    seedGuest,
    seedReview,
    stepsWith,
    textsOf,
    track,
    untilSomebodyWaits,
    writer
} from './conversion-guests.helpers';
import { closeServiceTestPool, getServiceTestDb } from './helpers';

afterEach(cleanGuests);
afterAll(closeServiceTestPool);

const config = { logger: createLoggerMock() };
const mails: VerificationEmailPayload[] = [];
const newInquiries = (accessTokens?: AccessTokenService) =>
    new ConversationService(
        config,
        {
            authSecret: 'x'.repeat(40),
            siteUrl: 'https://web.test',
            apiUrl: 'https://api.test',
            mailer: {
                sendVerificationEmail: async (payload) => void mails.push(payload),
                sendAccessLinkEmail: async () => undefined
            }
        },
        undefined,
        undefined,
        undefined,
        accessTokens
    );

/** A door that somebody waits at, inside a transaction that is not over. */
function newGate() {
    let open = () => {};
    let arrive = () => {};
    const opened = new Promise<void>((resolve) => {
        open = resolve;
    });
    const arrived = new Promise<void>((resolve) => {
        arrive = resolve;
    });
    return {
        open,
        arrived,
        pass: async () => {
            arrive();
            await opened;
        }
    };
}

/** One person who wrote to the two listings that become one. */
async function twoInquiries() {
    const guest = await seedGuest();
    const ids = { own: '', other: '' };
    const merge = await arrange({
        kind: 'MERGE',
        prepare: async ([target, origin]) => {
            track([target as string, origin as string]);
            ids.own = await seedConversation({ accommodationId: target as string, userId: guest }, [
                { from: 'GUEST', at: at(1), body: 'uno' }
            ]);
            ids.other = await seedConversation(
                { accommodationId: origin as string, userId: guest },
                [{ from: 'GUEST', at: at(2), body: 'dos' }]
            );
        }
    });
    return { ...merge, ...ids, guest };
}

describe('a message to the conversation that is being joined', () => {
    it.each([
        'GUEST',
        'OWNER'
    ] as const)('of the %s waits, and is written in the one that stays', async (side) => {
        const merge = await twoInquiries();
        let sent: ReturnType<MessageService['createMessage']> | undefined;

        await merge.apply({
            steps: await publishFor(
                merge,
                stepsWith('conversations', async () => {
                    sent = new MessageService(config).createMessage(writer(merge.ownerId), {
                        conversationId: merge.other,
                        senderType: MessageSenderTypeEnum[side],
                        body: 'tarde'
                    });
                    await untilSomebodyWaits();
                })
            )
        });

        expect((await sent)?.data?.conversationId).toBe(merge.own);
        expect(await textsOf(merge.own)).toEqual(['uno', 'dos', 'tarde']);
        expect(await textsOf(merge.other)).toEqual([]);
        expect(await readConversationRow(merge.own)).toMatchObject({
            guestMessageCount: side === 'GUEST' ? 3 : 2,
            ownerMessageCount: side === 'OWNER' ? 1 : 0,
            status: side === 'GUEST' ? 'PENDING_OWNER' : 'PENDING_GUEST'
        });
        const { notices } = await guestRows([merge.sourceId]);
        expect(notices).toEqual([]);
    });

    it('that is already being written is waited for, moved and counted', async () => {
        const merge = await twoInquiries();
        const gate = newGate();
        class SlowNotices extends NotificationScheduleService {
            override async upsertForMessage(
                ...args: Parameters<NotificationScheduleService['upsertForMessage']>
            ) {
                await gate.pass();
                return super.upsertForMessage(...args);
            }
        }
        const steps = await publishFor(merge, MERGE_STEPS);
        const sent = new MessageService(
            config,
            undefined,
            undefined,
            undefined,
            new SlowNotices(config)
        ).createMessage(writer(merge.ownerId), {
            conversationId: merge.other,
            senderType: MessageSenderTypeEnum.GUEST,
            body: 'justo'
        });
        await gate.arrived;
        const applied = merge.apply({ steps });
        await untilSomebodyWaits();
        gate.open();

        expect((await sent).error).toBeUndefined();
        await applied;
        expect(await textsOf(merge.own)).toEqual(['uno', 'dos', 'justo']);
        expect(await readConversationRow(merge.own)).toMatchObject({
            guestMessageCount: 3,
            status: 'PENDING_OWNER'
        });
        const { notices } = await guestRows([merge.targetId]);
        expect(notices.filter(({ cancelled_at }) => cancelled_at === null)).toHaveLength(1);
    });

    it('is not lost between two that write to the same conversation at once', async () => {
        const merge = await twoInquiries();
        await publishFor(merge, MERGE_STEPS);
        const write = (body: string) =>
            new MessageService(config).createMessage(writer(merge.ownerId), {
                conversationId: merge.own,
                senderType: MessageSenderTypeEnum.GUEST,
                body
            });

        await Promise.all([write('a'), write('b'), write('c')]);

        expect((await readConversationRow(merge.own)).guestMessageCount).toBe(4);
    });
});

describe('a new inquiry to the listing that stays, of somebody who had one in an origin', () => {
    it('waits, and continues the one the merge brought', async () => {
        let brought = '';
        const merge = await arrange({
            kind: 'MERGE',
            prepare: async ([target, origin]) => {
                track([target as string, origin as string]);
            }
        });
        brought = await seedConversation(
            { accommodationId: merge.sourceId, userId: merge.ownerId },
            [{ from: 'GUEST', at: at(1), body: 'uno' }]
        );
        let asked: ReturnType<ConversationService['initiateAuthenticated']> | undefined;

        await merge.apply({
            steps: await publishFor(
                merge,
                stepsWith('conversations', async () => {
                    asked = newInquiries().initiateAuthenticated(writer(merge.ownerId), {
                        accommodationId: merge.targetId,
                        message: 'nueva'
                    });
                    await untilSomebodyWaits();
                })
            )
        });

        const { data, error } = (await asked) ?? {};
        expect({ error, id: data?.conversationId, isNew: data?.isNew }).toEqual({
            error: undefined,
            id: brought,
            isNew: false
        });
        expect(await textsOf(brought)).toEqual(['uno', 'nueva']);
    });
});

describe('the verification link that was already sent', () => {
    /** A visitor who wrote to the origin and has not opened the link. */
    async function pendingInquiry(verifiedInTarget: 'NONE' | 'OPEN' | 'BLOCKED') {
        const mail = `${crypto.randomUUID()}@guest.test`;
        const ids = { pending: '', verified: '' };
        const merge = await arrange({
            kind: 'MERGE',
            prepare: async ([target, origin]) => {
                track([target as string, origin as string]);
                // Only a published listing takes an inquiry of a visitor.
                await setListing(origin as string, {
                    publicationStatus: PublicationStatusEnum.PUBLISHED
                });
                const started = await newInquiries().initiateAnonymous(
                    writer(crypto.randomUUID()),
                    {
                        accommodationId: origin as string,
                        guestName: 'Ana',
                        guestEmail: mail,
                        guestPhone: '3442',
                        message: 'pendiente',
                        checkIn: '2030-01-02',
                        checkOut: '2030-01-05',
                        guests: 2
                    }
                );
                ids.pending = started.data?.conversationId as string;
                await setListing(origin as string, {
                    publicationStatus: PublicationStatusEnum.DRAFT
                });
                if (verifiedInTarget === 'NONE') return;
                ids.verified = await seedConversation(
                    {
                        accommodationId: target as string,
                        anonymousEmail: mail,
                        anonymousEmailVerified: true,
                        status: verifiedInTarget
                    },
                    [{ from: 'GUEST', at: at(1), body: 'uno' }]
                );
            }
        });
        const url = mails.at(-1)?.verificationUrl as string;
        const verificationToken = new URL(url).pathname.split('/').at(-1) as string;
        const actor = writer(merge.ownerId);
        const opens = async (rawToken: string | undefined) =>
            (
                await new AccessTokenService(config).validateToken(actor, {
                    rawToken: rawToken as string
                })
            ).data?.conversationId;
        return { ...merge, ...ids, verificationToken, actor, opens };
    }

    it('still verifies after the merge, and delivers its message to the listing that stays', async () => {
        const world = await pendingInquiry('NONE');
        await world.apply({ steps: MERGE_STEPS });
        expect(await textsOf(world.pending)).toEqual([]);

        const { data } = await newInquiries().verifyEmailToken(world.actor, world);

        expect(data?.conversationId).toBe(world.pending);
        expect(await world.opens(data?.rawToken)).toBe(world.pending);
        expect(await textsOf(world.pending)).toEqual(['pendiente']);
        expect(await readConversationRow(world.pending)).toMatchObject({
            accommodationId: world.targetId,
            status: 'PENDING_OWNER',
            anonymousEmailVerified: true
        });
    });

    it('delivers to the verified conversation of the same email, once, and opens it again', async () => {
        const world = await pendingInquiry('OPEN');
        await world.apply({ steps: MERGE_STEPS });

        const results = await Promise.all([
            newInquiries().verifyEmailToken(world.actor, world),
            newInquiries().verifyEmailToken(world.actor, world)
        ]);
        results.push(await newInquiries().verifyEmailToken(world.actor, world));

        for (const { data, error } of results) {
            expect(error).toBeUndefined();
            expect(data?.conversationId).toBe(world.verified);
            expect(await world.opens(data?.rawToken)).toBe(world.verified);
        }
        expect(await textsOf(world.verified)).toEqual(['uno', 'pendiente']);
        expect(await readConversationRow(world.verified)).toMatchObject({
            guestMessageCount: 2,
            status: 'PENDING_OWNER',
            checkIn: '2030-01-02',
            guests: 2,
            deletedAt: null
        });
        expect((await readConversationRow(world.pending)).deletedAt).not.toBeNull();
    });

    it('does not get around a block of the owner, and nothing is lost', async () => {
        const world = await pendingInquiry('BLOCKED');
        await world.apply({ steps: MERGE_STEPS });

        const { error } = await newInquiries().verifyEmailToken(world.actor, world);

        expect(error?.code).toBe('FORBIDDEN');
        expect(await textsOf(world.verified)).toEqual(['uno']);
        expect(await readConversationRow(world.pending)).toMatchObject({
            pendingMessage: 'pendiente',
            status: 'PENDING_VERIFICATION',
            deletedAt: null
        });
    });

    it('opened during the merge waits for it', async () => {
        const world = await pendingInquiry('OPEN');
        let verified: ReturnType<ConversationService['verifyEmailToken']> | undefined;

        await world.apply({
            steps: stepsWith('conversations', async () => {
                verified = newInquiries().verifyEmailToken(world.actor, world);
                await untilSomebodyWaits();
            })
        });

        expect((await verified)?.data?.conversationId).toBe(world.verified);
        expect(await textsOf(world.verified)).toEqual(['uno', 'pendiente']);
    });

    it('opened just before the merge is waited for, and its conversation is joined', async () => {
        const world = await pendingInquiry('OPEN');
        const gate = newGate();
        class SlowTokens extends AccessTokenService {
            override async generateToken(...args: Parameters<AccessTokenService['generateToken']>) {
                await gate.pass();
                return super.generateToken(...args);
            }
        }
        const verified = newInquiries(new SlowTokens(config)).verifyEmailToken(world.actor, world);
        await gate.arrived;
        const applied = world.apply({ steps: MERGE_STEPS });
        await untilSomebodyWaits();
        gate.open();

        const { data } = await verified;
        await applied;
        expect(data?.conversationId).toBe(world.pending);
        expect(await world.opens(data?.rawToken)).toBe(world.verified);
        expect(await textsOf(world.verified)).toEqual(['uno', 'pendiente']);
        // The same link again, now that its conversation was joined.
        const again = await newInquiries().verifyEmailToken(world.actor, world);
        expect(again.data?.conversationId).toBe(world.verified);
    });
});

describe('a reply to the review that leaves its place', () => {
    async function twoReviews() {
        const guest = await seedGuest();
        let own = '';
        const merge = await arrange({
            kind: 'MERGE',
            prepare: async ([target, origin]) => {
                own = await seedReview({
                    userId: guest,
                    accommodationId: target as string,
                    createdAt: at(1)
                });
                await seedReview({
                    userId: guest,
                    accommodationId: origin as string,
                    createdAt: at(2)
                });
            }
        });
        const reply = (db: DrizzleClient) =>
            db
                .insert(accommodationReviewReplies)
                .values({ reviewId: own, authorUserId: merge.ownerId, content: 'Gracias' });
        return { ...merge, own, reply };
    }

    it('goes with it when it was being written', async () => {
        const world = await twoReviews();
        const gate = newGate();
        const written = getServiceTestDb().transaction(async (tx) => {
            await world.reply(tx as DrizzleClient);
            await gate.pass();
        });
        await gate.arrived;
        const applied = world.apply({ steps: MERGE_STEPS });
        await untilSomebodyWaits();
        gate.open();
        await written;
        await applied;

        expect((await guestRows([world.sourceId])).replies).toMatchObject([{ content: 'Gracias' }]);
    });

    it('goes with what the owner was correcting in it', async () => {
        const world = await twoReviews();
        await world.reply(getServiceTestDb());
        const gate = newGate();
        const corrected = getServiceTestDb().transaction(async (tx) => {
            await tx
                .update(accommodationReviewReplies)
                .set({ content: 'Corregida' })
                .where(eq(accommodationReviewReplies.reviewId, world.own));
            await gate.pass();
        });
        await gate.arrived;
        const applied = world.apply({ steps: MERGE_STEPS });
        await untilSomebodyWaits();
        gate.open();
        await corrected;
        await applied;

        expect((await guestRows([world.sourceId])).replies).toMatchObject([
            { content: 'Corregida' }
        ]);
    });

    it('is refused when it arrives during the merge, and is accepted when it is sent again', async () => {
        const world = await twoReviews();
        let late: Promise<unknown> | undefined;
        await world.apply({
            steps: stepsWith('reviews', async () => {
                late = world.reply(getServiceTestDb()).then(
                    () => 'written',
                    () => 'refused'
                );
                await untilSomebodyWaits();
            })
        });

        expect(await late).toBe('refused');
        await world.reply(getServiceTestDb());
        expect((await guestRows([world.sourceId])).replies).toHaveLength(1);
    });
});
