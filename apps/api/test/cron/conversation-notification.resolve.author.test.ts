/**
 * Tests for `resolveNotification` author naming and time zone (HOS-2779).
 * Split from conversation-notification.resolve.test.ts; same mocking strategy.
 *
 * @module test/cron/conversation-notification.resolve.author
 */

import { NotificationRecipientSideEnum } from '@repo/schemas';
import { beforeEach, describe, expect, it, vi } from 'vitest';

// ---------------------------------------------------------------------------
// Hoisted table identity refs — shared between the `@repo/db` mock factory
// and `createFakeDb()` below so `table === messagesTableRef` identity checks
// work regardless of module-eval order.
// ---------------------------------------------------------------------------

const { conversationsTableRef, messagesTableRef } = vi.hoisted(() => ({
    conversationsTableRef: { id: 'id', deletedAt: 'deletedAt' },
    messagesTableRef: { conversationId: 'conversationId', createdAt: 'createdAt', body: 'body' }
}));

vi.mock('@repo/db', () => ({
    readConversationListing: (
        fields: { accommodationId?: string },
        _tx: unknown,
        model: { findById: (id?: string) => unknown }
    ) => model.findById(fields.accommodationId),
    conversations: conversationsTableRef,
    messages: messagesTableRef
}));

vi.mock('drizzle-orm', () => ({
    and: vi.fn((...args: unknown[]) => ({ and: args })),
    eq: vi.fn((col: unknown, val: unknown) => ({ eq: { col, val } })),
    isNull: vi.fn((col: unknown) => ({ isNull: col })),
    ne: vi.fn((col: unknown, val: unknown) => ({ ne: { col, val } })),
    desc: vi.fn((col: unknown) => ({ desc: col }))
}));

vi.mock('@repo/notifications', async () => ({
    ...(await import('../../../../packages/notifications/src/templates/conversation/subjects.ts')),
    ConversationNewMessage: vi.fn().mockReturnValue({ type: 'mock-email-template' }),
    ConversationNewMessageAnon: vi.fn().mockReturnValue({ type: 'mock-email-anon-template' })
}));

vi.mock('../../src/utils/env.js', () => ({
    env: { HOSPEDA_SITE_URL: 'https://hospeda.test' }
}));

import { ConversationNewMessage, ConversationNewMessageAnon } from '@repo/notifications';
import { resolveNotification } from '../../src/cron/jobs/conversation-notification.resolve.js';

// ---------------------------------------------------------------------------
// Test helpers
// ---------------------------------------------------------------------------

/**
 * Builds a fake `db` matching the exact call shape `resolveNotification`
 * uses: `select().from(conversations).where(...).limit(1)` for the
 * conversation row, and `select({...}).from(messages).where(...).orderBy(...).limit(n)`
 * for recent message excerpts. Each test controls the canned return values
 * directly — the `where`/`orderBy` clause contents are never inspected.
 */
function createFakeDb(params: {
    conversationRow?: Record<string, unknown> | null;
    messageRows?: Array<{
        body: string;
        createdAt: Date;
        senderType?: string;
        userId?: string | null;
    }>;
    /** Rows of the independent "latest human author" query; defaults to the newest non-system row. */
    authorRows?: Array<{ senderType: string; userId?: string | null }>;
}) {
    const { conversationRow = null, messageRows = [] } = params;
    const authorRows =
        params.authorRows ??
        messageRows
            .filter((m) => m.senderType !== undefined && m.senderType !== 'SYSTEM')
            .slice(0, 1)
            .map((m) => ({ senderType: m.senderType as string, userId: m.userId ?? null }));

    return {
        select: vi.fn(() => ({
            from: vi.fn((table: unknown) => {
                if (table === messagesTableRef) {
                    return {
                        where: vi.fn(() => ({
                            orderBy: vi.fn(() => ({
                                limit: vi.fn((n: number) =>
                                    Promise.resolve(n === 1 ? authorRows : messageRows)
                                )
                            }))
                        }))
                    };
                }
                return {
                    where: vi.fn(() => ({
                        limit: vi.fn().mockResolvedValue(conversationRow ? [conversationRow] : [])
                    }))
                };
            })
        }))
    };
}

function createLoggerMock() {
    return { info: vi.fn(), warn: vi.fn(), error: vi.fn(), debug: vi.fn() };
}

const SCHEDULE_ID = 'sched-resolve-1';
const CONVERSATION_ID = 'conv-resolve-1';
const ACCOMMODATION_ID = 'acc-resolve-1';

function makeSchedule(overrides: Partial<{ recipientSide: string; streakCount: number }> = {}) {
    return {
        id: SCHEDULE_ID,
        conversationId: CONVERSATION_ID,
        recipientSide: NotificationRecipientSideEnum.OWNER,
        streakCount: 1,
        ...overrides
    } as never;
}

// ---------------------------------------------------------------------------
// Tests
// ---------------------------------------------------------------------------

describe('resolveNotification', () => {
    let accommodationModel: { findById: ReturnType<typeof vi.fn> };
    let userModel: { findById: ReturnType<typeof vi.fn> };
    let logger: ReturnType<typeof createLoggerMock>;

    beforeEach(() => {
        vi.clearAllMocks();
        accommodationModel = { findById: vi.fn() };
        userModel = { findById: vi.fn() };
        logger = createLoggerMock();
    });

    describe('author and time zone (HOS-2779)', () => {
        const baseConversation = {
            id: CONVERSATION_ID,
            accommodationId: ACCOMMODATION_ID,
            userId: null,
            anonymousEmail: 'anon@example.com',
            anonymousName: 'Smoke Anon',
            locale: 'es'
        };

        function arrange(params: {
            conversationRow?: Record<string, unknown>;
            messageRows: Array<{
                body: string;
                createdAt: Date;
                senderType: string;
                userId?: string | null;
            }>;
            authorRows?: Array<{ senderType: string; userId?: string | null }>;
        }) {
            accommodationModel.findById.mockResolvedValue({
                id: ACCOMMODATION_ID,
                name: 'Test Accommodation',
                slug: 'test-accommodation',
                ownerId: 'owner-1'
            });
            userModel.findById.mockImplementation(async (id: string) =>
                id === 'owner-1'
                    ? { id, email: 'owner@example.com', displayName: 'Ana Anfitriona' }
                    : { id, email: 'tourist@example.com', displayName: 'Tomas Turista' }
            );
            return createFakeDb({
                conversationRow: params.conversationRow ?? baseConversation,
                messageRows: params.messageRows,
                authorRows: params.authorRows
            });
        }

        async function run(recipientSide: string, db: unknown) {
            return resolveNotification({
                schedule: makeSchedule({ recipientSide }),
                db: db as never,
                accommodationModel: accommodationModel as never,
                userModel: userModel as never,
                logger: logger as never
            });
        }

        it('names the host, not the anonymous guest, when the host wrote last', async () => {
            const db = arrange({
                messageRows: [
                    {
                        body: 'respuesta',
                        createdAt: new Date(),
                        senderType: 'OWNER',
                        userId: 'owner-1'
                    },
                    { body: 'consulta', createdAt: new Date(0), senderType: 'GUEST' }
                ]
            });

            await run(NotificationRecipientSideEnum.GUEST, db);

            expect(ConversationNewMessageAnon).toHaveBeenCalledWith(
                expect.objectContaining({ guestIdentity: 'Ana Anfitriona' })
            );
        });

        it('names the account holder, not Huésped, when a registered tourist wrote last', async () => {
            const db = arrange({
                conversationRow: { ...baseConversation, userId: 'tourist-1', anonymousName: null },
                messageRows: [{ body: 'hola', createdAt: new Date(), senderType: 'GUEST' }]
            });

            await run(NotificationRecipientSideEnum.OWNER, db);

            expect(ConversationNewMessage).toHaveBeenCalledWith(
                expect.objectContaining({ guestIdentity: 'Tomas Turista' })
            );
        });

        it('never uses the tourist account email as the author label', async () => {
            const db = arrange({
                conversationRow: { ...baseConversation, userId: 'tourist-1', anonymousName: null },
                messageRows: [{ body: 'hola', createdAt: new Date(), senderType: 'GUEST' }]
            });
            userModel.findById.mockImplementation(async (id: string) =>
                id === 'owner-1'
                    ? { id, email: 'owner@example.com', displayName: 'Ana Anfitriona' }
                    : { id, email: 'tourist@example.com', displayName: null }
            );

            await run(NotificationRecipientSideEnum.OWNER, db);

            const props = vi.mocked(ConversationNewMessage).mock.calls[0]?.[0];
            expect(props?.guestIdentity).toBe('Huésped');
            expect(props?.guestIdentity).not.toContain('@');
        });

        it('names the registered tourist, not themselves, when the host wrote last', async () => {
            const db = arrange({
                conversationRow: { ...baseConversation, userId: 'tourist-1' },
                messageRows: [
                    {
                        body: 'respuesta',
                        createdAt: new Date(),
                        senderType: 'OWNER',
                        userId: 'owner-1'
                    }
                ]
            });

            await run(NotificationRecipientSideEnum.GUEST, db);

            expect(ConversationNewMessage).toHaveBeenCalledWith(
                expect.objectContaining({ guestIdentity: 'Ana Anfitriona' })
            );
        });

        it('finds the host even when system messages fill the excerpt window', async () => {
            const sys = (n: number) => ({
                body: `sistema ${n}`,
                createdAt: new Date(n),
                senderType: 'SYSTEM'
            });
            const db = arrange({
                messageRows: [sys(5), sys(4), sys(3)],
                authorRows: [{ senderType: 'OWNER', userId: 'owner-1' }]
            });

            await run(NotificationRecipientSideEnum.GUEST, db);

            expect(ConversationNewMessageAnon).toHaveBeenCalledWith(
                expect.objectContaining({ guestIdentity: 'Ana Anfitriona' })
            );
        });

        it('falls back writer name, then owner name, then a neutral label (never blank)', async () => {
            const cases: Array<{
                label: string;
                users: Record<string, { displayName: string | null } | undefined>;
                expected: string;
            }> = [
                {
                    label: 'writer blank, owner named',
                    users: {
                        'writer-1': { displayName: '   ' },
                        'owner-1': { displayName: 'Ana Anfitriona' }
                    },
                    expected: 'Ana Anfitriona'
                },
                {
                    label: 'writer missing, owner named',
                    users: { 'owner-1': { displayName: 'Ana Anfitriona' } },
                    expected: 'Ana Anfitriona'
                },
                {
                    label: 'nobody named',
                    users: { 'writer-1': { displayName: null }, 'owner-1': { displayName: '' } },
                    expected: 'El anfitrión'
                }
            ];

            for (const { users, expected, label } of cases) {
                vi.clearAllMocks();
                const db = arrange({
                    messageRows: [
                        {
                            body: 'respuesta',
                            createdAt: new Date(),
                            senderType: 'OWNER',
                            userId: 'writer-1'
                        }
                    ]
                });
                userModel.findById.mockImplementation(async (id: string) => users[id] ?? null);

                await run(NotificationRecipientSideEnum.GUEST, db);

                const props = vi.mocked(ConversationNewMessageAnon).mock.calls[0]?.[0];
                expect(props?.guestIdentity, label).toBe(expected);
            }
        });

        it.each([
            ['es', 'El anfitrión', 'Huésped'],
            ['en', 'The host', 'Guest'],
            ['pt', 'O anfitrião', 'Hóspede']
        ] as const)('uses neutral author labels in the conversation locale (%s)', async (locale, hostLabel, guestLabel) => {
            // host wrote last, nobody has a display name
            vi.clearAllMocks();
            const hostDb = arrange({
                conversationRow: { ...baseConversation, locale },
                messageRows: [
                    { body: 'r', createdAt: new Date(), senderType: 'OWNER', userId: 'w-1' }
                ]
            });
            userModel.findById.mockResolvedValue({ displayName: null });
            await run(NotificationRecipientSideEnum.GUEST, hostDb);
            expect(vi.mocked(ConversationNewMessageAnon).mock.calls[0]?.[0]?.guestIdentity).toBe(
                hostLabel
            );

            // guest wrote last, anonymous without a typed name
            vi.clearAllMocks();
            const guestDb = arrange({
                conversationRow: { ...baseConversation, locale, anonymousName: null },
                messageRows: [{ body: 'h', createdAt: new Date(), senderType: 'GUEST' }]
            });
            userModel.findById.mockResolvedValue({ displayName: null, email: 'o@example.com' });
            await run(NotificationRecipientSideEnum.OWNER, guestDb);
            expect(vi.mocked(ConversationNewMessage).mock.calls[0]?.[0]?.guestIdentity).toBe(
                guestLabel
            );
        });

        it('prints message times in Argentina time, not UTC', async () => {
            const db = arrange({
                messageRows: [
                    {
                        body: 'x',
                        createdAt: new Date('2026-12-04T19:02:00Z'),
                        senderType: 'OWNER',
                        userId: 'owner-1'
                    }
                ]
            });

            await run(NotificationRecipientSideEnum.GUEST, db);

            const props = vi.mocked(ConversationNewMessageAnon).mock.calls[0]?.[0];
            expect(props?.messages[0]?.timestamp).toMatch(/4:02\D+p\.\s?m\./);
        });
    });
});
