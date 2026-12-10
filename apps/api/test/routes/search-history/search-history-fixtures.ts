/**
 * Shared fixtures for the search-history route tests.
 *
 * Every request must carry `user-agent`: `validationMiddleware` answers
 * `400 MISSING_REQUIRED_HEADER` before authentication otherwise, so a test that omits it
 * never reaches the route it names (HOS-2805). The routes declare no
 * `requiredPermissions`, so any authenticated actor passes the permission gate and a
 * guest is answered `401`.
 *
 * @module test/routes/search-history/search-history-fixtures
 */

/** Transport headers every request needs to get past `validationMiddleware`. */
export const UA_HEADERS = { 'user-agent': 'vitest', accept: 'application/json' } as const;

/** Headers for a JSON request body. */
export const JSON_HEADERS = { ...UA_HEADERS, 'content-type': 'application/json' } as const;

/** Actor and entry ids (valid v4 UUIDs: zod 4 rejects ids with a non-RFC variant nibble). */
export const ACTOR_ID = 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa';
export const ENTRY_ID = 'bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb';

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

/** A history entry that satisfies `UserSearchHistoryEntrySchema`. */
export const makeEntry = (overrides: Readonly<Record<string, unknown>> = {}) => ({
    id: ENTRY_ID,
    userId: ACTOR_ID,
    queryText: 'pileta',
    filtersJson: null,
    resultCount: 3,
    createdAt: new Date('2025-01-01T00:00:00.000Z'),
    ...overrides
});

/** A `ServiceOutput` error the way the services return it. */
export const serviceError = (code: string, message = code) => ({ error: { code, message } });
