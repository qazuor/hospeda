/**
 * HOS-55 U13.10 — the inquiries of a merge: one conversation per person with every message, the
 * links of the guests, and who is never joined (AC-18.10), against PostgreSQL.
 */
import { conversations, inArray } from '@repo/db';
import { afterAll, afterEach, describe, expect, it } from 'vitest';
import { AccessTokenService } from '../../../src/services/conversation/access-token.service';
import { ConversationService } from '../../../src/services/conversation/conversation.service';
import { createLoggerMock } from '../../utils/modelMockFactory';
import { arrange, MERGE_STEPS, NOW } from './apply-conversion.helpers';
import {
    at,
    cleanGuests,
    expectNothingChanged,
    guestRows,
    previewOf,
    readConversationRow,
    seedConversation,
    seedGuest,
    seedLink,
    seedNotice,
    textsOf,
    track,
    writer
} from './conversion-guests.helpers';
import { closeServiceTestPool, getServiceTestDb } from './helpers';

afterEach(cleanGuests);
afterAll(closeServiceTestPool);

const inquiries = () =>
    new ConversationService(
        { logger: createLoggerMock() },
        { authSecret: 'x'.repeat(40), siteUrl: 'https://web.test', apiUrl: 'https://api.test' }
    );
const G1 = '10000000-0000-4000-8000-000000000001';

/** A merge whose listings have what `fill` puts in them. */
const mergeWith = (
    fill: (ids: readonly string[]) => Promise<void>,
    options: { readonly origins?: number; readonly ownerId?: string } = {}
) =>
    arrange({
        kind: 'MERGE',
        ...options,
        prepare: async (ids) => {
            track(ids);
            await fill(ids);
        }
    });

/** The unit the plan makes from a listing, as an inquiry stores it. */
const unitOf = async (merge: Awaited<ReturnType<typeof arrange>>, listingId: string) => {
    const { groups } = (await merge.read()).conversion.plan as {
        groups: { id: string; name: string; sourceListingId: string }[];
    };
    const group = groups.find(({ sourceListingId }) => sourceListingId === listingId);
    return { unitGroupId: group?.id, name: group?.name, count: 1 };
};

describe('AC-18.10: a person who wrote to two of the listings', () => {
    it('has one conversation, with every message in order and its counters', async () => {
        const guest = await seedGuest();
        let own = '';
        let other = '';
        const merge = await mergeWith(async ([target, origin]) => {
            own = await seedConversation(
                {
                    accommodationId: target as string,
                    userId: guest,
                    status: 'CLOSED',
                    closedAt: at(5),
                    archivedByGuest: true,
                    archivedByOwner: true,
                    lastReadAtByGuest: at(4),
                    lastReadAtByOwner: at(8),
                    requestedUnits: [{ unitGroupId: G1, name: 'Pedida', count: 3 }]
                },
                [
                    { from: 'GUEST', at: at(2), body: '2' },
                    { from: 'OWNER', at: at(4), body: '4' },
                    { from: 'GUEST', at: at(9), body: 'borrado', deletedAt: at(10) }
                ]
            );
            other = await seedConversation(
                {
                    accommodationId: origin as string,
                    userId: guest,
                    status: 'PENDING_OWNER',
                    createdAt: at(1),
                    archivedByGuest: true,
                    lastReadAtByGuest: at(6),
                    lastReadAtByOwner: at(3),
                    checkIn: '2030-01-02',
                    checkOut: '2030-01-05',
                    guests: 4
                },
                [
                    { from: 'GUEST', at: at(1), body: '1' },
                    { from: 'OWNER', at: at(3), body: '3' },
                    { from: 'SYSTEM', at: at(6), body: '6' },
                    { from: 'GUEST', at: at(5), body: '5' }
                ]
            );
        });
        const unit = await unitOf(merge, merge.sourceId);
        const { moves } = await previewOf(merge);

        const { result, snapshot } = await merge.apply({ steps: MERGE_STEPS });

        expect(await textsOf(own)).toEqual(['1', '2', '3', '4', '5', '6', 'borrado']);
        expect(await textsOf(other)).toEqual([]);
        // The one of the listing that stays survives, although it is the newer one.
        expect(await readConversationRow(own)).toMatchObject({
            accommodationId: merge.targetId,
            deletedAt: null,
            status: 'PENDING_OWNER',
            guestMessageCount: 3,
            ownerMessageCount: 2,
            firstGuestMessageAt: at(1),
            firstOwnerReplyAt: at(3),
            lastGuestMessageAt: at(5),
            lastOwnerMessageAt: at(4),
            lastActivityAt: at(6),
            lastReadAtByGuest: at(4),
            lastReadAtByOwner: at(3),
            archivedByGuest: true,
            archivedByOwner: false,
            checkIn: '2030-01-02',
            checkOut: '2030-01-05',
            guests: 4,
            requestedUnits: [{ unitGroupId: G1, name: 'Pedida', count: 3 }, unit]
        });
        expect(await readConversationRow(other)).toMatchObject({
            accommodationId: merge.sourceId,
            deletedAt: NOW,
            deletedById: merge.admin.id
        });
        expect(result).toMatchObject({ conversations: 1, mergedConversations: 1 });
        expect(result).toMatchObject({ conversations: moves.conversations });
        // Ids and states: never what somebody wrote.
        expect(JSON.stringify(snapshot)).not.toContain('borrado');
        const { conversations: copied } = (
            snapshot as { moved: { conversations: Record<string, unknown>[] } }
        ).moved;
        expect(copied.find(({ id }) => id === other)).toMatchObject({
            listingId: merge.sourceId,
            into: own,
            messageIds: { length: 4 },
            before: { status: 'PENDING_OWNER' }
        });
    });

    it('keeps the oldest between origins, and a side that never read one has read none', async () => {
        const guest = await seedGuest();
        let ids: string[] = [];
        const merge = await mergeWith(
            async ([, first, second]) => {
                ids = [
                    await seedConversation(
                        {
                            accommodationId: first as string,
                            userId: guest,
                            createdAt: at(5),
                            lastReadAtByOwner: at(6)
                        },
                        [{ from: 'GUEST', at: at(5), body: 'b' }]
                    ),
                    await seedConversation(
                        { accommodationId: second as string, userId: guest, createdAt: at(1) },
                        [{ from: 'GUEST', at: at(1), body: 'a' }]
                    )
                ];
            },
            { origins: 2 }
        );
        const units = [
            await unitOf(merge, merge.sourceIds[1] as string),
            await unitOf(merge, merge.sourceIds[0] as string)
        ];

        await merge.apply({ steps: MERGE_STEPS });

        expect(await readConversationRow(ids[1] as string)).toMatchObject({
            accommodationId: merge.targetId,
            deletedAt: null,
            lastReadAtByOwner: null,
            requestedUnits: units
        });
        expect((await readConversationRow(ids[0] as string)).deletedAt).not.toBeNull();
        expect(await textsOf(ids[1] as string)).toEqual(['a', 'b']);
    });

    it('is recognised by a verified email, also through a third inquiry, and can ask for a link', async () => {
        const guest = await seedGuest();
        const mail = `${guest}@guest.test`;
        const verified = { anonymousEmail: mail, anonymousEmailVerified: true };
        let ids: string[] = [];
        const merge = await mergeWith(
            async ([target, first, second]) => {
                ids = [
                    await seedConversation({
                        accommodationId: target as string,
                        userId: guest,
                        createdAt: at(2)
                    }),
                    await seedConversation({
                        accommodationId: first as string,
                        ...verified,
                        anonymousName: 'Ana',
                        createdAt: at(3)
                    }),
                    // The one that has both is the first that is read.
                    await seedConversation({
                        accommodationId: second as string,
                        userId: guest,
                        ...verified,
                        createdAt: at(1)
                    })
                ];
            },
            { origins: 2 }
        );

        await merge.apply({ steps: MERGE_STEPS });

        expect(await readConversationRow(ids[0] as string)).toMatchObject({
            userId: guest,
            deletedAt: null,
            ...verified
        });
        const rows = await getServiceTestDb()
            .select()
            .from(conversations)
            .where(inArray(conversations.id, ids));
        expect(rows.filter(({ deletedAt }) => deletedAt === null)).toHaveLength(1);
    });

    it.each([
        [['BLOCKED', 'OPEN'], 'OPEN'],
        [['CLOSED', 'PENDING_GUEST'], 'PENDING_GUEST'],
        [['CLOSED', 'BLOCKED'], 'BLOCKED'],
        [['CLOSED', 'CLOSED'], 'CLOSED']
    ] as const)('is left as %j says: %s', async ([ofTarget, ofOrigin], status) => {
        const guest = await seedGuest();
        let own = '';
        const merge = await mergeWith(async ([target, origin]) => {
            const base = { userId: guest, closedAt: at(1), blockedAt: at(2) };
            own = await seedConversation({
                ...base,
                accommodationId: target as string,
                status: ofTarget
            });
            await seedConversation({
                ...base,
                accommodationId: origin as string,
                status: ofOrigin,
                blockReason: 'Motivo'
            });
        });

        await merge.apply({ steps: MERGE_STEPS });

        const row = await readConversationRow(own);
        expect(row.status).toBe(status);
        if (status === 'BLOCKED') expect(row.blockReason).toBe('Motivo');
    });
});

describe('the links and the notices', () => {
    it('lead to the conversation that has the messages, and a revoked one does not', async () => {
        const mail = `${crypto.randomUUID()}@guest.test`;
        const verified = { anonymousEmail: mail, anonymousEmailVerified: true };
        let [own, other, link, revoked] = ['', '', '', ''];
        let kept = '';
        const merge = await mergeWith(async ([target, origin]) => {
            own = await seedConversation({ accommodationId: target as string, ...verified }, [
                { from: 'GUEST', at: at(2), body: '2' }
            ]);
            other = await seedConversation({ accommodationId: origin as string, ...verified }, [
                { from: 'GUEST', at: at(1), body: '1' }
            ]);
            link = await seedLink(other);
            revoked = await seedLink(other, at(1));
            await seedNotice(own, 'OWNER', at(9));
            kept = (await seedNotice(other, 'OWNER', at(8)))[0]?.id as string;
            await seedNotice(own, 'GUEST', at(7));
        });

        await merge.apply({ steps: MERGE_STEPS });

        const actor = writer(merge.ownerId);
        const tokens = new AccessTokenService({ logger: createLoggerMock() });
        const opened = await tokens.validateToken(actor, { rawToken: link });
        expect(opened.data?.conversationId).toBe(own);
        expect((await tokens.validateToken(actor, { rawToken: revoked })).error).toBeDefined();
        const { notices } = await guestRows([merge.targetId, merge.sourceId]);
        const pending = notices.filter(({ cancelled_at }) => cancelled_at === null);
        expect(pending.map(({ recipient_side }) => recipient_side).sort()).toEqual([
            'GUEST',
            'OWNER'
        ]);
        expect(pending.every(({ conversation_id }) => conversation_id === own)).toBe(true);
        expect(pending.map(({ id }) => id)).toContain(kept);

        // A mail to an account carries the id of the conversation: the old one opens the same.
        const thread = await inquiries().getThread(
            actor,
            { conversationId: other, actorSide: 'OWNER', markAsRead: false },
            'allVerticals'
        );
        expect(thread.data?.conversation.id).toBe(own);
        expect(thread.data?.messages.map(({ body }) => body)).toEqual(['1', '2']);
        const owned = await inquiries().findOwnedListingConversation(actor, {
            conversationId: other
        });
        expect(owned.data?.id).toBe(own);
        // To another owner it is still not there.
        const stranger = await inquiries().getThread(
            writer(await seedGuest()),
            { conversationId: other, actorSide: 'OWNER', markAsRead: false },
            'allVerticals'
        );
        expect(stranger.error?.code).toBe('NOT_FOUND');
    });
});

describe('who is not joined', () => {
    it('is an unverified email: its row only changes listing', async () => {
        const mail = `${crypto.randomUUID()}@guest.test`;
        let ids: string[] = [];
        const merge = await mergeWith(async ([target, origin]) => {
            const waiting = {
                anonymousEmail: mail,
                status: 'PENDING_VERIFICATION' as const,
                pendingMessage: 'Hola'
            };
            ids = [
                await seedConversation({
                    accommodationId: target as string,
                    anonymousEmail: mail,
                    anonymousEmailVerified: true
                }),
                await seedConversation({ accommodationId: target as string, ...waiting }),
                await seedConversation({ accommodationId: origin as string, ...waiting })
            ];
        });
        const before = await readConversationRow(ids[2] as string);
        const others = [
            await readConversationRow(ids[0] as string),
            await readConversationRow(ids[1] as string)
        ];

        const { result } = await merge.apply({ steps: MERGE_STEPS });

        const after = await readConversationRow(ids[2] as string);
        expect(after).toEqual({
            ...before,
            accommodationId: merge.targetId,
            updatedAt: after.updatedAt
        });
        expect([
            await readConversationRow(ids[0] as string),
            await readConversationRow(ids[1] as string)
        ]).toEqual(others);
        expect(result).toMatchObject({ conversations: 1, mergedConversations: 0 });
    });

    it('is the same email that nobody verified, blocked by the owner in both', async () => {
        const blocked = {
            anonymousEmail: `${crypto.randomUUID()}@guest.test`,
            status: 'BLOCKED' as const
        };
        let ids: string[] = [];
        const merge = await mergeWith(async ([target, origin]) => {
            ids = [
                await seedConversation({ accommodationId: target as string, ...blocked }),
                await seedConversation({ accommodationId: origin as string, ...blocked })
            ];
        });

        const { result } = await merge.apply({ steps: MERGE_STEPS });

        for (const id of ids) {
            expect(await readConversationRow(id)).toMatchObject({
                accommodationId: merge.targetId,
                deletedAt: null,
                ...blocked
            });
        }
        expect(result).toMatchObject({ conversations: 1, mergedConversations: 0 });
    });

    it('is a deleted inquiry, nor the ones of another listing of the owner', async () => {
        const guest = await seedGuest();
        const other = await arrange();
        track([other.targetId]);
        await seedConversation({ accommodationId: other.targetId, userId: guest }, [
            { from: 'GUEST', at: at(1), body: 'otra' }
        ]);
        let deleted = '';
        let live = '';
        const merge = await mergeWith(
            async ([target, origin]) => {
                live = await seedConversation({
                    accommodationId: target as string,
                    userId: guest
                });
                deleted = await seedConversation(
                    { accommodationId: origin as string, userId: guest, deletedAt: at(2) },
                    [{ from: 'GUEST', at: at(1), body: 'borrada', deletedAt: at(2) }]
                );
            },
            { ownerId: other.ownerId }
        );
        const before = await guestRows([other.targetId, merge.sourceId, merge.targetId]);

        const { result } = await merge.apply({ steps: MERGE_STEPS });

        expect(await guestRows([other.targetId, merge.sourceId, merge.targetId])).toEqual(before);
        expect(await textsOf(live)).toEqual([]);
        expect(await textsOf(deleted)).toEqual(['borrada']);
        expect(result).toMatchObject({ conversations: 0, mergedConversations: 0 });
    });
});

describe('what does not change', () => {
    it('is everything, when a step fails after joining them', async () => {
        const guest = await seedGuest();
        const merge = await mergeWith(async (ids) => {
            for (const accommodationId of ids) {
                const id = await seedConversation({ accommodationId, userId: guest }, [
                    { from: 'GUEST', at: at(1), body: accommodationId }
                ]);
                await seedLink(id);
                await seedNotice(id, 'OWNER', at(9));
            }
            await seedConversation({
                accommodationId: ids[1] as string,
                userId: await seedGuest()
            });
        });

        expect((await expectNothingChanged(merge, 'conversations')).inquiries).toBe(2);
    });

    it('is the inquiries of a listing that is converted alone', async () => {
        const guest = await seedGuest();
        const alone = await arrange({
            prepare: async ([target]) => {
                track([target as string]);
                await seedConversation({ accommodationId: target as string, userId: guest }, [
                    { from: 'GUEST', at: at(1), body: 'hola' }
                ]);
            }
        });
        const before = await guestRows([alone.targetId]);

        const { result } = await alone.apply();

        expect(await guestRows([alone.targetId])).toEqual(before);
        expect(result).not.toHaveProperty('conversations');
    });
});
