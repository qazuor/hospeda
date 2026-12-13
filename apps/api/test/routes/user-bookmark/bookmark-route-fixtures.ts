/**
 * Shared fixtures for the user-bookmark and user-bookmark-collection route tests.
 *
 * Every request must carry `user-agent`: `validationMiddleware` answers
 * `400 MISSING_REQUIRED_HEADER` before authentication otherwise, so a test that omits it
 * never reaches the route it names (HOS-2805).
 *
 * @module test/routes/user-bookmark/bookmark-route-fixtures
 */

/** Transport header every request needs to get past `validationMiddleware`. */
export const UA_HEADERS = { 'user-agent': 'vitest', accept: 'application/json' } as const;

/** Headers for a JSON request body. */
export const JSON_HEADERS = { ...UA_HEADERS, 'content-type': 'application/json' } as const;

/** Stable ids shared across the bookmark route tests (all valid v4 UUIDs). */
export const ACTOR_ID = 'aaaaaaaa-aaaa-4aaa-aaaa-aaaaaaaaaaaa';
export const BOOKMARK_ID = 'bbbbbbbb-bbbb-4bbb-abbb-bbbbbbbbbbbb';
export const ENTITY_ID = 'eeeeeeee-eeee-4eee-aeee-eeeeeeeeeeee';
export const MISSING_ID = 'ffffffff-ffff-4fff-8fff-ffffffffffff';

/**
 * Headers that authenticate the request as a plain `USER` through the mock-actor gate.
 *
 * @param input.json - Adds `content-type: application/json` when the request has a body.
 * @returns A header record that includes `user-agent`.
 */
export const userHeaders = ({
    json = false
}: {
    readonly json?: boolean;
} = {}): Record<string, string> => ({
    ...(json ? JSON_HEADERS : UA_HEADERS),
    'x-mock-actor-id': ACTOR_ID,
    'x-mock-actor-role': 'USER',
    'x-mock-actor-permissions': JSON.stringify([])
});

/**
 * A row that satisfies `UserBookmarkSchema`, with optional overrides.
 *
 * @param overrides - Fields to replace on the default row.
 * @returns An active bookmark owned by {@link ACTOR_ID}.
 */
export const makeBookmark = (
    overrides: Readonly<Record<string, unknown>> = {}
): Record<string, unknown> => ({
    id: BOOKMARK_ID,
    userId: ACTOR_ID,
    entityId: ENTITY_ID,
    entityType: 'ACCOMMODATION',
    collectionId: null,
    name: null,
    description: null,
    lifecycleState: 'ACTIVE',
    createdAt: '2025-01-01T00:00:00.000Z',
    updatedAt: '2025-01-01T00:00:00.000Z',
    deletedAt: null,
    createdById: null,
    updatedById: null,
    deletedById: null,
    adminInfo: null,
    ...overrides
});

/** A `ServiceOutput` error the way the services return it. */
export const serviceError = (code: string, message = code) => ({ error: { code, message } });
