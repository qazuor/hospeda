/**
 * Shared fixtures for the conversation route tests.
 *
 * Every request in these tests must carry `user-agent`: `validationMiddleware` answers
 * `400 MISSING_REQUIRED_HEADER` before authentication otherwise, and a test that omits
 * it never reaches the route it names (HOS-2805).
 *
 * @module test/routes/conversations/conversation-route-fixtures
 */

/** Transport header every request needs to get past `validationMiddleware`. */
export const UA_HEADERS = { 'user-agent': 'vitest' } as const;

/** Headers for a JSON request body. */
export const JSON_HEADERS = { ...UA_HEADERS, 'content-type': 'application/json' } as const;

/** Stable ids used across the conversation route tests. */
export const CONVERSATION_ID = '22222222-2222-4222-8222-222222222222';
export const ACTOR_ID = '11111111-1111-4111-8111-111111111111';
export const ACCOMMODATION_ID = '33333333-3333-4333-8333-333333333333';

const NOW = '2026-01-01T00:00:00.000Z';

/**
 * Builds mock-actor headers for `x-mock-actor-*`.
 *
 * @param input.role - Role enum value of the mock actor.
 * @param input.permissions - Permission strings granted to the mock actor.
 * @param input.json - Adds `content-type: application/json` when the request has a body.
 * @returns A header record that includes `user-agent`.
 */
export const actorHeaders = ({
    role,
    permissions,
    json = false
}: {
    readonly role: string;
    readonly permissions: readonly string[];
    readonly json?: boolean;
}): Record<string, string> => ({
    ...(json ? JSON_HEADERS : UA_HEADERS),
    'x-mock-actor-id': ACTOR_ID,
    'x-mock-actor-role': role,
    'x-mock-actor-permissions': JSON.stringify(permissions)
});

/**
 * A row that satisfies `ConversationSchema`, with optional overrides.
 *
 * @param overrides - Fields to replace on the default row.
 * @returns A conversation row owned by {@link ACTOR_ID}.
 */
export const makeConversation = (
    overrides: Readonly<Record<string, unknown>> = {}
): Record<string, unknown> => ({
    id: CONVERSATION_ID,
    accommodationId: ACCOMMODATION_ID,
    userId: ACTOR_ID,
    anonymousName: null,
    anonymousEmail: null,
    anonymousEmailVerified: false,
    anonymousPhone: null,
    status: 'OPEN',
    blockReason: null,
    locale: 'es',
    archivedByGuest: false,
    archivedByOwner: false,
    lastReadAtByGuest: null,
    lastReadAtByOwner: null,
    firstGuestMessageAt: null,
    firstOwnerReplyAt: null,
    lastActivityAt: null,
    lastGuestMessageAt: null,
    lastOwnerMessageAt: null,
    closedAt: null,
    blockedAt: null,
    guestMessageCount: 0,
    ownerMessageCount: 0,
    createdAt: NOW,
    updatedAt: NOW,
    deletedAt: null,
    createdById: null,
    updatedById: null,
    deletedById: null,
    ...overrides
});

/**
 * A row that satisfies `MessageSchema`, with optional overrides.
 *
 * @param overrides - Fields to replace on the default row.
 * @returns A message row in {@link CONVERSATION_ID}.
 */
export const makeMessage = (
    overrides: Readonly<Record<string, unknown>> = {}
): Record<string, unknown> => ({
    id: '44444444-4444-4444-8444-444444444444',
    conversationId: CONVERSATION_ID,
    senderType: 'OWNER',
    userId: ACTOR_ID,
    body: 'Hello',
    status: 'VISIBLE',
    createdAt: NOW,
    updatedAt: NOW,
    deletedAt: null,
    createdById: null,
    updatedById: null,
    deletedById: null,
    ...overrides
});

/** A `ServiceOutput` error the way the services return it. */
export const serviceError = (code: string, message = code) => ({ error: { code, message } });

/**
 * Defines (or replaces) a method on a model prototype for the duration of a test.
 *
 * `test/setup.ts` replaces `@repo/db` with thin model stubs that lack many real
 * methods, so `vi.spyOn` cannot target them. Call the returned function in
 * `afterEach` to remove or restore the method.
 *
 * @param input.proto - The prototype of the (stubbed) model class.
 * @param input.name - Method name to define.
 * @param input.impl - Replacement implementation.
 * @returns A restore function.
 */
export const defineModelMethod = ({
    proto,
    name,
    impl
}: {
    readonly proto: object;
    readonly name: string;
    readonly impl: (...args: never[]) => unknown;
}): (() => void) => {
    const previous = Object.getOwnPropertyDescriptor(proto, name);
    Object.defineProperty(proto, name, { value: impl, configurable: true, writable: true });
    return () => {
        if (previous) {
            Object.defineProperty(proto, name, previous);
        } else {
            Reflect.deleteProperty(proto, name);
        }
    };
};
