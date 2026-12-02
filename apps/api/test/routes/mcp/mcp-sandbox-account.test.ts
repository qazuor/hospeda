/**
 * HOS-2184 — a sandbox (demo) account over the REAL `/mcp` route with the REAL
 * registry (`initApp`, real `mcpAuthMiddleware`, real SDK handler, real
 * binder). The actor builder is mocked to hand the bearer path an actor with
 * `isSandboxAccount` set, exactly what `buildActorForUser` produces from the
 * user row in production.
 *
 * Asserted:
 * - every tool stays visible in `tools/list` (the directory review scans it);
 * - the 4 refused write tools answer the neutral demo message, audited as a
 *   denial, without reaching their services;
 * - the 4 allowed write tools are never answered with that message;
 * - `reply_inquiry` from a sandbox account works ONLY when the conversation's
 *   guest is itself a sandbox account ("demo guest"); then the reply is stored
 *   with the guest notification suppressed. An anonymous guest, a regular
 *   guest or an unreadable guest flag is refused before anything is sent. A
 *   regular owner's reply still notifies.
 *
 * Harness copied from `mcp-reply-inquiry.test.ts`.
 */

import { getDb } from '@repo/db';
import { ConversationStatusEnum, PermissionEnum } from '@repo/schemas';
import { type Actor, ConversationService, MessageService } from '@repo/service-core';
import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';

const {
    USER_ID,
    CLIENT_ID,
    VALID_TOKEN,
    findOneMock,
    threadContext,
    recordCall,
    redisHolder,
    flag,
    guest,
    transitions
} = vi.hoisted(() => ({
    USER_ID: '7d2e5c3b-0a9f-4f8e-b7d6-c5b4a3928170',
    CLIENT_ID: 'https://chatgpt.com/oauth/mcp-client-metadata',
    VALID_TOKEN: 'valid-access-token-0123456789',
    findOneMock: vi.fn(),
    threadContext: vi.fn(),
    recordCall: vi.fn(),
    redisHolder: { redis: undefined as unknown },
    flag: { isSandboxAccount: true },
    guest: {
        userId: 'e3333333-3333-4333-8333-333333333333' as string | null,
        isSandboxAccount: true,
        readFails: false
    },
    transitions: {
        confirmBenefitUsage: vi.fn(),
        rejectBenefitUsage: vi.fn(),
        undoBenefitUsageRejection: vi.fn()
    }
}));

vi.mock('../../../src/lib/host-trade-usage-transitions', () => transitions);

// The guest's sandbox flag, as `users.is_sandbox_account` would answer it.
vi.mock('../../../src/lib/sandbox-account', async (importOriginal) => ({
    ...(await importOriginal<typeof import('../../../src/lib/sandbox-account')>()),
    resolveSandboxAccountFlag: async () => false,
    readSandboxAccountFlag: async ({ userId }: { userId: string }) => {
        if (guest.readFails) throw new Error('connection reset');
        return userId === guest.userId && guest.isSandboxAccount;
    }
}));

vi.mock('../../../src/mcp/tools/inquiry/inquiry-readers', () => ({
    readOwnerAccommodationIds: vi.fn(async () => []),
    readInquiryListContext: vi.fn(),
    readInquiryThreadContext: threadContext
}));

vi.mock('../../../src/lib/mcp/record-tool-call', () => ({ recordMcpToolCall: recordCall }));

vi.mock('../../../src/utils/redis', async (importOriginal) => ({
    ...(await importOriginal<typeof import('../../../src/utils/redis')>()),
    getRedisClient: vi.fn(async () => redisHolder.redis)
}));

vi.mock('../../../src/lib/auth', () => {
    const instance = {
        api: { getSession: async () => null },
        handler: async () => new Response(null, { status: 404 }),
        $context: Promise.resolve({
            baseURL: 'https://api.test/api/auth',
            adapter: { findOne: findOneMock }
        })
    };
    return { getAuth: () => instance };
});

vi.mock('@better-auth/oauth-provider/resource-client', () => ({
    oauthProviderResourceClient: () => ({
        getActions: () => ({
            verifyAccessTokenRequest: async (request: Request) => {
                if (request.headers.get('authorization') === `Bearer ${VALID_TOKEN}`) {
                    return { sub: USER_ID, client_id: CLIENT_ID, scope: 'openid' };
                }
                const error = new Error('invalid access token') as Error & {
                    status: string;
                    statusCode: number;
                };
                error.name = 'APIError';
                error.status = 'UNAUTHORIZED';
                error.statusCode = 401;
                throw error;
            }
        })
    })
}));

vi.mock('../../../src/middlewares/actor', async (importOriginal) => ({
    ...(await importOriginal<typeof import('../../../src/middlewares/actor')>()),
    buildActorForUser: vi.fn(
        async () =>
            ({
                id: USER_ID,
                roles: ['HOST'],
                emailVerified: true,
                isSandboxAccount: flag.isSandboxAccount,
                permissions: Object.values(PermissionEnum)
            }) as unknown as Actor
    )
}));

import { initApp } from '../../../src/app';
import { TOOL_SANDBOX_ACCOUNT_MESSAGE } from '../../../src/mcp/tools/tool-errors';
import { env, validateApiEnv } from '../../../src/utils/env';

const PROTOCOL_VERSION = '2025-06-18';
const ACC_ID = 'a2222222-2222-4222-8222-222222222222';
const CONV_ID = 'c2222222-2222-4222-8222-222222222222';
const USAGE_ID = 'b2222222-2222-4222-8222-222222222222';
const TEXT = 'Hola, sí tenemos lugar para esas fechas.';

/** Points the global `getDb` mock at a live user row (bearer middleware). */
function givenLiveUser(): void {
    const row = {
        id: USER_ID,
        name: 'Revisor',
        email: 'demo@test.dev',
        image: null,
        emailVerified: true,
        mustChangePassword: false,
        deletedAt: null,
        banned: false,
        banExpires: null
    };
    const limit = vi.fn().mockResolvedValue([row]);
    const where = vi.fn().mockReturnValue({ limit });
    const from = vi.fn().mockReturnValue({ where });
    const select = vi.fn().mockReturnValue({ from });
    vi.mocked(getDb).mockReturnValue({ select } as unknown as ReturnType<typeof getDb>);
}

interface RpcResult {
    readonly result?: {
        readonly tools?: readonly Record<string, unknown>[];
        readonly content?: readonly { readonly text: string }[];
        readonly isError?: boolean;
    };
}

/** Sends one JSON-RPC request to `/mcp` and reads the (JSON or SSE) answer. */
async function rpc(method: string, params: Record<string, unknown>): Promise<RpcResult> {
    const res = await initApp().request('/mcp', {
        method: 'POST',
        headers: {
            'content-type': 'application/json',
            accept: 'application/json, text/event-stream',
            authorization: `Bearer ${VALID_TOKEN}`,
            'mcp-protocol-version': PROTOCOL_VERSION
        },
        body: JSON.stringify({ jsonrpc: '2.0', id: 1, method, params })
    });
    expect(res.status).toBe(200);
    const text = await res.text();
    const payload = (res.headers.get('content-type') ?? '').includes('text/event-stream')
        ? (text.split('\n').find((l) => l.startsWith('data: ')) ?? 'data: null').slice(6)
        : text;
    return JSON.parse(payload) as RpcResult;
}

const callTool = (name: string, args: Record<string, unknown>) =>
    rpc('tools/call', { name, arguments: args });

const textOf = (result: RpcResult): string => result.result?.content?.[0]?.text ?? '';

/** In-memory Redis fake (GETDEL single use). */
function makeFakeRedis() {
    const data = new Map<string, string>();
    return {
        set: vi.fn(async (key: string, value: string) => {
            data.set(key, value);
            return 'OK';
        }),
        getdel: vi.fn(async (key: string) => {
            const value = data.get(key) ?? null;
            data.delete(key);
            return value;
        })
    };
}

/** Well-formed arguments for each gated write tool. */
const BLOCKED_CALLS: readonly (readonly [string, Record<string, unknown>])[] = [
    ['set_listing_publication', { vertical: 'accommodation', id: ACC_ID, action: 'resume' }],
    ['confirm_benefit_usage', { usageId: USAGE_ID }],
    ['reject_benefit_usage', { usageId: USAGE_ID }],
    ['undo_benefit_rejection', { usageId: USAGE_ID }]
];

const ALLOWED_CALLS: readonly (readonly [string, Record<string, unknown>])[] = [
    ['create_listing', { vertical: 'accommodation', name: 'Cabaña demo' }],
    ['update_listing_basic', { listingId: ACC_ID, vertical: 'accommodation', name: 'Otro' }],
    ['update_listing_amenities', { listingId: ACC_ID, vertical: 'accommodation', add: [] }],
    ['reply_inquiry', { inquiryId: CONV_ID, text: TEXT }]
];

type OwnedResult = Awaited<ReturnType<ConversationService['findOwnedConversation']>>;
type CreatedResult = Awaited<ReturnType<MessageService['createMessage']>>;

describe('/mcp with a sandbox account (HOS-2184)', () => {
    const original = {
        enabled: undefined as boolean | undefined,
        url: undefined as string | undefined
    };
    let createMessage: ReturnType<typeof vi.spyOn>;

    beforeAll(() => {
        validateApiEnv();
        original.enabled = env.HOSPEDA_MCP_ENABLED;
        original.url = env.HOSPEDA_MCP_RESOURCE_URL;
    });

    beforeEach(() => {
        flag.isSandboxAccount = true;
        guest.userId = 'e3333333-3333-4333-8333-333333333333';
        guest.isSandboxAccount = true;
        guest.readFails = false;
        env.HOSPEDA_MCP_ENABLED = true;
        env.HOSPEDA_MCP_RESOURCE_URL = 'https://api.test/mcp';
        givenLiveUser();
        findOneMock.mockImplementation(async ({ model }: { readonly model: string }) =>
            model === 'oauthClient' ? { name: 'ChatGPT', disabled: false } : { id: 'consent-1' }
        );
        redisHolder.redis = makeFakeRedis();
        threadContext.mockResolvedValue({ accommodationName: 'Cabañas demo', guestName: null });
        vi.spyOn(ConversationService.prototype, 'findOwnedConversation').mockImplementation(
            async (_actor, input) =>
                ({
                    data:
                        input.conversationId === CONV_ID
                            ? {
                                  id: CONV_ID,
                                  accommodationId: ACC_ID,
                                  userId: guest.userId,
                                  anonymousName: 'Lucía',
                                  status: ConversationStatusEnum.PENDING_OWNER
                              }
                            : null
                }) as unknown as OwnedResult
        );
        vi.spyOn(MessageService.prototype, 'assertMessageBodyAllowed').mockResolvedValue(undefined);
        vi.spyOn(ConversationService.prototype, 'markReadByOwner').mockResolvedValue({
            data: { conversationId: CONV_ID }
        });
        createMessage = vi.spyOn(MessageService.prototype, 'createMessage').mockResolvedValue({
            data: { id: 'msg-1', createdAt: new Date('2026-12-02T12:00:00Z') }
        } as unknown as CreatedResult);
    });

    afterEach(() => {
        env.HOSPEDA_MCP_ENABLED = original.enabled as boolean;
        env.HOSPEDA_MCP_RESOURCE_URL = original.url;
        vi.mocked(getDb).mockReset();
        findOneMock.mockReset();
        threadContext.mockReset();
        recordCall.mockReset();
        vi.restoreAllMocks();
    });

    it('keeps every tool, refused ones included, visible in tools/list', async () => {
        // Act
        const listed = await rpc('tools/list', {});
        const names = (listed.result?.tools ?? []).map((tool) => tool.name);

        // Assert
        for (const [name] of [...BLOCKED_CALLS, ...ALLOWED_CALLS]) {
            expect(names, name).toContain(name);
        }
    });

    it.each(
        BLOCKED_CALLS
    )('refuses %s with the neutral demo message and audits a denial', async (name, args) => {
        // Act
        const result = await callTool(name, args);

        // Assert
        expect(result.result?.isError).toBe(true);
        expect(textOf(result)).toContain(TOOL_SANDBOX_ACCOUNT_MESSAGE);
        expect(recordCall).toHaveBeenCalledWith(
            expect.objectContaining({ tool: name, outcome: 'denied' })
        );
        for (const transition of Object.values(transitions)) {
            expect(transition).not.toHaveBeenCalled();
        }
    });

    it('refuses a blocked tool even with malformed input (account state before input shape)', async () => {
        // Act
        const result = await callTool('set_listing_publication', { nonsense: true });

        // Assert
        expect(result.result?.isError).toBe(true);
        expect(textOf(result)).toContain(TOOL_SANDBOX_ACCOUNT_MESSAGE);
    });

    it.each(ALLOWED_CALLS)('never answers %s with the demo message', async (name, args) => {
        // Act
        const result = await callTool(name, args);

        // Assert
        expect(textOf(result)).not.toContain(TOOL_SANDBOX_ACCOUNT_MESSAGE);
    });

    it('a regular account is never answered with the demo message on a blocked tool', async () => {
        // Arrange
        flag.isSandboxAccount = false;

        // Act
        const result = await callTool('set_listing_publication', BLOCKED_CALLS[0]?.[1] ?? {});

        // Assert
        expect(textOf(result)).not.toContain(TOOL_SANDBOX_ACCOUNT_MESSAGE);
    });

    const sendReply = async (): Promise<RpcResult> => {
        const first = await callTool('reply_inquiry', { inquiryId: CONV_ID, text: TEXT });
        const { confirmationToken } = JSON.parse(textOf(first) || 'null');
        return callTool('reply_inquiry', { inquiryId: CONV_ID, text: TEXT, confirmationToken });
    };

    it('reply_inquiry from a sandbox owner to a sandbox guest stores the reply with the notification suppressed', async () => {
        // Act
        const sent = await sendReply();

        // Assert
        expect(sent.result?.isError).toBeUndefined();
        expect(createMessage).toHaveBeenCalledTimes(1);
        expect(createMessage).toHaveBeenCalledWith(expect.anything(), {
            conversationId: CONV_ID,
            senderType: 'OWNER',
            body: TEXT,
            userId: USER_ID,
            suppressRecipientNotification: true
        });
    });

    it.each([
        [
            'an anonymous guest',
            () => {
                guest.userId = null;
            }
        ],
        [
            'a regular (non-sandbox) guest account',
            () => {
                guest.isSandboxAccount = false;
            }
        ],
        [
            'a guest whose flag cannot be read (fail closed)',
            () => {
                guest.readFails = true;
            }
        ]
    ] as const)('reply_inquiry from a sandbox owner to %s is refused on both steps, nothing sent', async (_label, arrange) => {
        // Arrange
        arrange();

        // Act
        const preview = await callTool('reply_inquiry', { inquiryId: CONV_ID, text: TEXT });
        const send = await callTool('reply_inquiry', {
            inquiryId: CONV_ID,
            text: TEXT,
            confirmationToken: 'forged-token-0123456789'
        });

        // Assert
        for (const result of [preview, send]) {
            expect(result.result?.isError).toBe(true);
            expect(textOf(result)).toContain(TOOL_SANDBOX_ACCOUNT_MESSAGE);
        }
        expect(createMessage).not.toHaveBeenCalled();
    });

    it('reply_inquiry from a regular account still notifies the guest', async () => {
        // Arrange
        flag.isSandboxAccount = false;

        // Act
        const sent = await sendReply();

        // Assert
        expect(sent.result?.isError).toBeUndefined();
        expect(createMessage).toHaveBeenCalledWith(expect.anything(), {
            conversationId: CONV_ID,
            senderType: 'OWNER',
            body: TEXT,
            userId: USER_ID
        });
    });
});
